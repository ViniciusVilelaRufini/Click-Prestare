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
//
// Caminho do facial (cenário com "caminho": { "tipo": "facial", ... } ou opcoes.caminho): a mídia passa a
// ser a REAL (abrirMidiaExterna: μ-law e meio-duplex de produção) ligada a um facial simulado
// (caminho-facial.js), e o visitante responde às perguntas de nome com a reação rápida sorteada em
// reacao_ms a partir do FIM AUDÍVEL da IA. Cada fala ganha ouvido, corte_inicio_ms, cortado_ms e
// reacao_efetiva_ms; o resultado ganha caminho, tsil_ms, interrupcoes_ia, eco e temporizador.
// Sem caminho, nada muda.
import { criarAgente } from '../../src/ia/agente.js';
import { custoUsd, PRECOS_USD_POR_MILHAO } from '../../src/ia/custo.js';
import { criarApiFalsa } from './api-falsa.js';
import { avaliarExpectativas, criarRoteiro, falasDaPersona } from './cenario.js';
import { aleatorio, comRuido } from './polly.js';
import { abrirMidiaPeloFacial, aparar, casaQuando, criarFacialSimulado, pareceEco, percentil, resolverCaminho, resumoMs } from './caminho-facial.js';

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
/** Atraso do temporizador do microfone (p95) acima disto marca a rodada como suspeita (cadência distorcida). */
const TEMPORIZADOR_SUSPEITO_MS = 15;
/** Reação efetiva acima do alvo por mais que isto: o executor atrasou o visitante (marcada no relatório). */
export const REACAO_ATRASADA_MS = 60;
/** Janela do texto da IA comparado com a transcrição do visitante (eco na transcrição). */
const JANELA_ECO_TEXTO_MS = 10_000;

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
function envolverMotor(motor, { relogio, t0, aoTextoIa, aoTextoUsuario = null, ferramentas, uso }) {
  return {
    iniciar(op) {
      return motor.iniciar({
        ...op,
        aoTexto: (ev) => {
          if (ev?.papel === 'ASSISTANT') aoTextoIa(ev);
          else if (ev?.papel === 'USER' && ev.final !== false) aoTextoUsuario?.(ev);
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
 *           relogio, eco(linha), semente,
 *           caminho: { tipo?: 'facial' | 'virtual', reacao_ms, reacao_quando, meio_duplex_ms, ... }
 *             (sobrepõe o caminho do cenário; ver resolverCaminho em caminho-facial.js),
 *           conferirNome: 'ligado' | 'primeiro' | 'log' | 'desligado' (config do agente; sem isso, o padrão dele),
 *           soletracao: 'ligado' | 'log' | 'desligado' (idem, a leitura da soletração, N7) }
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
    conferirNome = undefined,
    soletracao = undefined,
  } = opcoes;
  const caminho = resolverCaminho(cenario.caminho, opcoes.caminho);
  const tempos = { ...PADROES, ...Object.fromEntries(Object.entries(opcoes).filter(([k, v]) => k in PADROES && Number.isFinite(v))) };
  const log = criarLog(eco);
  const t0 = relogio();
  const sorteio = aleatorio(semente);

  // ------------------------------------------------ vozes (antes de abrir a sessão: sem espera no meio)
  const vozDe = (f) => f.voz ?? cenario.voz;
  const taxaDe = (f) => f.taxa ?? cenario.taxa;
  const chaveFala = (f) => JSON.stringify([f.texto, vozDe(f), taxaDe(f), !!f.ssml]);
  const audios = new Map();
  // Caminho do facial: sem o silêncio do começo do Polly, para a reação contar do começo da voz.
  const prepararAudio = (pcm) => (caminho ? aparar(pcm) : pcm);
  let caracteres = 0;
  const sinteseMs = new Map(); // chave → ms que o sintetizar levou (caminho do facial)
  const sintetizando = new Map(); // chave → promessa (síntese em andamento ou feita)
  /** O áudio da fala: do cache, ou sintetiza (uma vez por chave, mesmo pedida de vários lugares). */
  function garantirAudio(f) {
    const k = chaveFala(f);
    if (audios.get(k)?.length) return Promise.resolve(audios.get(k));
    if (!sintetizando.has(k)) {
      caracteres += f.texto.length;
      const t = relogio();
      const p = Promise.resolve(sintetizar(f.texto, { voz: vozDe(f), taxa: taxaDe(f), ssml: !!f.ssml })).then((pcm) => {
        sinteseMs.set(k, relogio() - t);
        const pronto = prepararAudio(pcm);
        audios.set(k, pronto);
        return pronto;
      });
      p.catch(() => {}); // quem espera vê o erro; a síntese adiantada (espiar) não pode derrubar o processo
      sintetizando.set(k, p);
    }
    return sintetizando.get(k);
  }
  const paraSintetizar = [
    ...(cenario.abertura ? [cenario.abertura] : []),
    ...cenario.falas.filter((f) => f.texto),
    ...cenario.reacoes.map((r) => ({ texto: r.diga, voz: r.voz, taxa: r.taxa, ssml: r.ssml })),
    // Caminho do facial: as respostas da persona também (a do nome é a que mais importa); sem isso a
    // latência do Polly entrava na reação rápida e escondia o corte (revisão de 10/12).
    ...(caminho ? falasDaPersona(cenario) : []),
  ];
  await Promise.all(paraSintetizar.map((f) => garantirAudio(f)));

  // ------------------------------------------------ peças
  const ferramentas = [];
  const uso = { falaEntrada: 0, falaSaida: 0, textoEntrada: 0, textoSaida: 0 };
  const textosIa = []; // { t, texto, final }
  const textosUsuario = []; // { t, texto } — o que o Nova Sonic ouviu (finais)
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
      aoTextoUsuario: caminho ? ({ texto }) => textosUsuario.push({ t: relogio(), texto: String(texto ?? '') }) : null,
      ferramentas,
      uso,
    }),
    abrirMidia: async () => {
      if (caminho) {
        const facial = criarFacialSimulado({
          relogio,
          sorteio,
          atrasoDescidaMs: caminho.atraso_descida_ms,
          jitterMs: caminho.jitter_ms,
          atrasoSubidaMs: caminho.atraso_subida_ms,
          ecoDb: caminho.eco_db,
          ecoCaudaMs: caminho.eco_cauda_ms,
        });
        const m = await abrirMidiaPeloFacial({ facial, silencioAposFalaMs: caminho.meio_duplex_ms, resgateEco: caminho.eco_resgate ?? 'medir', guardaEcoMs: caminho.eco_guarda_ms ?? 400, relogio, log });
        midias.push(m);
        return m;
      }
      const m = criarMidiaVirtual({ relogio, porta: 40000 + midias.length });
      midias.push(m);
      return m;
    },
    log,
    config: { modelo, voz: vozIa, sensibilidade, precos, vigia: 'desligado', modo: cenario.modo, ...(conferirNome ? { conferirNome } : {}), ...(soletracao ? { soletracao } : {}) },
  });
  agente.aoTerminar(({ motivo }) => marcarFim(motivo));

  // ------------------------------------------------ microfone do visitante
  const fila = []; // { pcm, pos, resolver, id }
  let micInicio = null;
  let quadrosMic = 0;
  let mic = null;
  let ultimoPassoMic = null;
  const atrasosMic = []; // caminho do facial: atraso do temporizador além dos 20 ms
  function quadroDoMic() {
    let q = Buffer.alloc(QUADRO_BYTES);
    let voz = false;
    let id = null;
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
      id = atual.id ?? null;
      if (atual.pos >= atual.pcm.length) fila.shift().resolver({ em: relogio() });
      break;
    }
    if (cenario.ruido > 0) q = comRuido(q, cenario.ruido, sorteio);
    return { q, voz, id };
  }
  /** Caminho do facial: o quadro sobe pelo facial simulado (μ-law, eco, atraso) até a mídia real. */
  function passoMicFacial(midia) {
    if (!midia.ligado()) return;
    const agora = relogio();
    if (ultimoPassoMic != null && atrasosMic.length < 100_000) atrasosMic.push(Math.max(0, agora - ultimoPassoMic - QUADRO_MS));
    ultimoPassoMic = agora;
    micInicio ??= agora;
    const devidos = Math.floor((agora - micInicio) / QUADRO_MS);
    let n = 0;
    while (quadrosMic < devidos && n < MAX_RECUPERAR) {
      const { q, voz, id } = quadroDoMic();
      quadrosMic += 1;
      n += 1;
      try {
        midia.facial.enviarQuadroDoMic(q, { fala: id, voz });
      } catch (e) {
        log.warn(`[sintetico] microfone: ${e.message}`);
      }
    }
    if (devidos - quadrosMic > MAX_RECUPERAR) quadrosMic = devidos;
    midia.facial.pulsar();
  }
  function passoMic() {
    const midia = midias[0];
    if (midia?.facial) return passoMicFacial(midia);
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
  const falar = (pcm, id = null) => new Promise((resolver) => { fila.push({ pcm, pos: 0, resolver, id }); });

  // ------------------------------------------------ turnos
  const textoDesde = (desde) => textosIa.filter((x) => x.t >= desde).map((x) => x.texto).join(' ');
  let roteiro = null;
  let ultimoTurno = null; // caminho do facial: { rapida, fimAudivel, alvoMs } do turno que acabou

  /** Espera a IA falar algo depois de `desde` e terminar; true se terminou, false no teto ou no fim. */
  async function turnoDaIa(desde, tetoMs) {
    if (midias[0]?.facial) return turnoDaIaFacial(desde, tetoMs);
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

  /**
   * Caminho do facial. Normal: fila da mídia e do facial vazias e silencioIaMs depois do fim do que
   * tocou. Reação rápida (a última frase da IA casa com caminho.reacao_quando): a fila da mídia vazia
   * e reacao_ms (sorteada uma vez por fim audível; a da reação do roteiro, se tiver) depois do FIM
   * AUDÍVEL no facial; o aposFerramentaMs vale só se a IA não voltou a falar depois da ferramenta.
   */
  async function turnoDaIaFacial(desde, tetoMs) {
    const limite = relogio() + tetoMs;
    let alvo = null;
    for (;;) {
      if (terminou) return false;
      const midia = midias[0];
      const { facial } = midia;
      const agora = relogio();
      const pendente = ferramentas.some((f) => f.fim == null);
      const ultimaFerramenta = ferramentas.reduce((m, f) => Math.max(m, f.fim ?? 0), 0);
      const falou = midia.ultimoTocarEm();
      const fimTocado = facial.fimTocado() ?? 0;
      const fimAudivel = facial.fimAudivel() ?? fimTocado;
      const texto = falou != null && falou >= desde ? textoDesde(desde) : '';
      const rapida = !!texto && casaQuando(texto, caminho.reacao_quando);
      if (rapida && (!alvo || alvo.fim !== fimAudivel)) {
        const fala = roteiro?.espiar(texto);
        // a resposta que vem: sintetiza já, durante a fala da IA (fora do caminho crítico)
        if (fala?.texto) {
          try {
            garantirAudio(fala).catch(() => {});
          } catch { /* o erro aparece quando a fala for usada */ }
        }
        const [a, b] = fala?.reacao_ms ?? caminho.reacao_ms;
        alvo = { fim: fimAudivel, ms: Math.round(a + sorteio() * (b - a)) };
      }
      // Rápida: conta do FIM AUDÍVEL; o silêncio que a IA deixa no fim da fila (Tsil) não segura o
      // visitante — só áudio com energia ainda por sair (a IA não terminou a frase).
      const pronto = rapida
        // 22/12: o fim audível tem de ser DESTE turno; no "Não consegui ouvir..." ele ainda era o da pergunta
        // anterior e o visitante falava por cima do começo da IA (corte falso da 2ª resposta).
        ? fimAudivel >= desde && midia.energiaNaFilaMs() <= 0 && agora - fimAudivel >= alvo.ms
          && (agora - ultimaFerramenta >= tempos.aposFerramentaMs || falou > ultimaFerramenta)
        : midia.filaMs() + facial.pendenteMs() <= 0 && agora - fimTocado >= tempos.silencioIaMs
          && agora - ultimaFerramenta >= tempos.aposFerramentaMs;
      if (!pendente && falou != null && falou >= desde && pronto) {
        ultimoTurno = { rapida, fimAudivel, alvoMs: rapida ? alvo.ms : null };
        return true;
      }
      if (agora >= limite) return false;
      await Promise.race([dormir(rapida ? 10 : 50), fimPromessa]);
    }
  }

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
    roteiro = criarRoteiro(cenario);
    let marco = antesDeAbrir;
    let espera = tempos.esperaAberturaMs;
    for (;;) {
      if (terminou) break;
      ultimoTurno = null;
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
      let esperouSinteseMs = 0;
      if (!pcm?.length && fala.texto) {
        const t = relogio();
        pcm = await garantirAudio(fala);
        esperouSinteseMs = relogio() - t;
      }
      if (!pcm?.length) continue;
      const registro = { t_s: segundosDesde(t0, relogio()), texto: fala.texto, voz: vozDe(fala), taxa: taxaDe(fala) ?? null, reacao: fala.reacao ?? null, sem_resposta_da_ia: !terminouTurno };
      falas.push(registro);
      let idFala = null;
      if (caminho) {
        idFala = falas.length;
        Object.defineProperty(registro, '_facial', {
          value: { id: idFala, inicio: relogio(), fimAudivel: ultimoTurno?.fimAudivel ?? null },
          enumerable: false,
        });
        registro.rapida = !!ultimoTurno?.rapida;
        registro.reacao_alvo_ms = ultimoTurno?.alvoMs ?? null;
        // latência do Polly, separada: quanto a síntese levou e quanto o visitante esperou por ela
        registro.sintese_ms = sinteseMs.get(chaveFala(fala)) ?? null;
        registro.sintese_espera_ms = esperouSinteseMs;
        if (esperouSinteseMs > 0 && registro.rapida) log.warn(`[sintetico] reação rápida esperou ${esperouSinteseMs} ms pela síntese de "${fala.texto}"`);
      }
      // O turno da IA conta desde o último quadro de voz do visitante: a resposta pode sair antes de
      // esta espera acordar (o quadro de silêncio seguinte já leva o motor a responder).
      const saida = await Promise.race([falar(pcm, idFala), fimPromessa]);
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
  // A mídia real tem temporizador próprio: garante que fechou (fechar é idempotente).
  for (const m of midias) if (m.facial) await m.fechar();
  for (const h of timers) clearTimeout(h);
  timers.clear();
  for (const f of fila.splice(0)) f.resolver();

  const relatorio = api.estado.fim ?? null;
  const pedidos = api.estado.pedidos.map((p) => ({ ...p }));
  const facial = caminho ? medirCaminho() : null;
  const execucao = {
    ferramentas,
    pedidos,
    relatorio,
    falas,
    interrupcoes_ia: facial ? facial.interrupcoes_ia : midias[0]?.limpezas ?? null,
    eco_no_motor: facial?.eco_no_motor ?? null,
    eco_na_transcricao: facial?.eco_na_transcricao ?? null,
    tsil_ms: facial?.tsil_ms ?? null,
  };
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
    ...(facial ?? {}),
  };

  /** Caminho do facial: completa as falas (ouvido, corte, reação) e junta as medidas da chamada. */
  function medirCaminho() {
    const midia = midias[0] ?? null;
    const falasDoRoteiro = falas.filter((f) => f._facial);
    falasDoRoteiro.forEach((f, i) => {
      const { id, inicio, fimAudivel } = f._facial;
      const ate = falasDoRoteiro[i + 1]?._facial.inicio ?? Infinity;
      f.ouvido = textosUsuario.filter((x) => x.t >= inicio && x.t < ate).map((x) => x.texto.trim()).filter(Boolean).join(' ');
      const c = midia?.corteDaFala(id) ?? null;
      f.corte_inicio_ms = c?.corte_inicio_ms ?? null;
      f.cortado_ms = c?.cortado_ms ?? null;
      const voz = midia?.facial.primeiraVoz(id) ?? null;
      f.reacao_efetiva_ms = voz != null && fimAudivel != null ? Math.round(voz - fimAudivel) : null;
      f.reacao_atrasada = f.rapida && f.reacao_alvo_ms != null && f.reacao_efetiva_ms != null
        && f.reacao_efetiva_ms - f.reacao_alvo_ms > REACAO_ATRASADA_MS;
    });
    // Eco na transcrição: o que o Nova Sonic "ouviu" do visitante parece a fala recente da IA.
    const ecoNaTranscricao = textosUsuario.filter((u) => {
      const ativa = falasDoRoteiro.filter((f) => f._facial.inicio <= u.t).at(-1);
      const textoIa = textosIa.filter((x) => x.t <= u.t && x.t >= u.t - JANELA_ECO_TEXTO_MS).map((x) => x.texto).join(' ');
      return pareceEco(u.texto, textoIa, ativa?.texto ?? '');
    }).map((u) => ({ t_s: segundosDesde(t0, u.t), ouvido: u.texto }));
    const p95 = percentil(atrasosMic, 95);
    return {
      caminho,
      tsil_ms: resumoMs(midia?.facial.tsil() ?? []),
      interrupcoes_ia: midia ? midia.interrupcoes() : 0,
      eco: typeof midia?.estatisticasEco === 'function' ? midia.estatisticasEco() : null,
      eco_no_motor: midia ? midia.ecoNoMotor() : null,
      eco_na_transcricao: ecoNaTranscricao,
      reacoes_atrasadas: falasDoRoteiro.filter((f) => f.reacao_atrasada).length,
      temporizador: { p95_atraso_ms: p95, suspeito: p95 != null && p95 > TEMPORIZADOR_SUSPEITO_MS },
    };
  }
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
