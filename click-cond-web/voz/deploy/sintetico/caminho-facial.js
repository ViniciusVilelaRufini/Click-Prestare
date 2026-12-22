// "Caminho do facial" do visitante sintético (análise de 10/12): em vez da mídia virtual (que não
// silencia nada e não passa pelo μ-law), o agente recebe a mídia REAL de produção
// (src/ia/midia-externa.js: μ-law ida e volta, ritmo de 20 ms, limpar e o meio-duplex contra eco)
// ligada por um dgram falso em memória a um facial simulado:
//   - DESCIDA: cada RTP da IA "toca" no facial depois de um atraso (rede + buffer de reprodução,
//     com jitter sorteado por rajada); daí sai o FIM AUDÍVEL (último quadro tocado com energia) e o
//     Tsil (silêncio que a IA põe no fim do áudio);
//   - SUBIDA: cada quadro de 20 ms do microfone do visitante vira μ-law, soma o eco do que está
//     tocando (ganho eco_db, cauda caindo em eco_cauda_ms) e chega à mídia depois de atraso_subida_ms.
// Cada quadro do microfone leva uma etiqueta { fala, voz, energia }: como a entrega pelo dgram falso é
// síncrona, o aoAudio envolvido sabe exatamente se aquele quadro de voz chegou ao motor ZERADO pelo
// meio-duplex (cortado) ou não. Nada de src/ muda: só o que o abrirMidiaExterna já aceita (dgram,
// relogio, agendar, formato, silencioAposFalaMs).
import { abrirMidiaExterna } from '../../src/ia/midia-externa.js';
import { lerRtp, montarRtp } from '../../src/ia/rtp.js';
import { criarConversorUlaw, ulawParaAmostra, amostraParaUlaw } from '../../src/ia/g711.js';
import { textoSimples } from './logica-api/unidade-falada.js';

const QUADRO_MS = 20;
const AMOSTRAS_ULAW = 160; // 20 ms a 8 kHz
const NOVA_RAJADA_MS = 100; // pausa entre pacotes da IA que fecha uma rajada (para o Tsil)
/** Limiar de "voz" no quadro original do visitante (PCM 16 kHz, antes do μ-law). */
export const LIMIAR_VOZ_RMS = 100;
/** Limiar de "audível" no áudio da IA (fim audível, energia ainda na fila da mídia). */
export const LIMIAR_AUDIVEL_RMS = 300;
/** Eco que conta como "chegou ao motor": RMS do eco somado ao quadro (≈ -50 dBFS). */
export const LIMIAR_ECO_RMS = 100;

/**
 * Padrões do caminho. `meio_duplex_ms` tem de ser o mesmo da produção (cfg.ia.ecoMs, padrão de
 * src/config.js): o teste de paridade confere.
 */
export const PADROES_CAMINHO = Object.freeze({
  tipo: 'facial',
  reacao_ms: Object.freeze([150, 400]),
  reacao_quando: 'nome',
  meio_duplex_ms: 700,
  // = cfg.ia.ecoResgate / cfg.ia.ecoGuardaMs (src/config.js): o resgate da fala na cauda.
  eco_resgate: 'ligado',
  eco_guarda_ms: 400,
  atraso_descida_ms: 150,
  jitter_ms: 20,
  atraso_subida_ms: 50,
  eco_db: -20,
  eco_cauda_ms: 120,
});

/** Quando a reação rápida vale: 'nome' (pergunta de nome), 'pergunta' (estresse), 'sempre', 'nunca'. */
export const QUANDO_REACAO = Object.freeze(['nome', 'pergunta', 'sempre', 'nunca']);
const RE_NOME = /\bnome\b|sobrenome|soletr|letra por letra/i;

const LIMITES = {
  meio_duplex_ms: [0, 5000],
  atraso_descida_ms: [0, 3000],
  jitter_ms: [0, 1000],
  atraso_subida_ms: [0, 3000],
  eco_cauda_ms: [0, 3000],
  eco_guarda_ms: [100, 2000], // = a faixa da produção (VOZ_IA_ECO_GUARDA_MS)
};

