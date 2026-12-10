#!/usr/bin/env node
// Gera src/ia/dados/nomes-brasil.json: o dicionário de prenomes e sobrenomes comuns no Brasil que o
// detector de língua (src/ia/lingua-estrangeira.js) usa para NÃO contar nome próprio como evidência
// de outra língua ("Pedro Dias", "Rafael Del Nero", "Hiro Yamamoto", "Ana Schmidt").
//
// Fontes públicas (baixe e passe os caminhos; nada disso fica no repositório):
//   1. Prenomes: Censo 2010 do IBGE, compilado pelo Brasil.io (dataset "genero-nomes", CC BY-SA 4.0)
//      https://data.brasil.io/dataset/genero-nomes/nomes.csv.gz
//      — coluna first_name, com frequency_total >= PRENOME_MIN.
//   2. Sobrenomes: candidaturas das Eleições Municipais 2024 do TSE (Portal de Dados Abertos do TSE)
//      https://cdn.tse.jus.br/estatistica/sead/odsele/consulta_cand/consulta_cand_2024.zip
//      — arquivo consulta_cand_2024_BRASIL.csv, coluna NM_CANDIDATO (~464 mil nomes civis de todos
//      os municípios): cada palavra depois do prenome conta; entram as com frequência >= SOBRENOME_MIN.
//      Só a contagem por palavra é usada (nenhum nome completo vai para o dicionário).
//   3. Curadoria: partículas (da, de, del, van, von...) e sobrenomes/prenomes de imigração (japoneses,
//      italianos, alemães, árabes, espanhóis, poloneses) que a amostra pode ter deixado abaixo do corte.
//
//   node deploy/gerar-nomes-brasil.mjs <nomes.csv.gz> <consulta_cand_2024_BRASIL.csv>
//
// Depois do JSON, gera também apps/api/src/app/interfone/dados/nomes-brasil.dados.ts (o mesmo
// dicionário para a busca tolerante do nome falado da API, análise de 10/12) por
// deploy/gerar-nomes-brasil-api.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escreverDadosApi } from './gerar-nomes-brasil-api.mjs';

const PRENOME_MIN = 500;
const SOBRENOME_MIN = 5;
const DESTINO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ia', 'dados', 'nomes-brasil.json');

const simples = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const palavras = (s) => simples(s).split(/[^a-z]+/).filter((w) => w.length >= 2);

const PARTICULAS = 'da de do das dos del della dello degli di du van von der den ten ter le la'.split(' ');
const CURADOS_SOBRENOMES = `
sato suzuki takahashi tanaka watanabe ito nakamura kobayashi kato yoshida yamada sasaki yamaguchi
matsumoto inoue kimura hayashi shimizu yamazaki mori abe ikeda hashimoto ishikawa ogawa okada
hasegawa fujita goto kondo murakami endo aoki sakamoto saito fukuda ota nishimura fujii okamoto
matsuda nakagawa nakano harada ono tamura takeuchi kaneko wada nakayama ishida ueda morita hara
shibata sakai kudo yokoyama miyazaki miyamoto uchida takagi ando taniguchi ohno maruyama imai takada
fujiwara murata takeda ueno sugiyama masuda sugawara hirano kojima otsuka chiba kubo matsui iwasaki
sakurai kinoshita noguchi matsuo nomura kikuchi sano onishi sugimoto arai hamada ichikawa furukawa
mizuno komatsu shimada kitamura higa miyashiro oshiro kinjo tokunaga hirata uehara yamamoto
yamashita nagai nagata shimabukuro tamashiro hokama kuroda morimoto kawamura kawasaki
haddad khoury khouri abdalla abdala salomao maluf jafet chedid nassar saad hamid farah kalil
jabour mattar daher zogbi sabbag assad bechara habib rahal sleiman tannus feres aziz atallah
nader kassab ghosn rizk yazbek murad abib hajjar aboud karam salim jorge nahas mansur
schmidt muller mueller schneider fischer weber meyer meier wagner becker schulz hoffmann koch richter
klein wolf schroder neumann schwarz zimmermann braun kruger hartmann lange werner krause lehmann
kohler herrmann konig walter mayer huber kaiser fuchs peters lang scholz moller weiss jung hahn
schubert vogel friedrich keller gunther frank berger winkler roth beck lorenz baumann franke
albrecht schuster ludwig bohm kraus schumacher kramer vogt stein jager sommer gross seidel
heinrich brandt haas schreiber graf schulte dietrich ziegler kuhn pohl engel busch bergmann
voigt sauer arnold wolff pfeiffer hering schaefer schafer stocker kuster rauber bauer
rossi russo ferrari esposito bianchi romano colombo ricci marino greco bruno gallo conti mancini
giordano rizzo lombardi moretti barbieri fontana santoro mariani rinaldi caruso ferrara galli
martini leone longo gentile martinelli vitale lombardo coppola marchetti parisi conte ferraro
ferri fabbri bianco marini grasso valentini messina gatti pellegrini palumbo sanna farina rizzi
monti cattaneo morelli amato silvestri mazza testa grassi pellegrino carbone giuliani benedetti
barone rossetti caputo montanari palmieri bernardi fiore ferretti bellini basile donati piras
vitali battaglia sartori neri costantini milani pagano ruggiero sorrentino damico orlando negri
nero bertolini zanetti zanini menegatti piccolo pagliuca fabbro tedesco zanella
garcia fernandez gonzalez rodriguez lopez martinez sanchez perez gomez jimenez ruiz hernandez
diaz moreno alvarez munoz romero alonso gutierrez navarro torres dominguez vazquez ramos gil
ramirez serrano blanco suarez molina morales ortega delgado castro ortiz rubio marin sanz
iglesias nunez medina garrido
kowalski nowak wisniewski kaminski lewandowski zielinski szymanski wozniak dabrowski kozlowski
mazur krawczyk kaczmarek piotrowski grabowski pawlowski michalski nowakowski wieczorek
`;
const CURADOS_PRENOMES = `
hiro hiroshi takashi kenji yuki akira kenta haruki yuji koji satoshi shigeru tadashi yoshio
minoru kazuo massao masao tetsuo noboru yoko keiko akemi emiko harumi mayumi naomi sachiko
mitiko michiko kiyoshi hideo osamu yukio jun ken mika miki erika sakura aiko yumi
hans klaus helmut gunter dieter jurgen wolfgang heinz fritz otto karl heinrich gretchen
giuseppe giovanni francesco luigi giuliano vittorio salvatore enzo nino gianluca gianni
mohamed muhammad ahmad ahmed ali omar youssef yusuf karim samir nabil fadi rami nadia leila
farid jamil kamal tarek walid hassan hussein ibrahim khalil
`;

