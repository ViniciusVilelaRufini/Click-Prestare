// Executor de um cenário do visitante sintético. Roda o agente REAL da portaria virtual
// (src/ia/agente.js, com o prompt e as ferramentas de produção) sobre:
//   - o motor de voz que o chamador der (o Nova Sonic real no visitante-sintetico.mjs; um falso nos testes);
//   - a API interna FALSA em memória (api-falsa.js), com o cadastro do cenário;
//   - um ARI de mentira (nada de Asterisk: a ponte é só registrada) e uma mídia virtual no lugar do
//     externalMedia, que "toca" o áudio da IA no relógio de parede e entrega ao agente o microfone
//     do visitante em quadros de 20 ms (PCM 16 kHz), com silêncio contínuo entre as falas;
//   - um visitante que fala as frases do roteiro (sintetizadas pelo `sintetizar`, Polly no real),
//     cada uma depois de a IA terminar (fila vazia e ~1 s de silêncio na saída).
// Nada de produção é alterado: tudo entra pelas dependências que o criarAgente já aceita.
import { criarAgente } from '../../src/ia/agente.js';
import { custoUsd, PRECOS_USD_POR_MILHAO } from '../../src/ia/custo.js';
import { criarApiFalsa } from './api-falsa.js';
import { avaliarExpectativas, criarRoteiro } from './cenario.js';
import { aleatorio, comRuido } from './polly.js';

const BYTES_POR_MS = 32; // PCM 16 kHz, 16 bits, mono
const QUADRO_MS = 20;
const QUADRO_BYTES = QUADRO_MS * BYTES_POR_MS; // 640
const MAX_RECUPERAR = 5;
/** Preço do Polly neural (USD por milhão de caracteres), para a estimativa do relatório. */
export const POLLY_NEURAL_USD_POR_MILHAO = 16;

const PADROES = Object.freeze({
  silencioIaMs: 1000, // a IA terminou: fila vazia e isto de silêncio na saída
  esperaRespostaMs: 20_000, // depois de uma fala, o máximo esperando a IA começar e terminar
  esperaFinalMs: 20_000, // roteiro acabou: o máximo esperando a IA encerrar
  esperaAberturaMs: 15_000, // a saudação da IA
  // Depois do resultado de uma ferramenta a IA costuma voltar a falar ("Avisei o morador..."):
  // o turno só acaba isto depois do resultado, mesmo com a saída quieta.
  aposFerramentaMs: 2_500,
});

const segundosDesde = (t0, agora) => Math.round((agora - t0) / 100) / 10;

/** ARI de mentira: registra as operações (a ponte não existe) e nunca falha. */
export function criarAriSintetico() {
  const ops = [];
  const op = (nome) => async (...args) => { ops.push([nome, ...args]); };
  return {
    ops,
    tocar: op('tocar'),
    midiaExterna: op('midiaExterna'),
    async criarPonte() { ops.push(['criarPonte']); return 'ponte-sintetica'; },
    adicionarNaPonte: op('adicionarNaPonte'),
    removerDaPonte: op('removerDaPonte'),
    destruirPonte: op('destruirPonte'),
    hangup: op('hangup'),
  };
}

/** Mídia virtual (interface de midia-externa.js): a fila da IA anda no relógio de parede. */
export function criarMidiaVirtual({ relogio = Date.now, porta = 40000 } = {}) {
  let filaAte = 0;
  const m = {
    porta,
    formato: 'ulaw',
    receber: null, // o agente liga o microfone aqui (aoAudio)
    ultimaFala: null,
    ultimoAudioEm: null,
    bytesIa: 0,
    limpezas: 0,
    fechada: false,
    aoAudio(fn) { m.receber = fn; },
    tocar(pcm) {
      if (m.fechada || !pcm?.length) return;
      const agora = relogio();
      filaAte = Math.max(agora, filaAte) + pcm.length / BYTES_POR_MS;
      m.ultimoAudioEm = agora;
      m.bytesIa += pcm.length;
    },
    limpar() { m.limpezas += 1; filaAte = relogio(); },
    filaMs: () => Math.max(0, filaAte - relogio()),
    fimDaFala: () => Math.max(filaAte, m.ultimoAudioEm ?? 0),
    ultimaFalaEm: () => m.ultimaFala,
    quadrosEnviados: () => Math.floor(m.bytesIa / QUADRO_BYTES),
    async fechar() { m.fechada = true; },
  };
  return m;
}

