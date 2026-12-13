// Ponta UDP do externalMedia do Asterisk (RTP, connection_type client): o
// Asterisk manda o áudio do canal para 127.0.0.1:<porta> e nós respondemos
// para o endereço de onde os pacotes vieram (RTP simétrico), em quadros de
// 20 ms cadenciados pelo relógio. Padrão PCMU (ulaw, payload 0): em slin16
// (payload dinâmico) o Asterisk descartava o que voltava (bancada de 28/11).
import nodeDgram from 'node:dgram';
import { randomInt } from 'node:crypto';
import { lerRtp, montarRtp, trocarBytes16, QUADRO_BYTES, QUADRO_MS } from './rtp.js';
import { criarConversorUlaw } from './g711.js';

const AMOSTRAS_POR_QUADRO = QUADRO_BYTES / 2; // 320 a 16 kHz
const BYTES_POR_MS = QUADRO_BYTES / QUADRO_MS; // 32
const MAX_RECUPERAR = 3; // quadros enviados de uma vez quando o temporizador atrasa
const FILA_MAX_QUADROS = 3000; // 60 s de áudio; acima disso descarta o mais antigo
const LIMIAR_FALA_RMS = 600; // ~ -35 dBFS: acima disso conta como fala (VAD simples)
// Guarda do resgate: o eco do facial volta ~200 ms depois do último quadro enviado e a cauda dele dura
// ~120 ms (caminho do sintético); antes de 400 ms, energia na cauda é tratada como eco.
export const GUARDA_ECO_MS = 400;
// Fala mínima para resgatar quando ela acaba dentro da cauda (um "sim" curto tem ~250 ms): menos que isso
// é estalo ou ruído. Fala que atravessa o fim da cauda é resgatada com qualquer duração.
const FALA_MINIMA_RESGATE_MS = 160;

function rmsLe(pcm) {
  const n = Math.floor(pcm.length / 2);
  if (!n) return 0;
  let soma = 0;
  for (let i = 0; i < n; i += 1) {
    const v = pcm.readInt16LE(i * 2);
    soma += v * v;
  }
  return Math.sqrt(soma / n);
}

