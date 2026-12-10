import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ulawParaAmostra, amostraParaUlaw, criarConversorUlaw } from '../src/ia/g711.js';
import { abrirMidiaExterna } from '../src/ia/midia-externa.js';
import { montarRtp, lerRtp } from '../src/ia/rtp.js';

test('μ-law: silêncio é 0xFF e ida e volta fica perto do original (erro de quantização do G.711)', () => {
  assert.equal(amostraParaUlaw(0), 0xff);
  assert.equal(ulawParaAmostra(0xff), 0);
  for (const v of [1, -1, 100, -100, 1000, -1000, 8000, -8000, 30000, -30000]) {
    const volta = ulawParaAmostra(amostraParaUlaw(v));
    assert.ok(Math.abs(volta - v) <= Math.max(4, Math.abs(v) * 0.07), `${v} → ${volta}`);
    if (Math.abs(v) >= 100) assert.equal(Math.sign(volta), Math.sign(v));
  }
  assert.ok(ulawParaAmostra(amostraParaUlaw(40000)) <= 32767, 'satura sem estourar');
});

test('conversor: 160 B μ-law (20 ms a 8 kHz) viram 640 B PCM 16 kHz e voltam a 160 B', () => {
  const c = criarConversorUlaw();
  const ulaw = Buffer.alloc(160, amostraParaUlaw(1000));
  const pcm = c.paraPcm16k(ulaw);
  assert.equal(pcm.length, 640);
  assert.ok(Math.abs(pcm.readInt16LE(638) - 1000) < 80);
  const volta = c.paraUlaw(pcm);
  assert.equal(volta.length, 160);
  assert.ok(Math.abs(ulawParaAmostra(volta[100]) - 1000) < 80);
});

function dgramFalso() {
  const sockets = [];
  return {
    sockets,
    createSocket() {
      const ouvintes = {};
      const s = {
        enviados: [],
        on(ev, fn) { ouvintes[ev] = fn; return s; },
        bind(_p, _h, cb) { cb?.(); },
        address: () => ({ address: '127.0.0.1', port: 40001 }),
        send(buf, porta, host) { s.enviados.push({ buf: Buffer.from(buf), porta, host }); },
        close(cb) { cb?.(); },
        receber(buf, rinfo = { address: '127.0.0.1', port: 18002 }) { ouvintes.message(buf, rinfo); },
      };
      sockets.push(s);
      return s;
    },
  };
}

test('midia em ulaw: entrega PCM 16 kHz ao motor e manda PCMU (payload 0, 160 B, ts +160) ao Asterisk', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 1_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = () => { relogio.agora += 20; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw' });
  assert.equal(midia.formato, 'ulaw');
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  socket.receber(montarRtp({ pt: 0, seq: 1, ts: 160, ssrc: 9, carga: Buffer.alloc(160, 0xff) }));
  assert.equal(recebidos[0].length, 640, '20 ms a 16 kHz para o motor');

  midia.tocar(Buffer.alloc(1280)); // 40 ms de PCM 16 kHz
  passo();
  passo();
  assert.equal(socket.enviados.length, 2);
  const [a, b] = socket.enviados.map((e) => lerRtp(e.buf));
  assert.equal(a.pt, 0);
  assert.equal(a.carga.length, 160);
  assert.equal(b.ts - a.ts, 160);
  assert.equal(socket.enviados[0].porta, 18002);
  await midia.fechar();
});

test('meio-duplex: enquanto a IA fala e 700 ms depois, o motor recebe silêncio no lugar do microfone', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 2_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700 });
  const socket = dgram.sockets[0];
  const recebidos = [];
  midia.aoAudio((pcm) => recebidos.push(pcm));
  const voz = Buffer.alloc(160, amostraParaUlaw(8000));
  let seq = 1;
  const chega = () => socket.receber(montarRtp({ pt: 0, seq: seq++, ts: seq * 160, ssrc: 9, carga: voz }));

  chega();
  assert.ok(recebidos.at(-1).some((b) => b !== 0), 'antes da IA falar, passa o áudio do facial');
  midia.tocar(Buffer.alloc(640, 1));
  chega();
  assert.ok(recebidos.at(-1).every((b) => b === 0), 'com a IA na fila, só silêncio');
  passo(); // envia o quadro
  chega();
  assert.ok(recebidos.at(-1).every((b) => b === 0), 'logo depois de falar, ainda silêncio (eco)');
  passo(690);
  chega();
  assert.ok(recebidos.at(-1).every((b) => b === 0), 'aos 690 ms ainda silêncio');
  passo(20);
  chega();
  assert.ok(recebidos.at(-1).some((b) => b !== 0), 'passados 700 ms, o microfone volta');
  assert.equal(recebidos.at(-1).length, 640);
  await midia.fechar();
});

test('telemetria do meio-duplex: fala que atravessa o fim da cauda conta como corte; eco curto não (análise 10/12)', async () => {
  const dgram = dgramFalso();
  const relogio = () => relogio.agora;
  relogio.agora = 3_000_000;
  const pendentes = [];
  const agendar = (fn) => { pendentes.push(fn); };
  const passo = (ms = 20) => { relogio.agora += ms; for (const fn of pendentes.splice(0)) fn(); };
  const midia = await abrirMidiaExterna({ dgram, relogio, agendar, formato: 'ulaw', silencioAposFalaMs: 700 });
  const socket = dgram.sockets[0];
  midia.aoAudio(() => {});
  const voz = Buffer.alloc(160, amostraParaUlaw(8000));
  const quieto = Buffer.alloc(160, amostraParaUlaw(0));
  let seq = 1;
  const chega = (carga) => socket.receber(montarRtp({ pt: 0, seq: seq++, ts: seq * 160, ssrc: 9, carga }));

  chega(quieto); // o endereço do facial vem do 1º pacote
  // 1ª fala da IA; eco de 100 ms logo depois e silêncio até o microfone voltar: nenhum corte.
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { chega(t < 100 ? voz : quieto); passo(20); }
  chega(quieto);
  assert.deepEqual({ ...midia.estatisticasEco(), energia_cauda_ms: undefined }, { caudas: 1, cortes: 0, cortado_ms: 0, max_corte_ms: 0, energia_cauda_ms: undefined, cauda_ms: 700 });

  // 2ª fala da IA; o visitante começa a responder 300 ms depois do envio e segue falando.
  midia.tocar(Buffer.alloc(640, 1));
  passo();
  for (let t = 0; t < 700; t += 20) { chega(t < 300 ? quieto : voz); passo(20); }
  chega(voz); // o microfone volta no meio da fala
  const e = midia.estatisticasEco();
  assert.equal(e.caudas, 2);
  assert.equal(e.cortes, 1);
  assert.ok(e.cortado_ms >= 380 && e.cortado_ms <= 420, `cortado_ms ${e.cortado_ms}`);
  assert.equal(e.max_corte_ms, e.cortado_ms);
  await midia.fechar();
});