/** "150-400" | "1000" | [150, 400] | 1000 → [min, max]; null quando inválido. */
export function lerFaixaReacao(v) {
  let par = v;
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d+(?:\.\d+)?)(?:\s*[-–:,]\s*(\d+(?:\.\d+)?))?$/);
    if (!m) return null;
    par = [Number(m[1]), Number(m[2] ?? m[1])];
  } else if (Number.isFinite(v)) par = [v, v];
  if (!Array.isArray(par) || par.length !== 2 || !par.every((x) => Number.isFinite(x))) return null;
  const [a, b] = par;
  if (a < 0 || b < a || b > 20_000) return null;
  return [a, b];
}

/**
 * Valida e completa um `caminho` (do cenário ou da linha de comando). Lança Error com mensagem clara.
 * { tipo: "facial", reacao_ms: [min, max], reacao_quando, meio_duplex_ms, atraso_descida_ms,
 *   jitter_ms, atraso_subida_ms, eco_db (null = sem eco), eco_cauda_ms }
 */
export function normalizarCaminho(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('caminho precisa ser um objeto { "tipo": "facial", ... }');
  if (c.tipo !== 'facial') throw new Error(`caminho.tipo precisa ser "facial" (veio ${JSON.stringify(c.tipo)})`);
  const out = { ...PADROES_CAMINHO, reacao_ms: [...PADROES_CAMINHO.reacao_ms] };
  if (c.reacao_ms != null) {
    const faixa = lerFaixaReacao(c.reacao_ms);
    if (!faixa) throw new Error('caminho.reacao_ms precisa ser [min, max] em ms (0 ≤ min ≤ max ≤ 20000)');
    out.reacao_ms = faixa;
  }
  if (c.reacao_quando != null) {
    if (!QUANDO_REACAO.includes(c.reacao_quando)) throw new Error(`caminho.reacao_quando: ${QUANDO_REACAO.join(' | ')}`);
    out.reacao_quando = c.reacao_quando;
  }
  for (const [k, [min, max]] of Object.entries(LIMITES)) {
    if (c[k] == null) continue;
    if (!Number.isFinite(c[k]) || c[k] < min || c[k] > max) throw new Error(`caminho.${k} precisa ser um número entre ${min} e ${max}`);
    out[k] = c[k];
  }
  if (c.eco_db !== undefined) {
    if (c.eco_db !== null && (!Number.isFinite(c.eco_db) || c.eco_db > 0 || c.eco_db < -120)) throw new Error('caminho.eco_db precisa ser um número entre -120 e 0 (ou null: sem eco)');
    out.eco_db = c.eco_db;
  }
  if (c.eco_resgate != null) {
    const modo = c.eco_resgate === true ? 'ligado' : c.eco_resgate === false ? 'desligado' : c.eco_resgate;
    if (!['ligado', 'medir', 'desligado'].includes(modo)) throw new Error('caminho.eco_resgate precisa ser ligado, medir ou desligado');
    out.eco_resgate = modo;
  }
  return out;
}

/**
 * Junta o caminho do cenário com o da linha de comando (que sobrepõe). `tipo` da linha de comando:
 * 'facial' liga em qualquer cenário, 'virtual' desliga; sem tipo, só os cenários com caminho usam
 * (e recebem os parâmetros sobrepostos). null = mídia virtual (o comportamento de sempre).
 */
export function resolverCaminho(doCenario, daOpcao) {
  const op = Object.fromEntries(Object.entries(daOpcao ?? {}).filter(([, v]) => v !== undefined));
  const tipo = op.tipo ?? doCenario?.tipo ?? null;
  if (tipo !== 'facial') return null;
  return normalizarCaminho({ ...(doCenario ?? {}), ...op, tipo: 'facial' });
}

/** A última frase do texto da IA pede a reação rápida? */
export function casaQuando(textoIa, quando) {
  if (!quando || quando === 'nunca') return false;
  const frases = String(textoIa ?? '').split(/(?<=[.?!])\s+/).map((f) => f.trim()).filter(Boolean);
  const ultima = frases.at(-1) ?? '';
  if (!ultima) return false;
  if (quando === 'sempre') return true;
  if (quando === 'pergunta') return /\?\s*$/.test(ultima);
  return RE_NOME.test(ultima);
}

