// Ponta UDP do externalMedia do Asterisk (RTP, connection_type client): o
// Asterisk manda o áudio do canal para 127.0.0.1:<porta> e nós respondemos
// para o endereço de onde os pacotes vieram (RTP simétrico), em quadros de
// 20 ms cadenciados pelo relógio. Padrão PCMU (ulaw, payload 0): em slin16
// (payload dinâmico) o Asterisk descartava o que voltava (bancada de 28/11).
import nodeDgram from 'node:dgram';
import { randomInt } from 'node:crypto';
import { lerRtp, montarRtp, trocarBytes16, QUADRO_BYTES, QUADRO_MS } from './rtp.js';
import { criarConversorUlaw, ulawParaPcm8k } from './g711.js';

const AMOSTRAS_POR_QUADRO = QUADRO_BYTES / 2; // 320 a 16 kHz
const BYTES_POR_MS = QUADRO_BYTES / QUADRO_MS; // 32
const MAX_RECUPERAR = 3; // quadros enviados de uma vez quando o temporizador atrasa
const FILA_MAX_QUADROS = 3000; // 60 s de áudio; acima disso descarta o mais antigo
const LIMIAR_FALA_RMS = 600; // ~ -35 dBFS: acima disso conta como fala (VAD simples)
// 22/12: fala baixa na cauda ("Edson." só passava de 600 em 60 ms). Só vale quando a cauda começou em silêncio
// também neste limiar (nem eco baixo, nem ruído de rua): o motor ouviria o mesmo som ao vivo.
const LIMIAR_FALA_BAIXA_RMS = 200;
// 22/12: a Nova manda silêncio no fim da frase (80 ms em geral, 580 a 980 ms em algumas chamadas). Contado como
// fala da IA, ele esticava a surdez e "Daniela Rocha" chegava "rocha". Quadro abaixo disto não é voz da IA.
const LIMIAR_VOZ_IA_RMS = 250; // o chiado do fim da frase passava de 60 (h16: "Leandro" chegou "Sandro")
// Guarda do resgate: o eco do facial volta ~200 ms depois do último quadro enviado e a cauda dele dura
// ~120 ms (caminho do sintético); antes de 400 ms, energia na cauda é tratada como eco.
export const GUARDA_ECO_MS = 400;
// 22/12 (h07: "Edson." dito 250 ms depois da pergunta cabia inteiro na cauda e sumia duas vezes seguidas): onde há
// eco, a cauda já COMEÇA com energia (o microfone ainda devolve o fim da frase). Se o começo dela veio em silêncio
// e a chamada não mostra eco, a guarda cai para isto. Nas chamadas reais o eco do terminal ficou em 0.
export const GUARDA_SEM_ECO_MS = 200;
// Fala mínima para resgatar quando ela acaba dentro da cauda (um "sim" curto tem ~250 ms): menos que isso
// é estalo ou ruído. Palavra com pausa no meio ("Ed-son") soma os pedaços. Fala que atravessa o fim da cauda é resgatada com qualquer duração.
const FALA_MINIMA_RESGATE_MS = 140;
// 22/12 (laboratório f04): "Oi, boa tarde. [pausa] Sou o Carlos..." — a Nova respondia na pausa e o meio-duplex
// jogava fora o resto da frase. Quem já está falando quando a IA vai começar é ouvido até terminar: a fala da IA
// fica na fila, com o microfone aberto. Só com o resgate 'ligado' (a mesma chave desliga os dois).
const ESPERA_RECENTE_MS = 200; // falou há menos que isto = ainda está falando
const ESPERA_SILENCIO_MS = 400; // silêncio que encerra a fala da pessoa
const ESPERA_MAX_MS = 5000; // passou disto é barulho constante, não fala: solta e não espera mais nesta chamada
const ESPERA_INICIO_MS = 160; // a pessoa começou junto com a IA: antes disto o eco do terminal ainda não voltou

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
  // 'ligado' | 'medir' (calcula e conta, não envia) | 'desligado'; true/false = ligado/desligado.
  resgateEco = 'medir',
  guardaEcoMs = GUARDA_ECO_MS,
  // Taxa do PCM entregue ao aoAudio: 16000 (padrão; o motor da IA) ou 8000 (escuta com VOZ_ESCUTA_TAXA=8000:
  // o μ-law decodificado amostra a amostra, sem interpolar). 8000 só em ulaw e sem meio-duplex (a cauda
  // conta quadros de 16 kHz).
  taxaAoAudio = 16000,
} = {}) {
  if (taxaAoAudio !== 16000 && (taxaAoAudio !== 8000 || formato !== 'ulaw' || silencioAposFalaMs > 0)) {
    throw new Error(`taxaAoAudio ${taxaAoAudio} inválida (8000 só com formato ulaw e sem silencioAposFalaMs)`);
  }
  const modoResgate = resgateEco === true ? 'ligado' : resgateEco === false ? 'desligado' : ['ligado', 'medir', 'desligado'].includes(resgateEco) ? resgateEco : 'medir';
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

  const fila = []; // quadros completos já em big-endian (prontos para o RTP): { carga, voz }
  let vozNaFila = 0; // quantos quadros da fila têm voz (o resto é o silêncio que a Nova manda)
  // Sobra (< 640 B) ainda em little-endian, como veio do motor: os bytes só são
  // trocados depois de juntar, para um pedaço de tamanho ímpar não desalinhar as amostras.
  let resto = Buffer.alloc(0);
  const ssrc = randomInt(0, 2 ** 32 - 1);
  let seq = randomInt(0, 0x10000);
  let ts = randomInt(0, 2 ** 32 - 1);
  let enviouAnterior = false;
  let ultimaVozIa = null; // relógio do último quadro COM VOZ da IA enviado ao Asterisk (a cauda conta daqui)
  let enviados = 0; // quadros de voz que saíram para o Asterisk (vigia de mídia do agente)

  // Telemetria do meio-duplex (análise 10/12: o começo da fala de quem responde logo depois da IA
  // some — "nícius", "dois anos", CPF com 10 dígitos). Só números; o que vai ao motor não muda.
  // Na cauda (a IA já parou de enviar, o microfone ainda zerado), conta os quadros com energia de
  // fala. Se, no quadro em que o microfone volta, a energia vem contínua desde dentro da cauda, é
  // fala do visitante cortada (o eco do facial acaba bem antes): conta um corte e quanto foi zerado.
  // Ruído alto e constante no portão (acima do limiar) também conta como corte: é uma estimativa.
  // Telemetria do resgate (medida também no modo 'medir', em que nada é enviado): resgates/resgatado_ms (falas
  // da cauda resgatadas — ou que seriam — e quanto áudio); resgate_inicio_min_ms (o começo mais cedo, ms depois
  // do último quadro da IA); eco_fim_max_ms (até onde vai a energia que começa antes da guarda, juntando as
  // pausas entre palavras — o eco real); eco_alem_guarda (caudas cujo eco passou da guarda: a guarda está curta);
  // caudas_invalidas (outro SSRC ou salto do carimbo: a cauda não resgata). Calibram VOZ_IA_ECO_GUARDA_MS.
  const eco = {
    caudas: 0, cortes: 0, cortado_ms: 0, energia_cauda_ms: 0, max_corte_ms: 0,
    esperas: 0, resgates: 0, resgatado_ms: 0, resgate_inicio_min_ms: null, eco_fim_max_ms: 0, eco_alem_guarda: 0, caudas_invalidas: 0,
  };
  // Áudio real da cauda atual: { pcm, chegada, ts, seq, energia, quadro } (chegada = ms desde o último quadro da IA).
  const cauda = [];
  let caudaDesde = null; // relógio do último quadro da IA quando a cauda atual começou
  let caudaSsrc = null;
  let caudaInvalida = false; // outro SSRC ou salto do carimbo no meio da cauda: o tempo não é confiável
  let caudaSemResgate = false; // a IA foi interrompida (limpar): o áudio cortado no meio não tem fim de frase
  // 22/12 (laboratório 46: "Socorro!" gritado por cima do aviso): fala do visitante jogada fora enquanto a IA
  // falava. O agente usa para perguntar de novo logo, sem esperar o silêncio inteiro.
  let perdidaMs = 0;
  let quadrosSurdos = 0;
  let quadrosSurdosComVoz = 0;
  let entrada = 0; // número do quadro do microfone (vai ao aoAudio: o sintético liga o resgatado ao original)
  const esperaPossivel = modoResgate === 'ligado' && silencioAposFalaMs > 0;
  let barulhoConstante = false;
  let segurando = null; // relógio de quando a fala da IA foi segurada; null = tocando normal
  let turnoIa = null; // começo da fala atual da IA: { vozDesde, tocados, surdos }
  const maxQuadrosCauda = Math.ceil(silencioAposFalaMs / QUADRO_MS) + 2;
  const guarda = Math.max(0, Math.min(guardaEcoMs, silencioAposFalaMs));
  const guardaSemEco = Math.min(guarda, GUARDA_SEM_ECO_MS);
  let caudasLimpas = 0; // caudas que começaram em silêncio (sem eco) e que começaram com energia
  let caudasSujas = 0;
  const podeEsperar = () => esperaPossivel && !barulhoConstante && caudasSujas <= caudasLimpas;
  const noInicioDaIa = (agora) => turnoIa && (turnoIa.vozDesde == null || agora - turnoIa.vozDesde <= ESPERA_INICIO_MS);

  /** Segura a fala da IA; o pedacinho que já tocou volta para a fila (a frase recomeça inteira). */
  function segurar(agora) {
    segurando = agora;
    eco.esperas += 1;
    for (const q of turnoIa.tocados) if (q.voz) vozNaFila += 1;
    fila.unshift(...turnoIa.tocados);
    turnoIa = { vozDesde: null, tocados: [], surdos: [] };
  }

  /** true = a fala da IA continua segurada neste quadro. */
  function esperarPessoa(agora) {
    if (segurando != null) {
      if (agora - segurando >= ESPERA_MAX_MS) barulhoConstante = true;
      else if (agora - ultimaFala < ESPERA_SILENCIO_MS) return true;
      segurando = null;
      return false;
    }
    if (turnoIa || !vozNaFila || (ultimaVozIa != null && agora - ultimaVozIa < silencioAposFalaMs)) return false;
    turnoIa = { vozDesde: null, tocados: [], surdos: [] };
    if (!podeEsperar() || ultimaFala == null || agora - ultimaFala > ESPERA_RECENTE_MS) return false;
    segurar(agora);
    return true;
  }
  const tsPorMs = ulaw ? 8 : 16;
  const tsQuadro = QUADRO_MS * tsPorMs;
  const PAUSA_ENTRE_PALAVRAS_MS = 100; // o eco de uma frase tem pausas; até isto ainda é o mesmo eco

  /**
   * Os quadros da cauda no tempo em que foram gravados (pelo carimbo do RTP), ancorados no quadro que chegou
   * com MENOS atraso (revisão 2: ancorar no 1º empurrava todo o eco para depois da guarda quando o 1º vinha
   * numa rajada atrasada do 4G), em ordem.
   */
  function quadrosNoTempo() {
    const ts0 = cauda[0].ts;
    const rel = (q) => ((q.ts - ts0) | 0) / tsPorMs;
    let ancora = Infinity;
    for (const q of cauda) ancora = Math.min(ancora, q.chegada - rel(q));
    return cauda.map((q) => ({ ...q, t: ancora + rel(q) })).sort((x, y) => x.t - y.t);
  }

  /** Os quadros com energia da palavra que começa em k, juntando as pausas curtas de dentro dela. */
  function quadrosDaPalavra(qs, k) {
    const comEnergia = [qs[k]];
    for (let m = k + 1; m < qs.length; m += 1) {
      if (!qs[m].energia) continue;
      if (qs[m].t - comEnergia.at(-1).t > PAUSA_ENTRE_PALAVRAS_MS) break;
      comEnergia.push(qs[m]);
    }
    return comEnergia;
  }
  const energiaDaPalavra = (qs, k) => quadrosDaPalavra(qs, k).length * QUADRO_MS;
  const palavraAtravessa = (qs, k) => qs.at(-1).t - quadrosDaPalavra(qs, k).at(-1).t < PAUSA_ENTRE_PALAVRAS_MS;

  /** A guarda desta cauda: a curta quando ela começou em silêncio e a chamada não mostra eco. */
  function guardaDaCauda(qs) {
    const suja = qs.some((q) => q.energia && q.t < guardaSemEco);
    if (suja) caudasSujas += 1;
    else caudasLimpas += 1;
    return !suja && caudasLimpas > caudasSujas ? guardaSemEco : guarda;
  }

  /**
   * Quadros a resgatar ou []. A fala resgatada COMEÇA depois da guarda, depois de 2 quadros seguidos sem
   * energia (energia contínua desde antes da guarda é o eco emendado: "...anos ou mais?" chegava ao motor como
   * "Mais."), e tem 160 ms ou atravessa o fim da cauda.
   */
  function escolherResgate(qs, atualComEnergia, guardaAgora) {
    const seguido = (a, b) => b.t - a.t <= QUADRO_MS * 1.5;
    for (let k = 0; k < qs.length; k += 1) {
      if (!qs[k].energia) continue;
      let n = 1;
      while (k + n < qs.length && qs[k + n].energia && seguido(qs[k + n - 1], qs[k + n])) n += 1;
      const inicioDeFala = qs[k].t >= guardaAgora && k >= 2 && !qs[k - 1].energia && !qs[k - 2].energia
        && seguido(qs[k - 2], qs[k - 1]) && seguido(qs[k - 1], qs[k]);
      const atravessa = k + n === qs.length && atualComEnergia;
      if (inicioDeFala && (atravessa || energiaDaPalavra(qs, k) >= FALA_MINIMA_RESGATE_MS || (palavraAtravessa(qs, k) && atualComEnergia))) return qs.slice(k - 1);
      k += n - 1;
    }
    return [];
  }

  /**
   * Fim da cauda: até onde foi a energia que começou antes da guarda, juntando as pausas curtas (o eco). Só nas
   * caudas em que o visitante esperou (termina em silêncio, sem fala resgatável): a fala de quem responde
   * rápido emendava no eco e o "eco" medido ia a 700 ms (sintético 12/12) — a calibração nunca fecharia.
   */
  function anotarEcoDaCauda(qs, atualComEnergia) {
    if (atualComEnergia || qs.some((q) => q.energia && q.t >= silencioAposFalaMs - PAUSA_ENTRE_PALAVRAS_MS)) return;
    let k = qs.findIndex((q) => q.energia);
    if (k < 0 || qs[k].t >= guarda) return;
    let ultimo = k;
    for (let m = k + 1; m < qs.length; m += 1) {
      if (!qs[m].energia) continue;
      if (qs[m].t - qs[ultimo].t > PAUSA_ENTRE_PALAVRAS_MS) break;
      ultimo = m;
    }
    const fim = Math.round(qs[ultimo].t + QUADRO_MS);
    eco.eco_fim_max_ms = Math.max(eco.eco_fim_max_ms, fim);
    if (fim > guarda) eco.eco_alem_guarda += 1;
  }

  /** Guarda o quadro na cauda: descarta o pacote repetido; outro SSRC ou salto do carimbo invalidam a cauda. */
  function guardarNaCauda(p, pcm, agora, rms) {
    if (cauda.some((q) => q.seq === p.seq)) return; // pacote duplicado na rede
    const ant = cauda.at(-1);
    if (ant) {
      const esperado = ((p.seq - ant.seq) & 0xffff) * tsQuadro;
      if (p.ssrc !== caudaSsrc || Math.abs(((p.ts - ant.ts) | 0) - esperado) > 3 * tsQuadro) caudaInvalida = true;
    } else caudaSsrc = p.ssrc;
    cauda.push({ pcm: Buffer.from(pcm), chegada: agora - caudaDesde, ts: p.ts, seq: p.seq, rms, energia: rms >= LIMIAR_FALA_RMS, quadro: entrada });
    if (cauda.length > maxQuadrosCauda) cauda.shift();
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
    let pcm = taxaAoAudio === 8000 ? ulawParaPcm8k(p.carga) : ulaw ? conversor.paraPcm16k(p.carga) : trocarBytes16(p.carga);
    const agora = relogio();
    let comFila = segurando == null && (vozNaFila > 0 || (resto.length > 0 && rmsLe(resto) >= LIMIAR_VOZ_IA_RMS));
    const naCauda = !comFila && ultimaVozIa != null && agora - ultimaVozIa < silencioAposFalaMs;
    const rms = rmsLe(pcm);
    entrada += 1;
    let comecoOuvido = []; // o começo da fala que tinha sido zerado, quando ela começa junto com a IA
    if (comFila && podeEsperar() && noInicioDaIa(agora)) {
      const surdos = turnoIa.surdos;
      if (rms >= LIMIAR_FALA_RMS && surdos.at(-1)?.rms >= LIMIAR_FALA_RMS) {
        comecoOuvido = surdos.slice(-3);
        segurar(agora);
        ultimaVozIa = null;
        comFila = false;
      } else surdos.push({ pcm: Buffer.from(pcm), rms, quadro: entrada });
    } else if (!comFila && !naCauda && segurando == null) turnoIa = null;
    if (silencioAposFalaMs > 0) medirCauda(comFila, naCauda, rms >= LIMIAR_FALA_RMS, agora);
    let resgatados = [];
    if (modoResgate !== 'desligado' && silencioAposFalaMs > 0) {
      if (comFila) cauda.length = 0; // a IA voltou a falar: o que estava na cauda não é resposta
      else if (naCauda) {
        // Revisão: a IA mandou um trecho curto que saiu inteiro entre dois pacotes do microfone — outra cauda.
        if (cauda.length && caudaDesde !== ultimaVozIa) cauda.length = 0;
        if (!cauda.length) {
          caudaDesde = ultimaVozIa;
          caudaInvalida = false;
        }
        guardarNaCauda(p, pcm, agora, rms);
      } else if (cauda.length) {
        const qs = quadrosNoTempo();
        if (caudaInvalida) eco.caudas_invalidas += 1;
        const guardaAgora = guardaDaCauda(qs);
        let achados = caudaSemResgate || caudaInvalida ? [] : escolherResgate(qs, rms >= LIMIAR_FALA_RMS, guardaAgora);
        // Sem eco nenhum, procura a fala também no limiar baixo (acha mais, ou acha o começo antes).
        if (!caudaSemResgate && !caudaInvalida && guardaAgora < guarda && !qs.some((q) => q.rms >= LIMIAR_FALA_BAIXA_RMS && q.t < guardaSemEco)) {
          const baixa = escolherResgate(qs.map((q) => ({ ...q, energia: q.rms >= LIMIAR_FALA_BAIXA_RMS })), rms >= LIMIAR_FALA_BAIXA_RMS, guardaAgora);
          if (baixa.length > achados.length) achados = baixa;
        }
        if (!achados.length) anotarEcoDaCauda(qs, rms >= LIMIAR_FALA_RMS);
        if (achados.length) {
          eco.resgates += 1;
          eco.resgatado_ms += achados.length * QUADRO_MS;
          const inicio = Math.round(achados[1]?.t ?? achados[0].t);
          eco.resgate_inicio_min_ms = eco.resgate_inicio_min_ms == null ? inicio : Math.min(eco.resgate_inicio_min_ms, inicio);
          // 'medir': só a telemetria (até o eco real ser medido nas chamadas); 'ligado': vai ao motor.
          if (modoResgate === 'ligado') {
            resgatados = achados;
            ultimaFala = agora;
          }
        }
        cauda.length = 0;
        caudaSemResgate = false;
      }
    }
    if (silencioAposFalaMs > 0 && (comFila || naCauda)) {
      pcm = Buffer.alloc(pcm.length);
      quadrosSurdos += 1;
      if (rms >= LIMIAR_FALA_RMS) {
        quadrosSurdosComVoz += 1;
        perdidaMs += QUADRO_MS;
      }
    } else if (rms >= LIMIAR_FALA_RMS) {
      ultimaFala = agora;
      perdidaMs = 0;
    }
    if (comecoOuvido.length) resgatados = comecoOuvido;
    if (resgatados.length) perdidaMs = 0;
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
    if (fila.length) {
      const q = fila.shift();
      if (q.voz) vozNaFila -= 1;
      return q;
    }
    if (resto.length) {
      const q = Buffer.alloc(QUADRO_BYTES); // completa com silêncio
      resto.subarray(0, resto.length & ~1).copy(q, 0); // byte ímpar final (meia amostra) é descartado
      resto = Buffer.alloc(0);
      return { carga: codificar(q), voz: rmsLe(q) >= LIMIAR_VOZ_IA_RMS };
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
    if (esperaPossivel && esperarPessoa(relogio())) {
      enviouAnterior = false;
      return;
    }
    const quadro = proximoQuadro();
    if (!quadro) {
      enviouAnterior = false;
      return;
    }
    seq = (seq + 1) & 0xffff;
    const pacote = montarRtp({ pt: pt ?? 118, seq, ts, ssrc, carga: quadro.carga, marcador: !enviouAnterior });
    enviouAnterior = true;
    if (quadro.voz) ultimaVozIa = relogio();
    if (noInicioDaIa(relogio())) {
      if (quadro.voz) turnoIa.vozDesde ??= relogio();
      turnoIa.tocados.push(quadro);
    }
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
      for (; i + QUADRO_BYTES <= le.length; i += QUADRO_BYTES) {
        const q = le.subarray(i, i + QUADRO_BYTES);
        const voz = rmsLe(q) >= LIMIAR_VOZ_IA_RMS;
        if (voz) vozNaFila += 1;
        fila.push({ carga: codificar(q), voz });
      }
      resto = Buffer.from(le.subarray(i));
      if (fila.length > FILA_MAX_QUADROS) for (const q of fila.splice(0, fila.length - FILA_MAX_QUADROS)) if (q.voz) vozNaFila -= 1;
      if (esperaPossivel && segurando == null) esperarPessoa(relogio()); // antes do próximo pacote do microfone
    },

    /** Barge-in: descarta o que ainda não foi tocado. */
    limpar() {
      segurando = null;
      turnoIa = null;
      caudaSemResgate = true; // barge-in: o que ainda toca no facial foi cortado no meio, sem fim de frase
      fila.length = 0;
      vozNaFila = 0;
      resto = Buffer.alloc(0);
    },

    formato,
    taxaAoAudio,
    filaMs: () => fila.length * QUADRO_MS + resto.length / BYTES_POR_MS,
    ultimaFalaEm: () => ultimaFala,
    /** Ms de fala do visitante perdidos por cima da IA desde a última ouvida (0 se o terminal devolve eco). */
    falaPerdidaMs: () => (quadrosSurdosComVoz <= quadrosSurdos * 0.4 ? perdidaMs : 0),
    quadrosEnviados: () => enviados,
    /** Telemetria do meio-duplex (só números): caudas, cortes, ms zerados de fala, energia na cauda. */
    estatisticasEco: () => ({ ...eco, cauda_ms: silencioAposFalaMs, guarda_ms: modoResgate === 'desligado' ? null : guarda, resgate: modoResgate }),

    async fechar() {
      if (fechado) return;
      fechado = true;
      fila.length = 0;
      vozNaFila = 0;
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
