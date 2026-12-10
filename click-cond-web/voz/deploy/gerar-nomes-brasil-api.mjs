#!/usr/bin/env node
// Gera apps/api/src/app/interfone/dados/nomes-brasil.dados.ts a partir de src/ia/dados/nomes-brasil.json
// (o dicionário IBGE + TSE + curadoria que deploy/gerar-nomes-brasil.mjs monta). A API não importa
// JSON: o mesmo conteúdo vai como dois Sets num .ts, que a busca tolerante do nome falado
// (interfone/nome-tolerante.ts, análise de 10/12) usa para a trava do dicionário — fragmento que é
// ele mesmo um nome real ("ariana" de Mariana, "iago" de Tiago) não conta como início cortado.
//
//   node deploy/gerar-nomes-brasil-api.mjs        (só deriva do JSON que está no git)
//
// deploy/gerar-nomes-brasil.mjs chama este gerador depois de escrever o JSON, então regerar o
// dicionário a partir das fontes atualiza os dois. test/nomes-brasil-api.test.js falha se o .ts da API
// ficou para trás do JSON.
//
// Pedido do dono (10/12): também gera dados/sobrenomes-estrangeiros.dados.ts a partir de
// src/ia/dados/sobrenomes-estrangeiros.json (repertório árabe/italiano/anglo curado à mão, com fontes e
// licenças), que a chave de pronúncia (interfone/pronuncia-estrangeira.ts) usa. Depois de regerar,
// rode `npm run sintetico:preparar` (a voz usa a transpilação em src/ia/gerado/).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const ORIGEM = path.join(AQUI, '..', 'src', 'ia', 'dados', 'nomes-brasil.json');
/** click-cond-web/apps/api/src/app/interfone/dados/nomes-brasil.dados.ts */
export const DESTINO_API = path.resolve(AQUI, '..', '..', 'apps', 'api', 'src', 'app', 'interfone', 'dados', 'nomes-brasil.dados.ts');
/**
 * Repertório de sobrenomes estrangeiros (pedido do dono, 10/12: árabes, italianos, anglo-americanos),
 * curado à mão em src/ia/dados/sobrenomes-estrangeiros.json (fontes e licenças no próprio JSON).
 */
export const ORIGEM_ESTRANGEIROS = path.join(AQUI, '..', 'src', 'ia', 'dados', 'sobrenomes-estrangeiros.json');
export const DESTINO_API_ESTRANGEIROS = path.join(path.dirname(DESTINO_API), 'sobrenomes-estrangeiros.dados.ts');
/** As origens do repertório, na ordem do .ts (o tipo OrigemEstrangeira da API sai daqui). */
export const ORIGENS = ['arabe', 'italiano', 'anglo'];

/**
 * Só a-z (o gerador do JSON já separa nas não-letras): nada que quebre a string. Uma palavra por
 * linha num array (não num template literal: o CRLF do checkout no Windows entraria no texto e a
 * paridade do sintético, que transpila este arquivo, mudaria de máquina para máquina).
 */
function lista(palavras, campo) {
  if (!Array.isArray(palavras) || !palavras.length) throw new Error(`nomes-brasil.json: "${campo}" vazio`);
  for (const p of palavras) if (!/^[a-z]+$/.test(p)) throw new Error(`nomes-brasil.json: "${campo}" com palavra inválida: ${JSON.stringify(p)}`);
  return [...new Set(palavras)].sort();
}

/** O conteúdo do .ts da API para um dicionário (objeto do JSON). */
export function gerarDadosApi(dic) {
  const prenomes = lista(dic.prenomes, 'prenomes');
  const sobrenomes = lista(dic.sobrenomes, 'sobrenomes');
  const fontes = (dic.fontes ?? []).map((f) => ` *   - ${f}`).join('\n');
  return `// GERADO por voz/deploy/gerar-nomes-brasil-api.mjs a partir de voz/src/ia/dados/nomes-brasil.json.
// Não edite: regere com \`node deploy/gerar-nomes-brasil-api.mjs\` dentro de click-cond-web/voz (ou
// \`node deploy/gerar-nomes-brasil.mjs <nomes.csv.gz> <consulta_cand_2024_BRASIL.csv>\`, que gera o JSON
// e este arquivo). test/nomes-brasil-api.test.js (voz) confere que este arquivo segue o JSON.
/* eslint-disable */

/**
 * Prenomes e sobrenomes comuns no Brasil, minúsculos e sem acento (${prenomes.length} prenomes,
 * ${sobrenomes.length} sobrenomes). Na API, só a trava do dicionário da busca tolerante do nome falado
 * (interfone/nome-tolerante.ts). Fontes:
${fontes}
 */
export const PRENOMES: ReadonlySet<string> = new Set([
${prenomes.map((p) => `'${p}',`).join('\n')}
]);

export const SOBRENOMES: ReadonlySet<string> = new Set([
${sobrenomes.map((p) => `'${p}',`).join('\n')}
]);
`;
}

