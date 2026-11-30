import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pareceLinguaEstrangeira, nomeEstrangeiro } from '../src/ia/lingua-estrangeira.js';

test('inglês do sintético 42 marca', () => {
  assert.equal(pareceLinguaEstrangeira(['and good evening i am here to visit', 'my friend in block a apartment one oh six']), true);
  assert.equal(pareceLinguaEstrangeira(['and good evening i am here to visit', 'my friend in block a apartment one oh six', 'my name is john miller', 'yes']), true);
});

test('uma fala com dois marcadores marca; um marcador só não', () => {
  assert.equal(pareceLinguaEstrangeira(['Hello, I am here to visit my friend']), true);
  assert.equal(pareceLinguaEstrangeira(['hello']), false);
  assert.equal(pareceLinguaEstrangeira(['yes']), false);
  assert.equal(pareceLinguaEstrangeira(['yes', 'no']), false);
});

test('espanhol marca', () => {
  assert.equal(pareceLinguaEstrangeira(['Buenas noches, vengo a visitar a mi amigo', 'me llamo Carlos Pérez']), true);
  assert.equal(pareceLinguaEstrangeira(['hola', 'gracias']), true);
});

test('português real do sistema nunca marca', () => {
  for (const f of ['bloco a cento e seis', 'meu nome é érica vilela', 'sou do ifood tenho uma entrega', 'vim visitar meu amigo', 'por favor', 'no bloco a', 'sim', 'não', 'oi boa noite', 'sou amigo do morador, por favor']) {
    assert.equal(pareceLinguaEstrangeira([f, f]), false, f);
  }
});

test('português claro junto cancela', () => {
  assert.equal(pareceLinguaEstrangeira(['hello i am here to visit', 'vim visitar o apartamento do meu amigo, obrigado']), false);
});

test('entradas inválidas', () => {
  assert.equal(pareceLinguaEstrangeira([]), false);
  assert.equal(pareceLinguaEstrangeira(null), false);
  assert.equal(pareceLinguaEstrangeira([null, 3]), false);
});

test('nomeEstrangeiro', () => {
  assert.equal(nomeEstrangeiro(['hello', 'my name is john miller', 'yes']), 'john miller');
  assert.equal(nomeEstrangeiro(['me llamo Carlos Pérez gracias']), 'carlos perez');
  assert.equal(nomeEstrangeiro(['hello']), null);
});

test('espanhol real do Nova Sonic (transcrição pt-BR misturada) marca', () => {
  assert.equal(pareceLinguaEstrangeira(['olá buenas noches', 'vengo a visitar a minha amiga del bloque a cento seis', 'me llamo lucia fernandez', 'lucia fernandes', 'bloque a cento seis', 'sí', 'sí', 'sí']), true);
});

test('português real misturado não marca', () => {
  for (const f of ['boa noite vim visitar minha amiga do bloco a cento e seis', 'meu nome é lúcia fernandes', 'sim', 'sou do ifood tenho uma entrega', 'olá']) {
    assert.equal(pareceLinguaEstrangeira([f, 'sim', 'olá']), false, f);
  }
});

test('fala da IA em espanhol é sinal extra', () => {
  assert.equal(pareceLinguaEstrangeira(['buenas'], ['Hola. Para qué unidad es?']), true);
  assert.equal(pareceLinguaEstrangeira(['olá'], ['Hola. Para qué unidad es?']), false);
});
