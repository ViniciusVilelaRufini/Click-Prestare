'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarBarreiraDeCadastro } = require('../src/core/barreira-cadastro');

function relogio() {
  let t = 0;
  return { agora: () => t, sleep: async (ms) => { t += ms; } };
}

test('cadastro espera o replay do log offline do aparelho terminar antes de gravar (N5)', async () => {
  const r = relogio();
  let ocupadoAte = 1000;
  const ordem = [];
  const b = criarBarreiraDeCadastro({ ocupado: () => r.agora() < ocupadoAte, ...r });
  const res = await b.antesDoComando({ id: 1 }, { type: 'update' });
  ordem.push('cadastro');
  assert.equal(res.estourou, false);
  assert.ok(res.esperouMs >= 1000);
  assert.deepEqual(ordem, ['cadastro']);
});

test('remoção, abertura e ping não esperam', async () => {
  const r = relogio();
  const b = criarBarreiraDeCadastro({ ocupado: () => true, ...r });
  for (const type of ['remove', 'open_door', 'ping', 'remove_users']) {
    assert.deepEqual(await b.antesDoComando({ id: 1 }, { type }), { esperouMs: 0, estourou: false });
  }
});

test('teto: não segura o cadastro para sempre, nem além de 1/3 do prazo do comando', async () => {
  const r = relogio();
  const b = criarBarreiraDeCadastro({ ocupado: () => true, tetoMs: 8000, ...r });
  const sem = await b.antesDoComando({ id: 1 }, { type: 'enroll' });
  assert.equal(sem.estourou, true);
  assert.ok(sem.esperouMs >= 8000 && sem.esperouMs < 8500);
  const r2 = relogio();
  const b2 = criarBarreiraDeCadastro({ ocupado: () => true, tetoMs: 8000, ...r2 });
  const com = await b2.antesDoComando({ id: 1 }, { type: 'enroll', ttl_ms: 9000 });
  assert.ok(com.esperouMs >= 3000 && com.esperouMs < 3500);
});

test('erro ao consultar o estado não trava o cadastro', async () => {
  const r = relogio();
  const b = criarBarreiraDeCadastro({ ocupado: () => { throw new Error('x'); }, ...r });
  assert.deepEqual(await b.antesDoComando({ id: 1 }, { type: 'enroll' }), { esperouMs: 0, estourou: false });
});
