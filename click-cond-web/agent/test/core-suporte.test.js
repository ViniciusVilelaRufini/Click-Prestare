'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarSuporte } = require('../src/core/suporte');

const mudo = { log() {}, error() {} };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function ate(cond, ms = 2000) {
  const fim = Date.now() + ms;
  while (!cond() && Date.now() < fim) await esperar(5);
  assert.ok(cond(), 'condição não atingida');
}

test('receber é síncrono: executor lento não atrasa o chamador', async () => {
  const posts = [];
  const s = criarSuporte({
    executores: { 'agente.registros': () => esperar(1000).then(() => ({ ok: true })) },
    postarResultado: async (id, r) => posts.push([id, r]),
    log: mudo,
  });
  const t0 = Date.now();
  s.receber([{ id: 'a', acao: 'agente.registros', args: {} }]);
  assert.ok(Date.now() - t0 < 50);
  assert.equal(posts.length, 0);
});

test('um por vez, em ordem; mesmo id executa uma vez', async () => {
  const ordem = [];
  let simult = 0;
  let max = 0;
  const posts = [];
  const s = criarSuporte({
    executores: {
      x: async (a) => {
        simult++;
        max = Math.max(max, simult);
        await esperar(20);
        ordem.push(a.n);
        simult--;
        return { ok: true, dados: a.n };
      },
    },
    postarResultado: async (id, r) => posts.push([id, r]),
    log: mudo,
  });
  s.receber([{ id: '1', acao: 'x', args: { n: 1 } }, { id: '2', acao: 'x', args: { n: 2 } }]);
  s.receber([{ id: '1', acao: 'x', args: { n: 1 } }, { id: '3', acao: 'x', args: { n: 3 } }]);
  await ate(() => posts.length === 3);
  await esperar(50);
  assert.deepEqual(ordem, [1, 2, 3]);
  assert.equal(max, 1);
  assert.deepEqual(posts.map((p) => p[0]), ['1', '2', '3']);
});

test('entradas tortas ignoradas; ação desconhecida devolve erro; executor que lança vira ok:false', async () => {
  const posts = [];
  const s = criarSuporte({
    executores: { boom: async () => { throw new Error('quebrou'); } },
    postarResultado: async (id, r) => posts.push([id, r]),
    log: mudo,
  });
  assert.doesNotThrow(() => s.receber(null));
  assert.doesNotThrow(() => s.receber('x'));
  s.receber([null, {}, { acao: 'x' }, 7, { id: 'u', acao: 'x' }, { id: 'b', acao: 'boom' }]);
  await ate(() => posts.length === 2);
  assert.deepEqual(posts[0], ['u', { ok: false, erro: 'ação desconhecida: x' }]);
  assert.deepEqual(posts[1], ['b', { ok: false, erro: 'quebrou' }]);
});

test('post que falha não para a fila', async () => {
  const posts = [];
  let n = 0;
  const s = criarSuporte({
    executores: { x: async () => ({ ok: true }) },
    postarResultado: async (id) => {
      posts.push(id);
      if (n++ === 0) throw new Error('rede');
    },
    log: mudo,
  });
  s.receber([{ id: 'a', acao: 'x' }, { id: 'b', acao: 'x' }]);
  await ate(() => posts.length === 2);
});

test('agente.reiniciar: posta ok ANTES de marcar; sai só ocioso, uma vez', async () => {
  const eventos = [];
  const s = criarSuporte({
    postarResultado: async (id, r) => {
      eventos.push(['post', r, s.reinicioPendente()]);
    },
    log: mudo,
  });
  assert.equal(s.sairSeReinicioPendente(true, () => assert.fail('sem pedido')), false);
  s.receber([{ id: 'r', acao: 'agente.reiniciar', args: {} }]);
  await ate(() => s.reinicioPendente());
  assert.deepEqual(eventos[0], ['post', { ok: true, dados: { reiniciando: true } }, false]);
  const saidas = [];
  assert.equal(s.sairSeReinicioPendente(false, (c) => saidas.push(c)), false);
  assert.deepEqual(saidas, []);
  assert.equal(s.sairSeReinicioPendente(true, (c) => saidas.push(c)), true);
  assert.equal(s.sairSeReinicioPendente(true, (c) => saidas.push(c)), false);
  assert.deepEqual(saidas, [0]);
});

test('agente.reiniciar: teto de 5 min sai mesmo ocupado (relógio injetado)', async () => {
  let t = 1000;
  const s = criarSuporte({ postarResultado: async () => {}, log: mudo, agora: () => t });
  s.receber([{ id: 'r', acao: 'agente.reiniciar' }]);
  await ate(() => s.reinicioPendente());
  const saidas = [];
  t += 5 * 60 * 1000 - 1;
  assert.equal(s.sairSeReinicioPendente(false, (c) => saidas.push(c)), false);
  t += 1;
  assert.equal(s.sairSeReinicioPendente(false, (c) => saidas.push(c)), true);
  assert.deepEqual(saidas, [0]);
});

test('agente.reiniciar: sem laço de reinício recusa e nunca marca o reinício', async () => {
  const posts = [];
  const s = criarSuporte({
    podeReiniciar: () => false,
    postarResultado: async (id, r) => posts.push(r),
    log: mudo,
  });
  s.receber([{ id: 'r', acao: 'agente.reiniciar', args: {} }]);
  await ate(() => posts.length === 1);
  assert.deepEqual(posts[0], { ok: false, erro: 'sem laço de reinício — reinstale o agente pelo portal' });
  assert.equal(s.reinicioPendente(), false);
  assert.equal(s.sairSeReinicioPendente(true, () => assert.fail('não pode sair')), false);
});
