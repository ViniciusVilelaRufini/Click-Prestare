import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { criarControle } from '../src/controle.js';

const TOKEN = 'token-interno-de-teste';
const chamadas = [];
let ari = true;
const servico = {
  forcarPortaria: (id) => { chamadas.push(['portaria', id]); return id === 7; },
  dtmf: async (id, d) => { chamadas.push(['dtmf', id, d]); return id === 7; },
  encerrar: (id) => { chamadas.push(['encerrar', id]); return id === 7; },
  forcarIa: (id) => { chamadas.push(['ia', id]); return id === 7; },
  avisoIa: (id, texto) => { chamadas.push(['ia-aviso', id, texto]); return id === 7; },
  pararEscuta: (id) => { chamadas.push(['escuta-parar', id]); return id === 9; },
  assumir: (id, uid) => { chamadas.push(['assumir', id, uid]); return id === 7 && uid === 42; },
};

let servidor;
let base;
before(async () => {
  servidor = http.createServer(criarControle({ vozToken: TOKEN, servico, saudeAri: () => ari, log: { warn() {}, error() {} } }));
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => servidor.close());

async function pedir(metodo, caminho, { token = TOKEN, corpo } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token !== null) headers['x-voz-token'] = token;
  const r = await fetch(base + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  return { status: r.status, corpo: await r.json() };
}

test('saúde responde sem token', async () => {
  assert.deepEqual(await pedir('GET', '/controle/saude', { token: null }), { status: 200, corpo: { ok: true, ari: true } });
  ari = false;
  assert.deepEqual((await pedir('GET', '/controle/saude', { token: null })).corpo, { ok: true, ari: false });
  ari = true;
});

test('sem token ou token errado → 401 sem chamar o serviço', async () => {
  chamadas.length = 0;
  assert.equal((await pedir('POST', '/controle/chamadas/7/portaria', { token: null })).status, 401);
  assert.equal((await pedir('POST', '/controle/chamadas/7/portaria', { token: 'errado' })).status, 401);
  assert.equal((await pedir('POST', '/controle/chamadas/7/encerrar', { token: TOKEN + 'x' })).status, 401);
  assert.equal(chamadas.length, 0);
});

test('portaria e encerrar: ok 200, chamada desconhecida 404', async () => {
  chamadas.length = 0;
  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/portaria'), { status: 200, corpo: { ok: true } });
  assert.deepEqual(await pedir('POST', '/controle/chamadas/8/portaria'), { status: 404, corpo: { ok: false } });
  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/encerrar'), { status: 200, corpo: { ok: true } });
  assert.deepEqual(chamadas, [['portaria', 7], ['portaria', 8], ['encerrar', 7]]);
});

test('dtmf valida os dígitos', async () => {
  chamadas.length = 0;
  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/dtmf', { corpo: { digitos: '#1' } }), { status: 200, corpo: { ok: true } });
  assert.equal((await pedir('POST', '/controle/chamadas/7/dtmf', { corpo: { digitos: '1a' } })).status, 400);
  assert.equal((await pedir('POST', '/controle/chamadas/7/dtmf', { corpo: { digitos: '12345678901' } })).status, 400);
  assert.equal((await pedir('POST', '/controle/chamadas/7/dtmf', { corpo: {} })).status, 400);
  assert.equal((await pedir('POST', '/controle/chamadas/8/dtmf', { corpo: { digitos: '1' } })).status, 404);
  assert.deepEqual(chamadas, [['dtmf', 7, '#1'], ['dtmf', 8, '1']]);
});

test('JSON inválido → 400; rota desconhecida → 404', async () => {
  const r = await fetch(`${base}/controle/chamadas/7/dtmf`, { method: 'POST', headers: { 'x-voz-token': TOKEN }, body: '{x' });
  assert.equal(r.status, 400);
  assert.equal((await pedir('POST', '/controle/chamadas/abc/portaria')).status, 404);
  assert.equal((await pedir('POST', '/controle/chamadas/7/abrir')).status, 404);
  assert.equal((await pedir('GET', '/controle/chamadas/7/portaria')).status, 404);
  assert.equal((await pedir('GET', '/qualquer', { token: null })).status, 404);
});

test('POST /ia e /ia-aviso exigem token; texto vazio ou > 300 → 400', async () => {
  chamadas.length = 0;
  assert.equal((await pedir('POST', '/controle/chamadas/7/ia', { token: null })).status, 401);
  assert.equal((await pedir('POST', '/controle/chamadas/7/ia-aviso', { token: 'errado', corpo: { texto: 'oi' } })).status, 401);
  assert.equal(chamadas.length, 0);

  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/ia'), { status: 200, corpo: { ok: true } });
  assert.deepEqual(await pedir('POST', '/controle/chamadas/8/ia'), { status: 404, corpo: { ok: false } });
  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/ia-aviso', { corpo: { texto: 'O morador não autorizou.' } }), { status: 200, corpo: { ok: true } });
  assert.equal((await pedir('POST', '/controle/chamadas/8/ia-aviso', { corpo: { texto: 'x' } })).status, 404);
  assert.equal((await pedir('POST', '/controle/chamadas/7/ia-aviso', { corpo: { texto: 'x'.repeat(300) } })).status, 200);

  for (const corpo of [{}, { texto: '' }, { texto: '   ' }, { texto: 'x'.repeat(301) }, { texto: 12 }]) {
    assert.equal((await pedir('POST', '/controle/chamadas/7/ia-aviso', { corpo })).status, 400, JSON.stringify(corpo).slice(0, 40));
  }
  assert.deepEqual(chamadas.map((c) => c.slice(0, 2)), [['ia', 7], ['ia', 8], ['ia-aviso', 7], ['ia-aviso', 8], ['ia-aviso', 7]]);
  assert.equal(chamadas[2][2], 'O morador não autorizou.');
});

test('POST /escuta-parar: com token chama pararEscuta(id); sem token 401; id sem escuta 404', async () => {
  chamadas.length = 0;
  assert.equal((await pedir('POST', '/controle/chamadas/9/escuta-parar', { token: null })).status, 401);
  assert.equal(chamadas.length, 0);
  assert.deepEqual(await pedir('POST', '/controle/chamadas/9/escuta-parar'), { status: 200, corpo: { ok: true } });
  assert.deepEqual(await pedir('POST', '/controle/chamadas/8/escuta-parar'), { status: 404, corpo: { ok: false } });
  assert.deepEqual(chamadas, [['escuta-parar', 9], ['escuta-parar', 8]]);
});

// Observador da portaria virtual (14/12): o morador toma a conversa da IA.
test('POST /assumir: exige token e uid inteiro; assumiu 200, não assumiu 409', async () => {
  chamadas.length = 0;
  assert.equal((await pedir('POST', '/controle/chamadas/7/assumir', { token: null, corpo: { uid: 42 } })).status, 401);
  for (const corpo of [{}, { uid: '42' }, { uid: 0 }, { uid: 1.5 }]) {
    assert.equal((await pedir('POST', '/controle/chamadas/7/assumir', { corpo })).status, 400, JSON.stringify(corpo));
  }
  assert.equal(chamadas.length, 0);
  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/assumir', { corpo: { uid: 42 } }), { status: 200, corpo: { ok: true } });
  assert.deepEqual(await pedir('POST', '/controle/chamadas/7/assumir', { corpo: { uid: 43 } }), { status: 409, corpo: { ok: false } });
  assert.deepEqual(chamadas, [['assumir', 7, 42], ['assumir', 7, 43]]);
});