/** Motor envolvido: repassa tudo ao agente e guarda falas da IA, ferramentas (com resultado) e uso. */
function envolverMotor(motor, { relogio, t0, aoTextoIa, ferramentas, uso }) {
  return {
    iniciar(op) {
      return motor.iniciar({
        ...op,
        aoTexto: (ev) => {
          if (ev?.papel === 'ASSISTANT') aoTextoIa(ev);
          return op.aoTexto(ev);
        },
        aoFerramenta: async (ev) => {
          const linha = { nome: ev.nome, args: ev.args ?? {}, t_s: segundosDesde(t0, relogio()) };
          ferramentas.push(linha);
          const r = await op.aoFerramenta(ev);
          linha.resultado = r;
          linha.fim = relogio();
          return r;
        },
        aoUso: (u) => {
          for (const k of Object.keys(uso)) uso[k] += Number(u?.[k]) || 0;
          return op.aoUso(u);
        },
      });
    },
    enviarAudio: (pcm) => motor.enviarAudio(pcm),
    enviarTexto: (t) => motor.enviarTexto(t),
    encerrar: () => motor.encerrar(),
  };
}

/** Log em memória (o do agente é verboso); `eco` também imprime. */
function criarLog(eco = null) {
  const linhas = [];
  const grava = (nivel) => (...a) => {
    const l = `${nivel} ${a.map(String).join(' ')}`;
    linhas.push(l);
    eco?.(l);
  };
  return { linhas, info: grava('info'), warn: grava('warn'), error: grava('erro') };
}

/**
 * Roda um cenário (já preparado por prepararCenario). Nunca lança por falha da conversa: o erro
 * vai em `erro` e o cenário FALHA. Lança só se o `sintetizar` falhar antes de começar (ex.: sem
 * permissão no Polly), porque aí nenhum cenário roda.
 *
 * opcoes: { motorPara(modelo), sintetizar(texto, { voz, taxa, ssml }) → PCM, modelo, vozIa,
 *           sensibilidade, precos, silencioIaMs, esperaRespostaMs, esperaFinalMs, esperaAberturaMs,
 *           relogio, eco(linha), semente }
 */
