import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrirMidiaExterna } from '../src/ia/midia-externa.js';
import { montarRtp, lerRtp, QUADRO_BYTES } from '../src/ia/rtp.js';

function dgramFalso() {
  const sockets = [];
  return {
    sockets,
    createSocket(tipo) {
      const ouvintes = {};
      const s = {
        tipo,
        enviados: [],
        fechado: false,
        ligadoEm: null,
        on(ev, fn) { ouvintes[ev] = fn; return s; },
        bind(porta, host, cb) { s.ligadoEm = [porta, host]; cb?.(); },
        address: () => ({ address: '127.0.0.1', port: 40000 }),
        send(buf, porta, host) { s.enviados.push({ buf: Buffer.from(buf), porta, host }); },
        close(cb) { s.fechado = true; cb?.(); },
        receber(buf, rinfo = { address: '127.0.0.1', port: 18000 }) { ouvintes.message(buf, rinfo); },
      };
      sockets.push(s);
      return s;
    },
  };
}

function relogioEAgenda(inicio = 1_000_000) {
  const relogio = () => relogio.agora;
  relogio.agora = inicio;
  const pendentes = [];
  const agendar = (fn, ms) => { pendentes.push({ fn, ms }); return pendentes.length; };
  // Avança o relógio em 20 ms e roda o que estava agendado.
  const passo = (ms = 20) => {
    relogio.agora += ms;
    const agora = pendentes.splice(0);
    for (const p of agora) p.fn();
  };
  return { relogio, agendar, pendentes, passo };
}

const pacoteDoAsterisk = (pcmBE, seq = 1) => montarRtp({ pt: 118, seq, ts: seq * 320, ssrc: 999, carga: pcmBE });

// Estes casos exercitam o caminho slin16 (L16 big-endian, payload dinâmico); o padrão é ulaw.
async function montar({ formato = 'slin16' } = {}) {
  const dgram = dgramFalso();
  const t = relogioEAgenda();
  const midia = await abrirMidiaExterna({ dgram, relogio: t.relogio, agendar: t.agendar, formato });
  return { dgram, socket: dgram.sockets[0], midia, ...t };
}

test('sem formato, a mídia fala PCMU (ulaw, payload 0), como em produção', async () => {
  const dgram = dgramFalso();
  const t = relogioEAgenda();
  const midia = await abrirMidiaExterna({ dgram, relogio: t.relogio, agendar: t.agendar });
  assert.equal(midia.formato, 'ulaw');
  const socket = dgram.sockets[0];
  socket.receber(montarRtp({ pt: 0, seq: 1, ts: 160, ssrc: 9, carga: Buffer.alloc(160, 0xff) }));
  midia.tocar(Buffer.alloc(QUADRO_BYTES));
  t.passo();
  const p = lerRtp(socket.enviados[0].buf);
  assert.equal(p.pt, 0);
  assert.equal(p.carga.length, 160);
  await midia.fechar();
});

test('abre o socket UDP em 127.0.0.1 numa porta livre', async () => {
  const { socket, midia } = await montar();
  assert.equal(socket.tipo, 'udp4');
  assert.deepEqual(socket.ligadoEm, [0, '127.0.0.1']);
  assert.equal(midia.porta, 40000);
});