export async function abrirMidiaExterna({
  dgram = nodeDgram,
  relogio = Date.now,
  agendar = (fn, ms) => setTimeout(fn, ms),
  log = console,
  // 'ulaw' (PCMU 8 kHz, payload 0; o de produção) ou 'slin16' (L16 16 kHz, payload dinâmico: o Asterisk
  // descarta o que volta). O motor sempre vê PCM 16 kHz LE.
  formato = 'ulaw',
  // Meio-duplex contra eco: enquanto a IA fala e por este tempo depois, o motor recebe silêncio no lugar
  // do microfone do facial (bancada 28/11: a IA ouvia a própria voz, se interrompia e respondia ao eco).
  // 0 desliga.
  silencioAposFalaMs = 0,
  // Resgate da fala na cauda (12/12): a cauda segue zerada em tempo real, mas o áudio dela fica guardado;
  // quando o microfone volta, a fala que começou depois de `guardaEcoMs` (o eco já acabou) vai ao motor
  // antes do quadro ao vivo. 22 de 75 caudas reais cortavam o começo da resposta ("dois anos", "nícius").
  resgateEco = true,
  guardaEcoMs = GUARDA_ECO_MS,
} = {}) {
  const ulaw = formato === 'ulaw';
  const conversor = ulaw ? criarConversorUlaw() : null;
  // Quadro de 20 ms já no formato do fio (640 B LE de 16 kHz na entrada).
  const codificar = (le) => (ulaw ? conversor.paraUlaw(le) : trocarBytes16(le));
  const avancoTs = ulaw ? AMOSTRAS_POR_QUADRO / 2 : AMOSTRAS_POR_QUADRO;
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve, reject) => {
    socket.on('error', (e) => {
      reject(e);
      log.warn(`[ia-midia] erro no socket: ${e.message}`);
    });
    socket.bind(0, '127.0.0.1', resolve);
  });
  const porta = socket.address().port;

  let remoto = null; // { address, port } aprendido dos pacotes do Asterisk
  // Payload da voz: 0 fixo em ulaw; em slin16 (dinâmico), o do primeiro pacote. Pacote de outro payload
  // (ruído de conforto 13, DTMF 101...) é descartado: não vira áudio ao motor nem muda o pt do que enviamos.
  let pt = ulaw ? 0 : null;
  let aoAudioFn = null;
  let ultimaFala = null;
  let fechado = false;

  const fila = []; // quadros completos já em big-endian (prontos para o RTP)
  // Sobra (< 640 B) ainda em little-endian, como veio do motor: os bytes só são
  // trocados depois de juntar, para um pedaço de tamanho ímpar não desalinhar as amostras.
  let resto = Buffer.alloc(0);
  const ssrc = randomInt(0, 2 ** 32 - 1);
  let seq = randomInt(0, 0x10000);
  let ts = randomInt(0, 2 ** 32 - 1);
  let enviouAnterior = false;
  let ultimoEnvio = null; // relógio do último quadro de voz enviado ao Asterisk
  let enviados = 0; // quadros de voz que saíram para o Asterisk (vigia de mídia do agente)

  // Telemetria do meio-duplex (análise 10/12: o começo da fala de quem responde logo depois da IA
  // some — "nícius", "dois anos", CPF com 10 dígitos). Só números; o que vai ao motor não muda.
  // Na cauda (a IA já parou de enviar, o microfone ainda zerado), conta os quadros com energia de
  // fala. Se, no quadro em que o microfone volta, a energia vem contínua desde dentro da cauda, é
  // fala do visitante cortada (o eco do facial acaba bem antes): conta um corte e quanto foi zerado.
  // Ruído alto e constante no portão (acima do limiar) também conta como corte: é uma estimativa.
  // Telemetria do resgate: resgates/resgatado_ms (falas da cauda que foram ao motor e quanto áudio);
  // resgate_inicio_min_ms (o começo mais cedo de uma fala resgatada, ms depois do último quadro da IA);
  // eco_fim_max_ms (fim da energia que começa antes da guarda — o eco real —, com ou sem resgate): as duas
  // calibram a guarda (VOZ_IA_ECO_GUARDA_MS) com as chamadas reais.
  const eco = { caudas: 0, cortes: 0, cortado_ms: 0, energia_cauda_ms: 0, max_corte_ms: 0, resgates: 0, resgatado_ms: 0, resgate_inicio_min_ms: null, eco_fim_max_ms: 0 };
  // Áudio real da cauda atual (só com o resgate ligado): { pcm, t, energia, quadro }. `t` = ms desde o último
  // quadro da IA pelo carimbo do RTP (revisão: a hora de chegada engana — uma rajada atrasada do 4G punha o
  // eco gravado a 200 ms depois da guarda).
  const cauda = [];
  let caudaDesde = null; // relógio do último quadro da IA quando a cauda atual começou
  let caudaBase = null; // { ts, t } do 1º quadro da cauda
  let caudaSemResgate = false; // a IA foi interrompida (limpar): o áudio cortado no meio não tem fim de frase
  let entrada = 0; // número do quadro do microfone (vai ao aoAudio: o sintético liga o resgatado ao original)
  const maxQuadrosCauda = Math.ceil(silencioAposFalaMs / QUADRO_MS) + 2;
  const guarda = Math.max(0, Math.min(guardaEcoMs, silencioAposFalaMs));
  const tsPorMs = ulaw ? 8 : 16;

  /**
   * Quadros da cauda a resgatar ou []. A fala resgatada COMEÇA depois da guarda, depois de 2 quadros sem
   * energia (revisão: energia contínua desde antes da guarda é o eco emendado — "...anos ou mais?" chegava ao
   * motor como "Mais." e valia maioridade), e tem 160 ms ou atravessa o fim da cauda.
   */
  function escolherResgate(atualComEnergia) {
    for (let k = 0; k < cauda.length; k += 1) {
      if (!cauda[k].energia) continue;
      let n = 0;
      while (k + n < cauda.length && cauda[k + n].energia) n += 1;
      const inicioDeFala = cauda[k].t >= guarda && k >= 2 && !cauda[k - 1].energia && !cauda[k - 2].energia;
      const atravessa = k + n === cauda.length && atualComEnergia;
      if (inicioDeFala && (atravessa || n * QUADRO_MS >= FALA_MINIMA_RESGATE_MS)) return cauda.slice(k - 1);
      k += n - 1;
    }
    return [];
  }

  /** Fim da cauda: anota até onde foi a energia que começou antes da guarda (o eco). */
  function anotarEcoDaCauda() {
    let k = cauda.findIndex((q) => q.energia);
    if (k < 0 || cauda[k].t >= guarda) return;
    while (k + 1 < cauda.length && cauda[k + 1].energia) k += 1;
    eco.eco_fim_max_ms = Math.max(eco.eco_fim_max_ms, Math.round(cauda[k].t + QUADRO_MS));
  }

  let emCauda = false;
  let energiaDesde = null; // início da sequência atual de quadros com energia, dentro da cauda
  function medirCauda(comFila, naCauda, comEnergia, agora) {
    if (comFila) {
      emCauda = false;
      energiaDesde = null;
      return;
    }
    if (naCauda) {
      if (!emCauda) {
        emCauda = true;
        eco.caudas += 1;
        energiaDesde = null;
      }
      if (comEnergia) {
        eco.energia_cauda_ms += QUADRO_MS;
        if (energiaDesde == null) energiaDesde = agora;
      } else {
        energiaDesde = null;
      }
      return;
    }
    if (!emCauda) return;
    emCauda = false;
    if (comEnergia && energiaDesde != null) {
      const ms = Math.max(QUADRO_MS, agora - energiaDesde);
      eco.cortes += 1;
      eco.cortado_ms += ms;
      eco.max_corte_ms = Math.max(eco.max_corte_ms, ms);
    }
    energiaDesde = null;
  }

  socket.on('message', (msg, rinfo) => {
    if (fechado) return;
    const p = lerRtp(msg);
    if (!p) return;
    remoto = { address: rinfo.address, port: rinfo.port };
    if (pt == null) pt = p.pt;
    if (p.pt !== pt) return;
    let pcm = ulaw ? conversor.paraPcm16k(p.carga) : trocarBytes16(p.carga);
    const agora = relogio();
    const comFila = fila.length > 0 || resto.length > 0;
    const naCauda = !comFila && ultimoEnvio != null && agora - ultimoEnvio < silencioAposFalaMs;
    const iaFalando = silencioAposFalaMs > 0 && (comFila || naCauda);
    const rms = rmsLe(pcm);
    entrada += 1;
    if (silencioAposFalaMs > 0) medirCauda(comFila, naCauda, rms >= LIMIAR_FALA_RMS, agora);
    let resgatados = [];
    if (resgateEco && silencioAposFalaMs > 0) {
      if (comFila) cauda.length = 0; // a IA voltou a falar: o que estava na cauda não é resposta
      else if (naCauda) {
        // Revisão: a IA mandou um trecho curto que saiu inteiro entre dois pacotes do microfone — outra cauda.
        if (cauda.length && caudaDesde !== ultimoEnvio) cauda.length = 0;
        if (!cauda.length) {
          caudaDesde = ultimoEnvio;
          caudaBase = { ts: p.ts, t: agora - caudaDesde };
        }
        const t = caudaBase.t + ((p.ts - caudaBase.ts) | 0) / tsPorMs;
        cauda.push({ pcm: Buffer.from(pcm), t, energia: rms >= LIMIAR_FALA_RMS, quadro: entrada });
        if (cauda.length > maxQuadrosCauda) cauda.shift();
      } else if (cauda.length) {
        anotarEcoDaCauda();
        resgatados = caudaSemResgate ? [] : escolherResgate(rms >= LIMIAR_FALA_RMS);
        if (resgatados.length) {
          eco.resgates += 1;
          eco.resgatado_ms += resgatados.length * QUADRO_MS;
          const inicio = Math.round(resgatados[0].t);
          eco.resgate_inicio_min_ms = eco.resgate_inicio_min_ms == null ? inicio : Math.min(eco.resgate_inicio_min_ms, inicio);
          ultimaFala = agora;
        }
        cauda.length = 0;
        caudaSemResgate = false;
      }
    }
    if (iaFalando) pcm = Buffer.alloc(pcm.length);
    else if (rms >= LIMIAR_FALA_RMS) ultimaFala = agora;
    if (aoAudioFn) {
      try {
        // 2º argumento: { quadro, resgate? } — o motor ignora; o sintético usa para medir o corte.
        for (const q of resgatados) aoAudioFn(q.pcm, { quadro: q.quadro, resgate: true });
        aoAudioFn(pcm, { quadro: entrada });
      } catch (e) {
        log.warn(`[ia-midia] aoAudio falhou: ${e.message}`);
      }
    }
  });

  function proximoQuadro() {
    if (fila.length) return fila.shift();
    if (resto.length) {
      const q = Buffer.alloc(QUADRO_BYTES); // completa com silêncio
      resto.subarray(0, resto.length & ~1).copy(q, 0); // byte ímpar final (meia amostra) é descartado
      resto = Buffer.alloc(0);
      return codificar(q);
    }
    return null;
  }

  function enviarQuadro() {
    // O tempo do RTP anda sempre, com ou sem áudio (o silêncio não é enviado).
    ts += avancoTs;
    if (!remoto) {
      enviouAnterior = false;
      return;
    }
    const carga = proximoQuadro();
    if (!carga) {
      enviouAnterior = false;
      return;
    }
    seq = (seq + 1) & 0xffff;
    const pacote = montarRtp({ pt: pt ?? 118, seq, ts, ssrc, carga, marcador: !enviouAnterior });
    enviouAnterior = true;
    ultimoEnvio = relogio();
    try {
      socket.send(pacote, remoto.port, remoto.address);
      enviados += 1;
    } catch (e) {
      log.warn(`[ia-midia] envio falhou: ${e.message}`);
    }
  }

  let proximo = relogio() + QUADRO_MS;
  function passo() {
    if (fechado) return;
    const agora = relogio();
    let n = 0;
    while (agora >= proximo && n < MAX_RECUPERAR) {
      enviarQuadro();
      proximo += QUADRO_MS;
      n += 1;
    }
    // Atraso grande (processo parado) ou relógio que voltou: recomeça a cadência.
    if (agora - proximo > MAX_RECUPERAR * QUADRO_MS || proximo - agora > 5 * QUADRO_MS) {
      proximo = agora + QUADRO_MS;
    }
    agendar(passo, Math.max(0, proximo - agora));
  }
  agendar(passo, QUADRO_MS);

  return {
    porta,
    aoAudio(fn) { aoAudioFn = fn; },

    /** Enfileira PCM 16 kHz little-endian para tocar em quadros de 640 B. */
    tocar(pcm16le) {
      if (fechado || !pcm16le?.length) return;
      caudaSemResgate = false;
      const le = resto.length ? Buffer.concat([resto, pcm16le]) : pcm16le;
      let i = 0;
      for (; i + QUADRO_BYTES <= le.length; i += QUADRO_BYTES) fila.push(codificar(le.subarray(i, i + QUADRO_BYTES)));
      resto = Buffer.from(le.subarray(i));
      if (fila.length > FILA_MAX_QUADROS) fila.splice(0, fila.length - FILA_MAX_QUADROS);
    },

    /** Barge-in: descarta o que ainda não foi tocado. */
    limpar() {
      caudaSemResgate = true; // barge-in: o que ainda toca no facial foi cortado no meio, sem fim de frase
      fila.length = 0;
      resto = Buffer.alloc(0);
    },

    formato,
    filaMs: () => fila.length * QUADRO_MS + resto.length / BYTES_POR_MS,
    ultimaFalaEm: () => ultimaFala,
    quadrosEnviados: () => enviados,
    /** Telemetria do meio-duplex (só números): caudas, cortes, ms zerados de fala, energia na cauda. */
    estatisticasEco: () => ({ ...eco, cauda_ms: silencioAposFalaMs, guarda_ms: resgateEco ? guarda : null }),

    async fechar() {
      if (fechado) return;
      fechado = true;
      fila.length = 0;
      resto = Buffer.alloc(0);
      await new Promise((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      });
    },
  };
}