export async function executarCenario(cenario, opcoes) {
  const {
    motorPara,
    sintetizar,
    modelo = 'amazon.nova-2-5-sonic',
    vozIa = 'carolina',
    sensibilidade = 'MEDIUM',
    precos = PRECOS_USD_POR_MILHAO,
    relogio = Date.now,
    eco = null,
    semente = 1,
  } = opcoes;
  const tempos = { ...PADROES, ...Object.fromEntries(Object.entries(opcoes).filter(([k, v]) => k in PADROES && Number.isFinite(v))) };
  const log = criarLog(eco);
  const t0 = relogio();
  const sorteio = aleatorio(semente);

  // ------------------------------------------------ vozes (antes de abrir a sessão: sem espera no meio)
  const vozDe = (f) => f.voz ?? cenario.voz;
  const taxaDe = (f) => f.taxa ?? cenario.taxa;
  const chaveFala = (f) => JSON.stringify([f.texto, vozDe(f), taxaDe(f), !!f.ssml]);
  const audios = new Map();
  let caracteres = 0;
  const paraSintetizar = [...(cenario.abertura ? [cenario.abertura] : []), ...cenario.falas.filter((f) => f.texto), ...cenario.reacoes.map((r) => ({ texto: r.diga, voz: r.voz, taxa: r.taxa, ssml: r.ssml }))];
  await Promise.all(paraSintetizar.map(async (f) => {
    const k = chaveFala(f);
    if (audios.has(k)) return;
    audios.set(k, null);
    caracteres += f.texto.length;
    audios.set(k, await sintetizar(f.texto, { voz: vozDe(f), taxa: taxaDe(f), ssml: !!f.ssml }));
  }));

  // ------------------------------------------------ peças
  const ferramentas = [];
  const uso = { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 };
  const textosIa = []; // { t, texto, final }
  const falas = []; // o que o visitante falou (roteiro)
  const timers = new Set();
  const agendar = (fn, ms) => {
    const h = setTimeout(() => { timers.delete(h); fn(); }, ms);
    timers.add(h);
    return h;
  };
  const dormir = (ms) => new Promise((r) => agendar(r, ms));
  let agente = null;
  let terminou = false;
  let motivoFim = null;
  let sinalFim;
  const fimPromessa = new Promise((r) => { sinalFim = r; });
  const marcarFim = (m) => {
    if (terminou) return;
    terminou = true;
    motivoFim = m;
    sinalFim();
  };

  const api = criarApiFalsa({
    cadastro: cenario.cadastro,
    chamada: cenario.chamada,
    morador: cenario.morador,
    foto: cenario.foto,
    avisar: (texto) => agente?.aviso(texto),
    moradorAtendeu: () => {
      if (!agente?.ativo()) return;
      agente.moradorEntrando();
      agente.moradorNaPonte();
      agente.moradorAtendeu();
    },
    agendar,
    relogio,
  });

  const midias = [];
  const ari = criarAriSintetico();
  agente = criarAgente({
    ari,
    api,
    motorPara: (m) => envolverMotor(motorPara(m), {
      relogio,
      t0,
      aoTextoIa: ({ texto, final }) => textosIa.push({ t: relogio(), texto: String(texto ?? ''), final: !!final }),
      ferramentas,
      uso,
    }),
    abrirMidia: async () => {
      const m = criarMidiaVirtual({ relogio, porta: 40000 + midias.length });
      midias.push(m);
      return m;
    },
    log,
    config: { modelo, voz: vozIa, sensibilidade, precos, vigia: 'desligado', modo: cenario.modo },
  });
  agente.aoTerminar(({ motivo }) => marcarFim(motivo));

  // ------------------------------------------------ microfone do visitante
  const fila = []; // { pcm, pos, resolver }
  let micInicio = null;
  let quadrosMic = 0;
  let mic = null;
  function quadroDoMic() {
    let q = Buffer.alloc(QUADRO_BYTES);
    let voz = false;
    while (fila.length) {
      const atual = fila[0];
      const resto = (atual.pcm?.length ?? 0) - atual.pos;
      if (resto <= 0) {
        fila.shift().resolver({ em: relogio() });
        continue;
      }
      const n = Math.min(QUADRO_BYTES, resto) & ~1;
      atual.pcm.copy(q, 0, atual.pos, atual.pos + n);
      atual.pos += n;
      voz = true;
      if (atual.pos >= atual.pcm.length) fila.shift().resolver({ em: relogio() });
      break;
    }
    if (cenario.ruido > 0) q = comRuido(q, cenario.ruido, sorteio);
    return { q, voz };
  }
  function passoMic() {
    const midia = midias[0];
    if (!midia?.receber) return;
    const agora = relogio();
    micInicio ??= agora;
    const devidos = Math.floor((agora - micInicio) / QUADRO_MS);
    let n = 0;
    while (quadrosMic < devidos && n < MAX_RECUPERAR) {
      const { q, voz } = quadroDoMic();
      if (voz) midia.ultimaFala = relogio();
      quadrosMic += 1;
      n += 1;
      try {
        midia.receber(q);
      } catch (e) {
        log.warn(`[sintetico] microfone: ${e.message}`);
      }
    }
    if (devidos - quadrosMic > MAX_RECUPERAR) quadrosMic = devidos; // atraso grande: não despeja tudo
  }
  const falar = (pcm) => new Promise((resolver) => { fila.push({ pcm, pos: 0, resolver }); });

  // ------------------------------------------------ turnos
  /** Espera a IA falar algo depois de `desde` e terminar; true se terminou, false no teto ou no fim. */
  async function turnoDaIa(desde, tetoMs) {
    const limite = relogio() + tetoMs;
    for (;;) {
      if (terminou) return false;
      const midia = midias[0];
      const agora = relogio();
      const pendente = ferramentas.some((f) => f.fim == null);
      const ultimaFerramenta = ferramentas.reduce((m, f) => Math.max(m, f.fim ?? 0), 0);
      if (!pendente && midia?.ultimoAudioEm != null && midia.ultimoAudioEm >= desde && midia.filaMs() <= 0
        && agora - midia.fimDaFala() >= tempos.silencioIaMs
        && agora - ultimaFerramenta >= tempos.aposFerramentaMs) return true;
      if (agora >= limite) return false;
      await Promise.race([dormir(50), fimPromessa]);
    }
  }
  const textoDesde = (desde) => textosIa.filter((x) => x.t >= desde).map((x) => x.texto).join(' ');

  // ------------------------------------------------ conversa
  let erro = null;
  let fimPor = null;
  const tetoGeral = agendar(() => { fimPor ??= 'tempo_max'; marcarFim('tempo_max'); }, cenario.tempoMaxS * 1000);
  try {
    // A saudação da IA pode sair antes de o iniciar devolver (a abertura vai ao motor dentro dele):
    // o primeiro turno conta desde antes de abrir, senão o áudio fica "antes do marco" e o turno some.
    const antesDeAbrir = relogio();
    const r = await agente.iniciar({ idChamada: 1, canalOrigem: 'sintetico-facial', atendidoEm: relogio() - 1000 });
    if (!r.ok) throw new Error('o agente não abriu a conversa (ver o log)');
    mic = setInterval(passoMic, QUADRO_MS);
    const roteiro = criarRoteiro(cenario);
    let marco = antesDeAbrir;
    let espera = tempos.esperaAberturaMs;
    for (;;) {
      if (terminou) break;
      const terminouTurno = await turnoDaIa(marco, roteiro.restantes || falas.length === 0 ? espera : tempos.esperaFinalMs);
      if (terminou) break;
      const textoIa = textoDesde(marco);
      const fala = roteiro.proxima(textoIa);
      if (!fala) {
        if (terminouTurno) {
          marco = relogio(); // a IA falou de novo: talvez uma reação ainda case no próximo turno
          continue;
        }
        // A IA já chamou encerrar: o agente ainda espera a despedida tocar (até ~8 s) antes do fim.
        if (ferramentas.some((f) => f.nome === 'encerrar')) {
          await Promise.race([dormir(10_000), fimPromessa]);
          if (terminou) break;
        }
        fimPor = 'roteiro';
        break;
      }
      if (fala.silencio_ms != null) {
        falas.push({ t_s: segundosDesde(t0, relogio()), silencio_ms: fala.silencio_ms });
        marco = relogio();
        await Promise.race([dormir(fala.silencio_ms), fimPromessa]);
        espera = tempos.esperaRespostaMs;
        continue;
      }
      // Respostas montadas na hora (ex.: persona respondendo a um esclarecimento) não estão no
      // lote sintetizado antes do cenário: sintetiza agora em vez de entregar um áudio vazio.
      let pcm = audios.get(chaveFala(fala));
      if (!pcm?.length && fala.texto) {
        caracteres += fala.texto.length;
        pcm = await sintetizar(fala.texto, { voz: vozDe(fala), taxa: taxaDe(fala), ssml: !!fala.ssml });
        audios.set(chaveFala(fala), pcm);
      }
      if (!pcm?.length) continue;
      falas.push({ t_s: segundosDesde(t0, relogio()), texto: fala.texto, voz: vozDe(fala), taxa: taxaDe(fala) ?? null, reacao: fala.reacao ?? null, sem_resposta_da_ia: !terminouTurno });
      // O turno da IA conta desde o último quadro de voz do visitante: a resposta pode sair antes de
      // esta espera acordar (o quadro de silêncio seguinte já leva o motor a responder).
      const saida = await Promise.race([falar(pcm), fimPromessa]);
      marco = Number.isFinite(saida?.em) ? saida.em : relogio();
      espera = tempos.esperaRespostaMs;
    }
  } catch (e) {
    erro = e.message;
    fimPor ??= 'erro';
  } finally {
    clearTimeout(tetoGeral);
    timers.delete(tetoGeral);
  }

  fimPor ??= 'agente';
  if (!terminou || motivoFim === 'tempo_max') await agente.encerrar('controle');
  await agente.ocioso();
  if (mic) clearInterval(mic);
  for (const h of timers) clearTimeout(h);
  timers.clear();
  for (const f of fila.splice(0)) f.resolver();

  const relatorio = api.estado.fim ?? null;
  const pedidos = api.estado.pedidos.map((p) => ({ ...p }));
  const execucao = { ferramentas, pedidos, relatorio };
  const expectativas = avaliarExpectativas(cenario.expectativas, execucao);
  const custoNova = custoUsd(modelo, uso, precos);
  const custoPolly = (caracteres * POLLY_NEURAL_USD_POR_MILHAO) / 1_000_000;
  const passou = !erro && relatorio != null && expectativas.every((e) => e.ok || e.opcional);
  return {
    cenario: { nome: cenario.nome, arquivo: cenario.arquivo, descricao: cenario.descricao },
    passou,
    erro,
    fim_por: fimPor, // agente (encerrou sozinho: ver motivo_fim) | roteiro | tempo_max | erro
    motivo_fim: relatorio?.motivo_fim ?? null,
    duracao_s: segundosDesde(t0, relogio()),
    expectativas,
    ferramentas,
    chamadas_api: api.chamadas,
    pedidos,
    alertas: api.estado.alertas,
    fotos: api.estado.fotos,
    falas,
    relatorio,
    uso,
    custo: {
      nova_usd: custoNova == null ? null : Number(custoNova.toFixed(6)),
      polly_usd: Number(custoPolly.toFixed(6)),
      polly_caracteres: caracteres,
    },
    log: log.linhas,
  };
}

/** Roda vários cenários, até `paralelo` ao mesmo tempo, na ordem da lista. */
export async function executarCenarios(cenarios, opcoes, { paralelo = 1, aoTerminar = () => {} } = {}) {
  const resultados = new Array(cenarios.length);
  let proximo = 0;
  async function trabalhador() {
    for (;;) {
      const i = proximo++;
      if (i >= cenarios.length) return;
      resultados[i] = await executarCenario(cenarios[i], { ...opcoes, semente: i + 1 });
      aoTerminar(resultados[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(paralelo, cenarios.length)) }, trabalhador));
  return resultados;
}