test('tocar 1 600 B vira 3 quadros (o último completado com silêncio), um a cada 20 ms, para o remetente', async () => {
  const { socket, midia, passo } = await montar();
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)), { address: '127.0.0.1', port: 18000 });
  const pcm = Buffer.alloc(1600);
  for (let i = 0; i < 800; i += 1) pcm.writeInt16LE(i + 1, i * 2);
  midia.tocar(pcm);
  assert.equal(midia.filaMs(), 50);

  passo();
  assert.equal(socket.enviados.length, 1);
  passo();
  assert.equal(socket.enviados.length, 2);
  passo();
  assert.equal(socket.enviados.length, 3);
  passo();
  passo();
  assert.equal(socket.enviados.length, 3, 'sem áudio na fila não envia nada');

  const pacotes = socket.enviados.map((e) => {
    assert.equal(e.porta, 18000);
    assert.equal(e.host, '127.0.0.1');
    return lerRtp(e.buf);
  });
  for (const p of pacotes) {
    assert.equal(p.pt, 118, 'mesmo pt recebido');
    assert.equal(p.carga.length, QUADRO_BYTES);
  }
  assert.equal(pacotes[1].seq, (pacotes[0].seq + 1) & 0xffff);
  assert.equal(pacotes[2].seq, (pacotes[1].seq + 1) & 0xffff);
  assert.equal(pacotes[1].ts - pacotes[0].ts, 320);
  assert.equal(pacotes[2].ts - pacotes[1].ts, 320);
  // Big-endian na rede: primeira amostra 1 = 00 01.
  assert.deepEqual([...pacotes[0].carga.subarray(0, 2)], [0x00, 0x01]);
  // Último quadro: 160 amostras de áudio e o resto em silêncio.
  assert.equal(pacotes[2].carga.readInt16BE(0), 641);
  assert.equal(pacotes[2].carga.readInt16BE(318), 800);
  assert.ok(pacotes[2].carga.subarray(320).every((b) => b === 0));
  assert.equal(midia.filaMs(), 0);
});

test('antes de saber o remetente não envia; envia depois do primeiro pacote', async () => {
  const { socket, midia, passo } = await montar();
  midia.tocar(Buffer.alloc(QUADRO_BYTES));
  passo();
  assert.equal(socket.enviados.length, 0);
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)), { address: '127.0.0.1', port: 18002 });
  passo();
  assert.equal(socket.enviados.length, 1);
  assert.equal(socket.enviados[0].porta, 18002);
});

test('atraso do temporizador é recuperado pelo relógio (sem deriva)', async () => {
  const { socket, midia, passo } = await montar();
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)));
  midia.tocar(Buffer.alloc(QUADRO_BYTES * 5));
  passo(40); // o temporizador disparou 20 ms atrasado
  assert.equal(socket.enviados.length, 2);
  passo(20);
  assert.equal(socket.enviados.length, 3);
});

test('limpar esvazia a fila (barge-in)', async () => {
  const { socket, midia, passo } = await montar();
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)));
  midia.tocar(Buffer.alloc(QUADRO_BYTES * 10 + 100));
  passo();
  assert.equal(socket.enviados.length, 1);
  midia.limpar();
  assert.equal(midia.filaMs(), 0);
  passo();
  passo();
  assert.equal(socket.enviados.length, 1);
});

test('áudio recebido chega em little-endian; pacote que não é RTP é ignorado', async () => {
  const { socket, midia } = await montar();
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  const be = Buffer.alloc(4);
  be.writeInt16BE(1000, 0);
  be.writeInt16BE(-2, 2);
  socket.receber(pacoteDoAsterisk(be));
  socket.receber(Buffer.from('lixo'));
  assert.equal(recebidos.length, 1);
  assert.equal(recebidos[0].readInt16LE(0), 1000);
  assert.equal(recebidos[0].readInt16LE(2), -2);
});

test('VAD por energia guarda o instante da última fala', async () => {
  const { socket, midia, relogio } = await montar();
  assert.equal(midia.ultimaFalaEm(), null);
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES))); // silêncio
  assert.equal(midia.ultimaFalaEm(), null);
  const voz = Buffer.alloc(QUADRO_BYTES);
  for (let i = 0; i < QUADRO_BYTES; i += 2) voz.writeInt16BE(i % 4 ? 8000 : -8000, i);
  relogio.agora += 500;
  socket.receber(pacoteDoAsterisk(voz, 2));
  assert.equal(midia.ultimaFalaEm(), relogio.agora);
});

test('fechar fecha o socket e para o envio', async () => {
  const { socket, midia, passo, pendentes } = await montar();
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)));
  midia.tocar(Buffer.alloc(QUADRO_BYTES * 4));
  passo();
  await midia.fechar();
  assert.equal(socket.fechado, true);
  passo();
  passo();
  assert.equal(socket.enviados.length, 1);
  assert.equal(pendentes.length, 0, 'não reagenda depois de fechado');
  await midia.fechar(); // idempotente
});