function rms16(pcm) {
  const n = Math.floor(pcm.length / 2);
  if (!n) return 0;
  let soma = 0;
  for (let i = 0; i < n; i += 1) {
    const v = pcm.readInt16LE(i * 2);
    soma += v * v;
  }
  return Math.sqrt(soma / n);
}

function rmsAmostras(a) {
  if (!a.length) return 0;
  let soma = 0;
  for (const v of a) soma += v * v;
  return Math.sqrt(soma / a.length);
}

const zerado = (pcm) => {
  for (let i = 0; i < pcm.length; i += 1) if (pcm[i] !== 0) return false;
  return true;
};

/**
 * Tira o silêncio do começo do áudio do Polly (janelas de 10 ms abaixo do limiar), deixando
 * `margemMs` antes da primeira janela com voz: a reação passa a contar do começo da voz.
 */
export function aparar(pcm, { limiarRms = LIMIAR_VOZ_RMS, margemMs = 10 } = {}) {
  if (!pcm?.length) return pcm;
  const janela = 320; // 10 ms a 16 kHz
  let i = 0;
  while (i + janela <= pcm.length && rms16(pcm.subarray(i, i + janela)) < limiarRms) i += janela;
  if (i + janela > pcm.length) return pcm; // só silêncio: deixa como está
  const inicio = Math.max(0, i - margemMs * 32) & ~1;
  return inicio > 0 ? pcm.subarray(inicio) : pcm;
}

/** dgram falso: um socket por createSocket; `receber(buf)` entrega como se viesse do facial. */
export function criarDgramPonte() {
  const sockets = [];
  return {
    sockets,
    createSocket() {
      const ouvintes = {};
      const s = {
        aoEnviar: null,
        on(ev, fn) { ouvintes[ev] = fn; return s; },
        bind(_p, _h, cb) { cb?.(); },
        address: () => ({ address: '127.0.0.1', port: 40001 + sockets.length }),
        send(buf) { s.aoEnviar?.(Buffer.from(buf)); },
        close(cb) { cb?.(); },
        receber(buf) { ouvintes.message?.(buf, { address: '127.0.0.1', port: 18002 }); },
      };
      sockets.push(s);
      return s;
    },
  };
}

/**
 * Facial simulado. `relogio` é o mesmo da mídia; `sorteio` dá o jitter (0..1).
 *  - recebeDaIa(buf): RTP que a mídia mandou (toca em chegada + atraso_descida ± jitter);
 *  - enviarQuadroDoMic(pcm16, { fala, voz }): um quadro de 20 ms (640 B) do visitante;
 *  - pulsar(): entrega os quadros da subida que já chegaram;
 *  - pendenteMs(), fimAudivel(), fimTocado(), ultimoPacoteEm(), tsil(), primeiraVoz(fala).
 */
