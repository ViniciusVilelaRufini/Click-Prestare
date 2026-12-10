// O dicionário da API (apps/api/src/app/interfone/dados/nomes-brasil.dados.ts, usado pela busca
// tolerante do nome falado, análise de 10/12) é gerado de src/ia/dados/nomes-brasil.json por
// deploy/gerar-nomes-brasil-api.mjs: gera de novo em memória e compara. Sem o código da API ao lado
// (checkout só do voz), pula.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DESTINO_API, DESTINO_API_ESTRANGEIROS, ORIGEM, ORIGEM_ESTRANGEIROS, gerarDadosApi, gerarEstrangeirosApi } from '../deploy/gerar-nomes-brasil-api.mjs';

const pular = existsSync(DESTINO_API) ? false : 'sem apps/api ao lado do voz: não dá para comparar';

test('nomes-brasil.dados.ts da API está igual ao gerado do JSON (senão: node deploy/gerar-nomes-brasil-api.mjs)', { skip: pular }, () => {
  const novo = gerarDadosApi(JSON.parse(readFileSync(ORIGEM, 'utf8')));
  const disco = readFileSync(DESTINO_API, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(disco, novo);
});

test('gerarDadosApi recusa palavra que não é só a-z (não quebra a string do .ts)', () => {
  assert.throws(() => gerarDadosApi({ prenomes: ["d'ávila"], sobrenomes: ['silva'] }), /palavra inválida/);
  assert.throws(() => gerarDadosApi({ prenomes: [], sobrenomes: ['silva'] }), /vazio/);
  const ts = gerarDadosApi({ prenomes: ['ana', 'ana', 'bia'], sobrenomes: ['silva'] });
  assert.match(ts, /new Set\(\[\n'ana',\n'bia',\n\]\)/);
});

test('sobrenomes-estrangeiros.dados.ts da API está igual ao gerado do JSON (senão: node deploy/gerar-nomes-brasil-api.mjs)', { skip: pular }, () => {
  const novo = gerarEstrangeirosApi(JSON.parse(readFileSync(ORIGEM_ESTRANGEIROS, 'utf8')));
  const disco = readFileSync(DESTINO_API_ESTRANGEIROS, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(disco, novo);
});

test('repertório estrangeiro: fontes com licença, três origens, sem repetição, ouvidas de canônicos da lista', () => {
  const rep = JSON.parse(readFileSync(ORIGEM_ESTRANGEIROS, 'utf8'));
  for (const o of ['arabe', 'italiano', 'anglo']) {
    assert.ok(rep.sobrenomes[o].length >= 400, o);
    assert.ok(rep.fontes.some((f) => f.origem === o && f.url && f.licenca), `${o}: fonte com licença`);
    assert.ok(rep.regras_pronuncia[o], `${o}: regras de pronúncia`);
  }
  assert.doesNotThrow(() => gerarEstrangeirosApi(rep));
  const base = { sobrenomes: { arabe: ['haddad'], italiano: ['rossi'], anglo: ['smith'] }, ouvidas: {} };
  assert.throws(() => gerarEstrangeirosApi({ ...base, sobrenomes: { ...base.sobrenomes, arabe: ["d'ávila"] } }), /palavra inválida/);
  assert.throws(() => gerarEstrangeirosApi({ ...base, sobrenomes: { ...base.sobrenomes, anglo: ['smith', 'smith'] } }), /repete/);
  assert.throws(() => gerarEstrangeirosApi({ ...base, sobrenomes: { ...base.sobrenomes, italiano: [] } }), /vazio/);
  assert.throws(() => gerarEstrangeirosApi({ ...base, ouvidas: { arabe: { maluf: ['malufe'] } } }), /fora de "arabe"/);
});