test('pedaço de tamanho ímpar não desalinha as amostras (junta antes de trocar os bytes)', async () => {
  const { socket, midia, passo } = await montar();
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)));
  // Amostras LE 0x0001, 0x0002 e 0x0003 partidas em 3 B + 3 B.
  midia.tocar(Buffer.from([0x01, 0x00, 0x02]));
  midia.tocar(Buffer.from([0x00, 0x03, 0x00]));
  passo();
  const p = lerRtp(socket.enviados[0].buf);
  assert.deepEqual([...p.carga.subarray(0, 6)], [0x00, 0x01, 0x00, 0x02, 0x00, 0x03]);
  assert.ok(p.carga.subarray(6).every((b) => b === 0));
});

test('quadro completo formado por pedaços ímpares sai alinhado', async () => {
  const { socket, midia, passo } = await montar();
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)));
  const pcm = Buffer.alloc(QUADRO_BYTES);
  for (let i = 0; i < QUADRO_BYTES / 2; i += 1) pcm.writeInt16LE(i + 1, i * 2);
  midia.tocar(pcm.subarray(0, 333));
  midia.tocar(pcm.subarray(333));
  assert.equal(midia.filaMs(), 20);
  passo();
  const p = lerRtp(socket.enviados[0].buf);
  for (let i = 0; i < QUADRO_BYTES / 2; i += 1) assert.equal(p.carga.readInt16BE(i * 2), i + 1);
});

test('ulaw: pacote de outro payload (CN 13, DTMF 101) é descartado e a voz da IA segue em pt 0', async () => {
  const dgram = dgramFalso();
  const t = relogioEAgenda();
  const midia = await abrirMidiaExterna({ dgram, relogio: t.relogio, agendar: t.agendar, formato: 'ulaw' });
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  socket.receber(montarRtp({ pt: 0, seq: 1, ts: 160, ssrc: 9, carga: Buffer.alloc(160, 0xff) }));
  socket.receber(montarRtp({ pt: 13, seq: 2, ts: 320, ssrc: 9, carga: Buffer.from([40]) }));
  socket.receber(montarRtp({ pt: 101, seq: 3, ts: 480, ssrc: 9, carga: Buffer.from([1, 0x80, 0, 160]) }));
  assert.equal(recebidos.length, 1, 'só o PCMU chega ao motor');
  midia.tocar(Buffer.alloc(QUADRO_BYTES * 2));
  t.passo();
  t.passo();
  assert.deepEqual(socket.enviados.map((e) => lerRtp(e.buf).pt), [0, 0]);
  await midia.fechar();
});

test('slin16: o payload é o do primeiro pacote; outro payload depois é descartado', async () => {
  const { socket, midia, passo } = await montar();
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  socket.receber(pacoteDoAsterisk(Buffer.alloc(QUADRO_BYTES)));
  socket.receber(montarRtp({ pt: 13, seq: 2, ts: 640, ssrc: 999, carga: Buffer.from([40]) }));
  assert.equal(recebidos.length, 1);
  midia.tocar(Buffer.alloc(QUADRO_BYTES));
  passo();
  assert.equal(lerRtp(socket.enviados[0].buf).pt, 118);
});

test('quadrosEnviados conta só o que saiu de fato para o Asterisk', async () => {
  const { socket, midia, passo } = await montar({ formato: 'ulaw' });
  midia.tocar(Buffer.alloc(QUADRO_BYTES * 2));
  passo();
  assert.equal(midia.quadrosEnviados(), 0, 'sem remetente conhecido nada sai');
  socket.receber(montarRtp({ pt: 0, seq: 1, ts: 160, ssrc: 9, carga: Buffer.alloc(160, 0xff) }));
  passo();
  passo();
  passo();
  assert.equal(midia.quadrosEnviados(), 2, 'os dois quadros da fila saíram; silêncio não é enviado');
});
