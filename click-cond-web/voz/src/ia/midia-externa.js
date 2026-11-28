// Ponta UDP do externalMedia do Asterisk (slin16, RTP, connection_type
// client): o Asterisk manda o áudio do canal para 127.0.0.1:<porta> e nós
// respondemos para o endereço de onde os pacotes vieram (RTP simétrico),
// com o mesmo payload type, em quadros de 20 ms cadenciados pelo relógio.
import nodeDgram from 'node:dgram';
import { randomInt } from 'node:crypto';
import { lerRtp, montarRtp, trocarBytes16, QUADRO_BYTES, QUADRO_MS } from './rtp.js';

const AMOSTRAS_POR_QUADRO = QUADRO_BYTES / 2; // 320 a 16 kHz
const BYTES_POR_MS = QUADRO_BYTES / QUADRO_MS; // 32
const MAX_RECUPERAR = 3; // quadros enviados de uma vez quando o temporizador atrasa
const FILA_MAX_QUADROS = 3000; // 60 s de áudio; acima disso descarta o mais antigo
const LIMIAR_FALA_RMS = 600; // ~ -35 dBFS: acima disso conta como fala (VAD simples)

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
} = {}) {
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
  let pt = 118; // trocado pelo pt recebido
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

  socket.on('message', (msg, rinfo) => {
    if (fechado) return;
    const p = lerRtp(msg);
    if (!p) return;
    remoto = { address: rinfo.address, port: rinfo.port };
    pt = p.pt;
    const pcm = trocarBytes16(p.carga);
    if (rmsLe(pcm) >= LIMIAR_FALA_RMS) ultimaFala = relogio();
    if (aoAudioFn) {
      try {
        aoAudioFn(pcm);
      } catch (e) {
        log.warn(`[ia-midia] aoAudio falhou: ${e.message}`);
      }
    }
  });

  function proximoQuadro() {
    if (fila.length) return fila.shift();
    if (resto.length) {
      const q = Buffer.alloc(QUADRO_BYTES); // completa com silêncio
      trocarBytes16(resto).copy(q, 0); // byte ímpar final (meia amostra) é descartado
      resto = Buffer.alloc(0);
      return q;
    }
    return null;
  }

  function enviarQuadro() {
    // O tempo do RTP anda sempre, com ou sem áudio (o silêncio não é enviado).
    ts += AMOSTRAS_POR_QUADRO;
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
    const pacote = montarRtp({ pt, seq, ts, ssrc, carga, marcador: !enviouAnterior });
    enviouAnterior = true;
    try {
      socket.send(pacote, remoto.port, remoto.address);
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
      const le = resto.length ? Buffer.concat([resto, pcm16le]) : pcm16le;
      let i = 0;
      for (; i + QUADRO_BYTES <= le.length; i += QUADRO_BYTES) fila.push(trocarBytes16(le.subarray(i, i + QUADRO_BYTES)));
      resto = Buffer.from(le.subarray(i));
      if (fila.length > FILA_MAX_QUADROS) fila.splice(0, fila.length - FILA_MAX_QUADROS);
    },

    /** Barge-in: descarta o que ainda não foi tocado. */
    limpar() {
      fila.length = 0;
      resto = Buffer.alloc(0);
    },

    filaMs: () => (fila.length * QUADRO_BYTES + resto.length) / BYTES_POR_MS,
    ultimaFalaEm: () => ultimaFala,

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