export function criarFacialSimulado({
  relogio = Date.now,
  sorteio = Math.random,
  atrasoDescidaMs = PADROES_CAMINHO.atraso_descida_ms,
  jitterMs = PADROES_CAMINHO.jitter_ms,
  atrasoSubidaMs = PADROES_CAMINHO.atraso_subida_ms,
  ecoDb = PADROES_CAMINHO.eco_db,
  ecoCaudaMs = PADROES_CAMINHO.eco_cauda_ms,
  limiarRms = LIMIAR_AUDIVEL_RMS,
} = {}) {
  const ganhoEco = ecoDb == null ? 0 : 10 ** (ecoDb / 20);
  const conversor = criarConversorUlaw();
  const tocados = []; // { em, amostras: Int16Array(160), rms } em ordem
  let fimTocado = null;
  let fimAudivel = null;
  let ultimoPacoteEm = null;
  let rajada = null; // { ultimo, comEnergia }
  const tsil = [];
  const subida = []; // { chegaEm, carga, etiqueta }
  const primeiraVoz = new Map(); // fala → relógio do 1º quadro com voz
  let socket = null;
  let etiquetaAtual = null;
  let seq = 1;
  let ts = 0;
  const ssrc = 0x5eed;
  const quadrosEco = { com_eco: 0 };

  function fecharRajada() {
    if (rajada?.comEnergia != null) tsil.push(rajada.ultimo - rajada.comEnergia);
    rajada = null;
  }

  function recebeDaIa(buf) {
    const p = lerRtp(buf);
    if (!p) return;
    const agora = relogio();
    const nova = !rajada || agora - rajada.ultimo > NOVA_RAJADA_MS;
    if (nova) fecharRajada();
    const amostras = Int16Array.from(p.carga, (u) => ulawParaAmostra(u));
    const rms = rmsAmostras(amostras);
    const j = jitterMs ? (sorteio() * 2 - 1) * jitterMs : 0;
    const em = Math.max(fimTocado ?? -Infinity, nova ? agora + atrasoDescidaMs + j : agora);
    tocados.push({ em, amostras, rms });
    fimTocado = em + QUADRO_MS;
    if (rms >= limiarRms) fimAudivel = fimTocado;
    ultimoPacoteEm = agora;
    rajada ??= { ultimo: agora, comEnergia: null };
    rajada.ultimo = agora;
    if (rms >= limiarRms) rajada.comEnergia = agora;
    // poda: o que acabou de tocar há mais que a cauda do eco não serve mais
    const limite = agora - ecoCaudaMs - 1000;
    while (tocados.length > 1 && tocados[0].em + QUADRO_MS < limite) tocados.shift();
  }

  /** Eco no instante t: o quadro tocando (ganho cheio) ou a cauda do último com energia. */
  function ecoEm(t) {
    if (!ganhoEco) return null;
    let ultimoComEnergia = null;
    for (let i = tocados.length - 1; i >= 0; i -= 1) {
      const q = tocados[i];
      if (q.em > t) continue;
      if (q.em + QUADRO_MS < t - ecoCaudaMs) break; // tudo daqui para trás já saiu da cauda
      if (q.rms < limiarRms) continue; // silêncio (tocando ou já tocado): a cauda vem de antes
      if (t < q.em + QUADRO_MS) return { amostras: q.amostras, ganho: ganhoEco };
      ultimoComEnergia = q;
      break;
    }
    if (!ultimoComEnergia || !ecoCaudaMs) return null;
    const desde = t - (ultimoComEnergia.em + QUADRO_MS);
    if (desde >= ecoCaudaMs) return null;
    return { amostras: ultimoComEnergia.amostras, ganho: ganhoEco * (1 - desde / ecoCaudaMs) };
  }

  function entregar(agora) {
    if (!socket) return;
    while (subida.length && subida[0].chegaEm <= agora) {
      const q = subida.shift();
      seq = (seq + 1) & 0xffff;
      ts = (ts + AMOSTRAS_ULAW) >>> 0;
      etiquetaAtual = q.etiqueta;
      try {
        socket.receber(montarRtp({ pt: 0, seq, ts, ssrc, carga: q.carga }));
      } finally {
        etiquetaAtual = null;
      }
    }
  }

  return {
    conectar(s) {
      socket = s;
      s.aoEnviar = recebeDaIa;
    },
    /** Primeiro pacote (silêncio μ-law) para a mídia aprender o remetente. */
    aprender() {
      seq = (seq + 1) & 0xffff;
      socket?.receber(montarRtp({ pt: 0, seq, ts, ssrc, carga: Buffer.alloc(AMOSTRAS_ULAW, 0xff) }));
    },
    recebeDaIa,
    enviarQuadroDoMic(pcm16, { fala = null, voz = false } = {}) {
      const agora = relogio();
      const energia = rms16(pcm16);
      const carga = conversor.paraUlaw(pcm16);
      const eco = ecoEm(agora);
      if (eco) {
        quadrosEco.com_eco += 1;
        for (let i = 0; i < carga.length; i += 1) carga[i] = amostraParaUlaw(ulawParaAmostra(carga[i]) + eco.ganho * eco.amostras[i]);
      }
      const comVoz = !!voz && energia >= LIMIAR_VOZ_RMS;
      if (fala != null && comVoz && !primeiraVoz.has(fala)) primeiraVoz.set(fala, agora);
      // eco que conta: o somado ao quadro com energia de fala fraca ou mais (a ponta da cauda não)
      const ecoRms = eco ? eco.ganho * rmsAmostras(eco.amostras) : 0;
      subida.push({ chegaEm: agora + atrasoSubidaMs, carga, etiqueta: { fala, voz: comVoz, eco: ecoRms >= LIMIAR_ECO_RMS, eco_rms: ecoRms } });
      entregar(agora);
    },
    pulsar() { entregar(relogio()); },
    etiquetaAtual: () => etiquetaAtual,
    pendenteMs: () => Math.max(0, (fimTocado ?? 0) - relogio()),
    fimAudivel: () => fimAudivel,
    fimTocado: () => fimTocado,
    ultimoPacoteEm: () => ultimoPacoteEm,
    primeiraVoz: (fala) => primeiraVoz.get(fala) ?? null,
    /** Tsil de cada rajada da IA já fechada mais a atual (ms). */
    tsil: () => (rajada?.comEnergia != null ? [...tsil, rajada.ultimo - rajada.comEnergia] : [...tsil]),
    quadrosComEco: () => quadrosEco.com_eco,
  };
}

