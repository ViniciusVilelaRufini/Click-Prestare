// Pedido do dono (10/12): sobrenomes estrangeiros (árabes, italianos, americanos). A voz usa a MESMA
// chave de pronúncia da API (src/ia/gerado/, cópia da transpilação de
// apps/api/src/app/interfone/pronuncia-estrangeira.ts): aqui mede a cobertura sobre TODAS as grafias
// ouvidas da curadoria (src/ia/dados/sobrenomes-estrangeiros.json) e as travas da sugestão.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chaveFalada, chavesDaOrigem, pronunciaBate, sugerirGrafia } from '../src/ia/gerado/pronuncia-estrangeira.js';

const rep = createRequire(import.meta.url)('../src/ia/dados/sobrenomes-estrangeiros.json');
const dic = createRequire(import.meta.url)('../src/ia/dados/nomes-brasil.json');
const DIC = { prenomes: new Set(dic.prenomes), sobrenomes: new Set(dic.sobrenomes) };

/** Cobertura medida em 10/12 (chave da origem / pronunciaBate com as travas): 822 e 910 de 982 pares. */
const MINIMO = { chave: 0.8, bate: 0.88 };

test('cobertura: a chave da origem casa 80%+ das grafias ouvidas da curadoria (cada origem 75%+)', () => {
  let total = 0;
  let pelaChave = 0;
  let batem = 0;
  for (const [origem, ouvidas] of Object.entries(rep.ouvidas)) {
    let n = 0;
    let ok = 0;
    for (const [canonica, variantes] of Object.entries(ouvidas)) {
      for (const v of variantes) {
        n++;
        if (chavesDaOrigem(origem, canonica).has(chaveFalada(v))) ok++;
        if (pronunciaBate(v, canonica, DIC)) batem++;
      }
    }
    assert.ok(ok / n >= 0.75, `${origem}: ${ok}/${n}`);
    total += n;
    pelaChave += ok;
  }
  assert.ok(total >= 900, `pares: ${total}`);
  assert.ok(pelaChave / total >= MINIMO.chave, `chave: ${pelaChave}/${total}`);
  assert.ok(batem / total >= MINIMO.bate, `pronunciaBate: ${batem}/${total}`);
});

test('a sugestão, quando existe, é da família certa (nunca outro sobrenome da lista)', () => {
  const familia = (c, s, ouvidas) => s.canonica === c || (ouvidas[s.canonica] ?? []).includes(c) || (ouvidas[c] ?? []).includes(s.canonica) || chaveFalada(s.canonica) === chaveFalada(c);
  let certas = 0;
  const erradas = [];
  for (const [origem, ouvidas] of Object.entries(rep.ouvidas)) {
    for (const [canonica, variantes] of Object.entries(ouvidas)) {
      for (const v of variantes) {
        const s = sugerirGrafia(v);
        if (!s) continue;
        if (s.origem === origem && familia(canonica, s, ouvidas)) certas++;
        else erradas.push(`${v}→${s.canonica} (esperado ${canonica})`);
      }
    }
  }
  assert.ok(certas >= 700, `certas: ${certas}`);
  assert.ok(erradas.length <= 5, erradas.join(', '));
});

test('sem sugestão: canônico, palavra curta, nome não estrangeiro ou duas famílias', () => {
  for (const p of ['haddad', 'smith', 'bianchi', 'rio', 'bo', 'kowalczyk', 'wojciechowski', 'oluwaseun', 'adebayo', 'lezbo', 'rosse', 'longui', 'grin']) {
    assert.equal(sugerirGrafia(p), null, p);
  }
});
