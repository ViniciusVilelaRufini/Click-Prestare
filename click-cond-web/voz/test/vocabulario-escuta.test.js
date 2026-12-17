// Vocabulário personalizado da escuta (Transcribe pt-BR): deploy/gerar-vocabulario-escuta.mjs gera
// deploy/vocabulario-escuta-ptbr.txt; deploy/criar-vocabulario-escuta.sh o cria na AWS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  montarVocabulario, validarVocabulario, SOBRENOMES_BRASIL, SOBRENOMES_IMIGRACAO, PRENOMES, LIMITE_BYTES,
} from '../deploy/gerar-vocabulario-escuta.mjs';

const arquivo = new URL('../deploy/vocabulario-escuta-ptbr.txt', import.meta.url);
const texto = readFileSync(arquivo, 'utf8');
const frases = texto.split('\n').slice(1).filter(Boolean).map((l) => l.split('\t')[0]);

test('o arquivo do repositório é o que o gerador produz (regerar: node deploy/gerar-vocabulario-escuta.mjs)', () => {
  assert.equal(texto, montarVocabulario());
});

test('formato de tabela do Transcribe: cabeçalho, 4 colunas com TAB, SoundsLike e IPA vazios (sem suporte)', () => {
  const linhas = texto.split('\n');
  assert.equal(linhas[0], 'Phrase\tSoundsLike\tIPA\tDisplayAs');
  assert.equal(linhas.at(-1), '', 'termina com quebra de linha');
  for (const l of linhas.slice(1, -1)) {
    const c = l.split('\t');
    assert.equal(c.length, 4, l);
    assert.equal(c[1], '', l);
    assert.equal(c[2], '', l);
  }
  assert.ok(!texto.includes('\r'), 'LF');
});

test('limites do Transcribe: até 50 KB, frase até 256 caracteres, só o conjunto pt-BR, NFC, sem repetidas', () => {
  assert.deepEqual(validarVocabulario(texto), []);
  assert.ok(Buffer.byteLength(texto, 'utf8') <= LIMITE_BYTES);
  assert.equal(new Set(frases.map((f) => f.toLowerCase())).size, frases.length);
});

test('o validador pega o que o Transcribe recusa', () => {
  const cab = 'Phrase\tSoundsLike\tIPA\tDisplayAs\n';
  assert.match(validarVocabulario(`${cab}Rossì\t\t\t\n`).join(), /caractere/);
  assert.match(validarVocabulario(`${cab}De Luca\t\t\t\n`).join(), /caractere/);
  assert.match(validarVocabulario(`${cab}-Rossi\t\t\t\n`).join(), /hífen/);
  assert.match(validarVocabulario(`${cab}Rossi\t\t\t\nrossi\t\t\t\n`).join(), /repetida/);
  assert.match(validarVocabulario(`${cab}Ze${'e'.repeat(300)}\t\t\t\n`).join(), /256/);
  assert.match(validarVocabulario(`${cab}Rossi\t\t\n`).join(), /colunas/);
  assert.match(validarVocabulario(`${cab}Krüger\t\t\t\n`).join(), /NFC/);
  assert.match(validarVocabulario('Phrase,SoundsLike,IPA,DisplayAs\n').join(), /cabeçalho/);
});

test('conteúdo: ~300 sobrenomes brasileiros, ~150 italianos/alemães, prenomes; os erros medidos estão lá', () => {
  assert.ok(SOBRENOMES_BRASIL.length >= 280, `brasileiros: ${SOBRENOMES_BRASIL.length}`);
  assert.ok(SOBRENOMES_IMIGRACAO.length >= 150, `imigração: ${SOBRENOMES_IMIGRACAO.length}`);
  assert.ok(PRENOMES.length >= 80, `prenomes: ${PRENOMES.length}`);
  for (const n of ['Zanetti', 'Moretti', 'Krüger', 'Cavalcanti', 'Bianchi', 'Rossi', 'Rinaldi', 'Bertolini', 'Fontana',
    'Schmidt', 'Schneider', 'Becker', 'Hoffmann', 'Weber', 'Zimmermann', 'Schultz', 'Sérgio', 'Vinícius', 'Gonçalves', 'Araújo']) {
    assert.ok(frases.includes(n), n);
  }
});

test('criar-vocabulario-escuta.sh: bash -n, confere a conta, sa-east-1, nome padrão e espera READY', () => {
  const caminho = fileURLToPath(new URL('../deploy/criar-vocabulario-escuta.sh', import.meta.url));
  const s = readFileSync(caminho, 'utf8');
  assert.match(s, /^#!\/usr\/bin\/env bash/);
  assert.match(s, /set -euo pipefail/);
  assert.match(s, /850401152034/);
  assert.match(s, /get-caller-identity/);
  assert.match(s, /REGIAO=sa-east-1/);
  assert.match(s, /prestare-escuta-ptbr/);
  assert.match(s, /--language-code pt-BR/);
  assert.match(s, /create-vocabulary/);
  assert.match(s, /update-vocabulary/);
  assert.match(s, /READY/);
  assert.ok(!s.includes('\r'), 'LF (o CloudShell é Linux)');
  const r = spawnSync('bash', ['-n', caminho], { encoding: 'utf8' });
  if (r.error) return; // sem bash na máquina: o CI roda bash -n
  assert.equal(r.status, 0, r.stderr);
});