/**
 * Abre a mídia REAL (abrirMidiaExterna) ligada ao facial simulado. Devolve a interface da mídia
 * (o agente usa como sempre) com o aoAudio envolvido para medir o corte por fala e o limpar
 * contando as interrupções (barge-in).
 */
export async function abrirMidiaPeloFacial({
  facial,
  silencioAposFalaMs = PADROES_CAMINHO.meio_duplex_ms,
  resgateEco = PADROES_CAMINHO.eco_resgate,
  guardaEcoMs = PADROES_CAMINHO.eco_guarda_ms,
  relogio = Date.now,
  agendar,
  log = console,
  abrir = abrirMidiaExterna,
}) {
  const ponte = criarDgramPonte();
  const midia = await abrir({ dgram: ponte, relogio, ...(agendar ? { agendar } : {}), formato: 'ulaw', silencioAposFalaMs, resgateEco, guardaEcoMs, log });
  facial.conectar(ponte.sockets[0]);
  facial.aprender();
  const cortes = new Map(); // fala → { quadros_voz, cortados, corte_inicio_ms, inicioAberto }
  const quadros = { eco_passou: 0, eco_zerado: 0, eco_max_rms: 0, eco_resgatado: 0 };
  // quadro da mídia → { etq, zerado, noInicio }: o resgate (midia-externa.js) reentrega um quadro zerado
  const porQuadro = new Map();
  let interrupcoes = 0;
  let ultimoTocarEm = null;
  let ligado = false;
  // Energia na fila da mídia (análise da revisão: com silêncio no fim do áudio da IA, esperar a fila
  // vazia atrasava a reação). Posições em ms de áudio já enfileirado desde a abertura.
  let enfileiradoMs = 0;
  let fimEnergiaMs = 0; // posição do fim do último pedaço de 20 ms com energia
  const QUADRO_PCM = 640;

  /** Quadro zerado na cauda que o resgate entregou depois: deixa de contar como cortado (e o eco, como zerado). */
  function resgatar(info, pcm) {
    const r = porQuadro.get(info.quadro);
    if (!r || !r.zerado || zerado(pcm)) return;
    r.zerado = false;
    const { etq } = r;
    if (etq.eco && !etq.voz) {
      quadros.eco_zerado -= 1;
      quadros.eco_passou += 1;
      quadros.eco_resgatado += 1;
      quadros.eco_max_rms = Math.max(quadros.eco_max_rms, Math.round(etq.eco_rms));
    }
    if (etq.fala == null || !etq.voz) return;
    const c = cortes.get(etq.fala);
    if (!c) return;
    c.cortados -= 1;
    if (r.noInicio) c.corte_inicio_ms -= QUADRO_MS;
  }

  function registrar(etq, pcm, info) {
    if (info?.resgate) return resgatar(info, pcm);
    if (!etq) return;
    const z = zerado(pcm);
    let noInicio = false;
    if (etq.eco && !etq.voz) {
      quadros[z ? 'eco_zerado' : 'eco_passou'] += 1;
      if (!z) quadros.eco_max_rms = Math.max(quadros.eco_max_rms, Math.round(etq.eco_rms));
    }
    if (etq.fala == null || !etq.voz) { guardar(); return; }
    let c = cortes.get(etq.fala);
    if (!c) cortes.set(etq.fala, (c = { quadros_voz: 0, cortados: 0, corte_inicio_ms: 0, inicioAberto: true }));
    c.quadros_voz += 1;
    if (z) {
      c.cortados += 1;
      if (c.inicioAberto) {
        c.corte_inicio_ms += QUADRO_MS;
        noInicio = true;
      }
    } else c.inicioAberto = false;
    guardar();

    function guardar() {
      if (info?.quadro == null) return;
      porQuadro.set(info.quadro, { etq, zerado: z, noInicio });
      if (porQuadro.size > 200) porQuadro.delete(porQuadro.keys().next().value);
    }
  }

  return {
    ...midia,
    aoAudio(fn) {
      ligado = true;
      midia.aoAudio((pcm, info) => {
        registrar(info?.resgate ? null : facial.etiquetaAtual(), pcm, info);
        fn(pcm);
      });
    },
    tocar(pcm) {
      if (pcm?.length) {
        ultimoTocarEm = relogio();
        for (let i = 0; i < pcm.length; i += QUADRO_PCM) {
          const pedaco = pcm.subarray(i, Math.min(pcm.length, i + QUADRO_PCM));
          if (rms16(pedaco) >= LIMIAR_AUDIVEL_RMS) fimEnergiaMs = enfileiradoMs + (i + pedaco.length) / 32;
        }
        enfileiradoMs += pcm.length / 32;
      }
      midia.tocar(pcm);
    },
    /** ms de áudio COM ENERGIA ainda na fila da mídia (o silêncio do fim não conta). 0 = o fim audível já saiu. */
    energiaNaFilaMs: () => Math.max(0, fimEnergiaMs - (enfileiradoMs - midia.filaMs())),
    limpar() {
      interrupcoes += 1;
      midia.limpar();
    },
    // extras do caminho do facial
    facial,
    ligado: () => ligado,
    ultimoTocarEm: () => ultimoTocarEm,
    interrupcoes: () => interrupcoes,
    /** { corte_inicio_ms, cortado_ms, quadros_voz } da fala (null se nenhum quadro de voz chegou). */
    corteDaFala(fala) {
      const c = cortes.get(fala);
      return c ? { corte_inicio_ms: c.corte_inicio_ms, cortado_ms: c.cortados * QUADRO_MS, quadros_voz: c.quadros_voz } : null;
    },
    /**
     * Quadros só de eco (sem voz, eco com RMS ≥ LIMIAR_ECO_RMS) que chegaram ao motor sem zerar /
     * zerados pelo meio-duplex, e o maior RMS de eco que passou.
     */
    ecoNoMotor: () => ({ passou_ms: quadros.eco_passou * QUADRO_MS, zerado_ms: quadros.eco_zerado * QUADRO_MS, max_rms: quadros.eco_max_rms, resgatado_ms: quadros.eco_resgatado * QUADRO_MS }),
  };
}