function main() {
  const [arqIbge, arqTse] = process.argv.slice(2);
  if (!arqIbge || !arqTse) {
    console.error('uso: node deploy/gerar-nomes-brasil.mjs <nomes.csv.gz> <consulta_cand_2024_BRASIL.csv>');
    process.exit(2);
  }
  const prenomes = new Set();
  const linhas = gunzipSync(readFileSync(arqIbge)).toString('utf8').split('\n');
  const cab = linhas[0].split(',');
  const iNome = cab.indexOf('first_name');
  const iFreq = cab.indexOf('frequency_total');
  for (const l of linhas.slice(1)) {
    const c = l.split(',');
    if (Number(c[iFreq]) >= PRENOME_MIN) for (const w of palavras(c[iNome])) prenomes.add(w);
  }

  const freq = new Map();
  const tse = new TextDecoder('latin1').decode(readFileSync(arqTse)).split('\n');
  const iCand = tse[0].split(';').map((s) => s.replace(/"/g, '')).indexOf('NM_CANDIDATO');
  for (const l of tse.slice(1)) {
    const campo = l.split(';')[iCand];
    if (!campo) continue;
    for (const w of palavras(campo.replace(/"/g, '')).slice(1)) freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const sobrenomes = new Set([...freq].filter(([, n]) => n >= SOBRENOME_MIN).map(([w]) => w));
  for (const w of PARTICULAS) sobrenomes.add(w);
  for (const w of CURADOS_SOBRENOMES.split(/\s+/).filter(Boolean)) sobrenomes.add(w);
  for (const w of CURADOS_PRENOMES.split(/\s+/).filter(Boolean)) prenomes.add(w);

  const ordem = (s) => [...s].sort();
  const saida = {
    descricao:
      'Prenomes e sobrenomes comuns no Brasil (inclui os de origem estrangeira), minúsculos e sem acento. Usado só para não contar nome próprio como evidência de outra língua.',
    fontes: [
      `Prenomes: Censo 2010 do IBGE via Brasil.io, dataset genero-nomes (CC BY-SA 4.0), https://data.brasil.io/dataset/genero-nomes/nomes.csv.gz — first_name com frequency_total >= ${PRENOME_MIN}.`,
      `Sobrenomes: TSE, candidaturas das Eleições Municipais 2024, https://cdn.tse.jus.br/estatistica/sead/odsele/consulta_cand/consulta_cand_2024.zip (consulta_cand_2024_BRASIL.csv, NM_CANDIDATO) — palavras depois do prenome com frequência >= ${SOBRENOME_MIN}.`,
      'Curadoria: partículas (da, de, del, van, von...) e nomes de imigração (japoneses, italianos, alemães, árabes, espanhóis, poloneses) em deploy/gerar-nomes-brasil.mjs.',
    ],
    gerado_por: 'node deploy/gerar-nomes-brasil.mjs <nomes.csv.gz> <consulta_cand_2024_BRASIL.csv>',
    prenomes: ordem(prenomes),
    sobrenomes: ordem(sobrenomes),
  };
  // Uma palavra por linha: diffs legíveis quando o dicionário for regerado.
  const json = JSON.stringify(saida, null, 1).replace(/\n {2,}"/g, '\n"');
  writeFileSync(DESTINO, `${json}\n`);
  console.log(`prenomes ${saida.prenomes.length}, sobrenomes ${saida.sobrenomes.length} → ${DESTINO}`);
  console.log(`dicionário da API → ${escreverDadosApi(DESTINO)}`);
}

main();
