// Teste real 14/12: o index.js repassava ao controle um objeto montado à mão, sem `assumir` — o "Falar com
// o visitante" dava 500 ("servico.assumir is not a function") e o morador seguia mudo. O repasse agora é
// gerado a partir da lista de métodos do controle, e esta lista é conferida contra o próprio controle.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { METODOS_DO_SERVICO, servicoAdiado } from '../src/controle.js';

const fonte = (arq) => readFileSync(new URL(`../src/${arq}`, import.meta.url), 'utf8');

test('a lista cobre todo método do serviço que o controle chama', () => {
  const usados = new Set([...fonte('controle.js').matchAll(/servico\.(\w+)\(/g)].map((m) => m[1]));
  assert.ok(usados.has('assumir'));
  assert.deepEqual([...usados].sort(), [...METODOS_DO_SERVICO].sort());
});

test('servicoAdiado repassa ao serviço quando ele existe (inclusive assumir)', async () => {
  const chamadas = [];
  const real = Object.fromEntries(METODOS_DO_SERVICO.map((m) => [m, (...a) => { chamadas.push([m, ...a]); return true; }]));
  const s = servicoAdiado(() => real);
  for (const m of METODOS_DO_SERVICO) assert.equal(typeof s[m], 'function', m);
  assert.equal(await s.assumir(77, 42), true);
  assert.deepEqual(chamadas, [['assumir', 77, 42]]);
});

test('servicoAdiado sem serviço (ARI ainda conectando): todo método devolve false, sem lançar', async () => {
  const s = servicoAdiado(() => null);
  for (const m of METODOS_DO_SERVICO) assert.equal(await s[m](1, 2), false, m);
});

test('o index.js usa o repasse gerado, não uma lista à mão', () => {
  const idx = fonte('index.js');
  assert.match(idx, /servico:\s*servicoAdiado\(/);
});

test('o serviço de verdade (criarServico) tem todos os métodos que o controle chama', async () => {
  const { montar } = await import('./apoio/harness-ia.js');
  const t = montar();
  for (const m of METODOS_DO_SERVICO) assert.equal(typeof t.servico[m], 'function', m);
});