/** p50 e máximo (ms) de uma lista de números. */
export function resumoMs(lista) {
  const v = lista.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return { n: 0, p50: null, max: null };
  return { n: v.length, p50: v[Math.floor((v.length - 1) / 2)], max: v.at(-1) };
}

/** Percentil p (0–100) de uma lista. */
export function percentil(lista, p) {
  const v = lista.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.ceil((p / 100) * v.length) - 1)];
}

const palavrasFortes = (t) => textoSimples(t).split(' ').filter((p) => p.length >= 3);
const fracaoEm = (palavras, conjunto) => (palavras.length ? palavras.filter((p) => conjunto.has(p)).length / palavras.length : 0);

/**
 * A transcrição do visitante parece a própria fala da IA voltando pelo eco (bancada 28/11: "agora
 * são" 5×)? Pelo menos 2 palavras de 3+ letras, 60% ou mais delas no que a IA acabou de falar e menos
 * da metade no que o visitante estava dizendo (`dito`, vazio se ele não falava).
 */
export function pareceEco(ouvido, textoIa, dito = '') {
  const p = palavrasFortes(ouvido);
  if (p.length < 2) return false;
  return fracaoEm(p, new Set(palavrasFortes(textoIa))) >= 0.6 && fracaoEm(p, new Set(palavrasFortes(dito))) < 0.5;
}
