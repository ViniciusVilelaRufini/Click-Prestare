// A lógica da API que a API falsa do visitante sintético usa (deploy/sintetico/logica-api/) é a
// transpilação dos .ts ATUAIS da API: gera de novo em memória e compara com o que está no git.
// Precisa do typescript do node_modules da raiz (click-cond-web); sem ele (CI e EC2 do voz), pula.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPIAS_VOZ, carregarTypescript, gerarLogica, lerCopiasVoz, lerGerados } from '../deploy/sintetico/preparar.mjs';

const ts = carregarTypescript();
const pular = ts ? false : 'sem o typescript do node_modules da raiz (click-cond-web): não dá para comparar com a API';

test('logica-api está igual à transpilação dos .ts da API (senão: npm run sintetico:preparar)', { skip: pular }, async () => {
  const novo = await gerarLogica(ts);
  const disco = await lerGerados();
  assert.deepEqual(Object.keys(disco).sort(), Object.keys(novo).sort(), 'arquivos gerados');
  for (const [nome, conteudo] of Object.entries(novo)) {
    assert.equal(disco[nome], conteudo, `${nome} ficou para trás da API: rode npm run sintetico:preparar`);
  }
});

test('logica-api só importa arquivos gerados ao lado (nada de Nest/Prisma)', async () => {
  const disco = await lerGerados();
  for (const [nome, conteudo] of Object.entries(disco)) {
    for (const [, spec] of conteudo.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      assert.match(spec, /^\.\/[\w.-]+\.js$/, `${nome}: ${spec}`);
      assert.ok(disco[spec.slice(2)], `${nome}: ${spec} não foi gerado`);
    }
  }
});

test('src/ia/gerado/ (a chave de pronúncia estrangeira que a voz usa) está igual à transpilação da API (senão: npm run sintetico:preparar)', { skip: pular }, async () => {
  const novo = await gerarLogica(ts);
  const copias = await lerCopiasVoz();
  for (const nome of COPIAS_VOZ) assert.equal(copias[nome], novo[nome], `src/ia/gerado/${nome} ficou para trás da API`);
});

test('src/ia/gerado/ só importa as outras cópias ao lado', async () => {
  const copias = await lerCopiasVoz();
  for (const [nome, conteudo] of Object.entries(copias)) {
    assert.ok(conteudo, `src/ia/gerado/${nome} não existe`);
    for (const [, spec] of conteudo.matchAll(/from\s+['"]([^'"]+)['"]/g)) assert.ok(COPIAS_VOZ.includes(spec.slice(2)), `${nome}: ${spec}`);
  }
});
