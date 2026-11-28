import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerRtp, montarRtp, trocarBytes16, QUADRO_BYTES, QUADRO_MS } from '../src/ia/rtp.js';

test('quadro de 20 ms em slin16 tem 640 bytes', () => {
  assert.equal(QUADRO_BYTES, 640);
  assert.equal(QUADRO_MS, 20);
});

test('lerRtp pula 2 CSRC e a extensão do cabeçalho', () => {
  const carga = Buffer.from([1, 2, 3, 4]);
  const cab = Buffer.alloc(12);
  cab[0] = 0x80 | 0x10 | 2; // v2, X=1, CC=2
  cab[1] = 0x80 | 118; // M=1, pt 118
  cab.writeUInt16BE(4321, 2);
  cab.writeUInt32BE(987654, 4);
  cab.writeUInt32BE(0xdeadbeef, 8);
  const csrc = Buffer.alloc(8, 0xaa);
  const ext = Buffer.alloc(4 + 8); // perfil, tamanho em palavras de 32 bits (2) e 8 bytes
  ext.writeUInt16BE(0xbede, 0);
  ext.writeUInt16BE(2, 2);
  const p = lerRtp(Buffer.concat([cab, csrc, ext, carga]));
  assert.equal(p.pt, 118);
  assert.equal(p.seq, 4321);
  assert.equal(p.ts, 987654);
  assert.equal(p.ssrc, 0xdeadbeef);
  assert.deepEqual([...p.carga], [1, 2, 3, 4]);
});

test('montarRtp e lerRtp fazem ida e volta', () => {
  const carga = Buffer.alloc(QUADRO_BYTES, 7);
  const buf = montarRtp({ pt: 118, seq: 65535, ts: 0xfffffff0, ssrc: 12345, carga });
  assert.equal(buf.length, 12 + QUADRO_BYTES);
  const p = lerRtp(buf);
  assert.deepEqual({ pt: p.pt, seq: p.seq, ts: p.ts, ssrc: p.ssrc }, { pt: 118, seq: 65535, ts: 0xfffffff0, ssrc: 12345 });
  assert.ok(p.carga.equals(carga));
});

test('montarRtp aceita seq e ts acima do limite (dá a volta)', () => {
  const p = lerRtp(montarRtp({ pt: 11, seq: 65536 + 5, ts: 2 ** 32 + 9, ssrc: 1, carga: Buffer.alloc(2) }));
  assert.equal(p.seq, 5);
  assert.equal(p.ts, 9);
});

test('trocarBytes16 troca cada par e não altera o original', () => {
  const original = Buffer.from([0x01, 0x02, 0x03, 0x04]);
  const trocado = trocarBytes16(original);
  assert.deepEqual([...trocado], [0x02, 0x01, 0x04, 0x03]);
  assert.deepEqual([...original], [0x01, 0x02, 0x03, 0x04]);
  assert.notEqual(trocado, original);
});

test('pacote curto ou versão diferente de 2 dá null', () => {
  assert.equal(lerRtp(Buffer.alloc(5)), null);
  const v1 = montarRtp({ pt: 0, seq: 1, ts: 1, ssrc: 1, carga: Buffer.alloc(4) });
  v1[0] = (v1[0] & 0x3f) | 0x40;
  assert.equal(lerRtp(v1), null);
  // CSRC declarados além do tamanho do pacote
  const curto = montarRtp({ pt: 0, seq: 1, ts: 1, ssrc: 1, carga: Buffer.alloc(0) });
  curto[0] |= 0x0f;
  assert.equal(lerRtp(curto), null);
  assert.equal(lerRtp(null), null);
});