const aspas = (p) => `'${p}'`;

/**
 * O conteúdo do .ts da API para o repertório estrangeiro (objeto de sobrenomes-estrangeiros.json): os
 * canônicos de cada origem NA ORDEM do JSON (o primeiro de uma família de grafias é o preferido da
 * sugestão) e as grafias ouvidas de cada canônico. Só a-z, como o dicionário; sem repetição.
 */
export function gerarEstrangeirosApi(rep) {
  const origens = ORIGENS.map((o) => {
    const lista = rep?.sobrenomes?.[o];
    if (!Array.isArray(lista) || !lista.length) throw new Error(`sobrenomes-estrangeiros.json: "sobrenomes.${o}" vazio`);
    const vistos = new Set();
    for (const p of lista) {
      if (!/^[a-z]+$/.test(p)) throw new Error(`sobrenomes-estrangeiros.json: "${o}" com palavra inválida: ${JSON.stringify(p)}`);
      if (vistos.has(p)) throw new Error(`sobrenomes-estrangeiros.json: "${o}" repete "${p}"`);
      vistos.add(p);
    }
    const ouvidas = rep.ouvidas?.[o] ?? {};
    for (const [c, vs] of Object.entries(ouvidas)) {
      if (!vistos.has(c)) throw new Error(`sobrenomes-estrangeiros.json: ouvida de "${c}" fora de "${o}"`);
      for (const v of vs) if (!/^[a-z]+$/.test(v)) throw new Error(`sobrenomes-estrangeiros.json: ouvida inválida de "${c}": ${JSON.stringify(v)}`);
    }
    return { o, lista, ouvidas };
  });
  const fontes = (rep.fontes ?? []).map((f) => ` *   - [${f.origem}] ${f.url} — ${f.licenca}`.replace(/\*\//g, '* /')).join('\n');
  const listas = origens.map(({ o, lista }) => `  ${o}: [\n${lista.map((p) => `    ${aspas(p)},`).join('\n')}\n  ],`).join('\n');
  const ouvidas = origens
    .map(({ o, ouvidas: ov }) => `  ${o}: {\n${Object.entries(ov).map(([c, vs]) => `    ${c}: [${vs.map(aspas).join(', ')}],`).join('\n')}\n  },`)
    .join('\n');
  return `// GERADO por voz/deploy/gerar-nomes-brasil-api.mjs a partir de voz/src/ia/dados/sobrenomes-estrangeiros.json.
// Não edite: regere com \`node deploy/gerar-nomes-brasil-api.mjs\` dentro de click-cond-web/voz.
// test/nomes-brasil-api.test.js (voz) confere que este arquivo segue o JSON.
/* eslint-disable */

/**
 * Sobrenomes estrangeiros comuns no Brasil (pedido do dono, 10/12), minúsculos e sem acento, por origem
 * (${origens.map(({ o, lista }) => `${o}: ${lista.length}`).join(', ')}), na ordem do JSON: o primeiro de uma
 * família de grafias é o preferido da sugestão. Usados pela chave de pronúncia
 * (interfone/pronuncia-estrangeira.ts) e como nomes conhecidos na busca tolerante (interfone/nome-tolerante.ts).
 * Fontes e licenças (detalhes no JSON):
${fontes}
 */
export type OrigemEstrangeira = ${ORIGENS.map(aspas).join(' | ')};

export const ORIGENS_ESTRANGEIRAS: readonly OrigemEstrangeira[] = [${ORIGENS.map(aspas).join(', ')}];

export const SOBRENOMES_ESTRANGEIROS: Readonly<Record<OrigemEstrangeira, readonly string[]>> = {
${listas}
};

/** Grafias que o reconhecimento de fala em pt-BR tende a escrever para cada canônico (curadoria). */
export const GRAFIAS_OUVIDAS: Readonly<Record<OrigemEstrangeira, Readonly<Record<string, readonly string[]>>>> = {
${ouvidas}
};
`;
}

export function escreverDadosApi(origem = ORIGEM, destino = DESTINO_API, origemEstrangeiros = ORIGEM_ESTRANGEIROS, destinoEstrangeiros = DESTINO_API_ESTRANGEIROS) {
  const conteudo = gerarDadosApi(JSON.parse(readFileSync(origem, 'utf8')));
  mkdirSync(path.dirname(destino), { recursive: true });
  writeFileSync(destino, conteudo);
  writeFileSync(destinoEstrangeiros, gerarEstrangeirosApi(JSON.parse(readFileSync(origemEstrangeiros, 'utf8'))));
  return destino;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`dicionário da API → ${escreverDadosApi()} e ${DESTINO_API_ESTRANGEIROS}`);
}
