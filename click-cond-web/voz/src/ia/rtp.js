// RTP mínimo para o externalMedia do Asterisk (RFC 3550): cabeçalho de 12
// bytes, CSRC e extensão respeitados na leitura; na escrita, sem CSRC nem
// extensão. slin16 = L16 a 16 kHz, big-endian na rede (o Nova Sonic usa PCM
// little-endian): 20 ms = 320 amostras = 640 bytes.

export const QUADRO_MS = 20;
export const QUADRO_BYTES = 640;

/** Lê um pacote RTP v2; `null` se for curto, de outra versão ou malformado. */
export function lerRtp(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const b0 = buf[0];
  if (b0 >> 6 !== 2) return null;
  const temPreenchimento = (b0 & 0x20) !== 0;
  const temExtensao = (b0 & 0x10) !== 0;
  const cc = b0 & 0x0f;
  let inicio = 12 + cc * 4;
  if (buf.length < inicio) return null;
  if (temExtensao) {
    if (buf.length < inicio + 4) return null;
    inicio += 4 + buf.readUInt16BE(inicio + 2) * 4;
    if (buf.length < inicio) return null;
  }
  let fim = buf.length;
  if (temPreenchimento) {
    fim -= buf[buf.length - 1];
    if (fim < inicio) return null;
  }
  return {
    pt: buf[1] & 0x7f,
    marcador: (buf[1] & 0x80) !== 0,
    seq: buf.readUInt16BE(2),
    ts: buf.readUInt32BE(4),
    ssrc: buf.readUInt32BE(8),
    carga: buf.subarray(inicio, fim),
  };
}

/** Monta um pacote RTP v2 (seq e ts dão a volta em 16 e 32 bits). */
export function montarRtp({ pt, seq, ts, ssrc, carga, marcador = false }) {
  const buf = Buffer.alloc(12 + carga.length);
  buf[0] = 0x80;
  buf[1] = (marcador ? 0x80 : 0) | (pt & 0x7f);
  buf.writeUInt16BE(((seq % 0x10000) + 0x10000) % 0x10000, 2);
  buf.writeUInt32BE(((ts % 2 ** 32) + 2 ** 32) % 2 ** 32, 4);
  buf.writeUInt32BE(ssrc >>> 0, 8);
  carga.copy(buf, 12);
  return buf;
}

/** Troca os bytes de cada amostra de 16 bits (L16 big-endian ↔ PCM little-endian). Devolve cópia. */
export function trocarBytes16(buf) {
  const copia = Buffer.from(buf.subarray(0, buf.length - (buf.length % 2)));
  return copia.swap16();
}
