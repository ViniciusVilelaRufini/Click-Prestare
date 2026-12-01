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

test('fala da IA em espanhol é sinal extra (visitante já com 2 marcadores)', () => {
  // espanhol misturado com pt: sem a IA empata no português; a IA em espanhol desempata
  assert.equal(pareceLinguaEstrangeira(['buenas noches', 'minha amiga do bloco']), false);
  assert.equal(pareceLinguaEstrangeira(['buenas noches', 'minha amiga do bloco'], ['Hola. Para qué unidad es? Gracias.']), true);
  assert.equal(pareceLinguaEstrangeira(['olá'], ['Hola. Para qué unidad es?']), false);
});

// Auditoria 01/12 M11: brasileiro marcado como estrangeiro por sobrenome ("Dias", "Del"), "isso" e o
// nome repetido pela IA. Falas reais de portaria, com a resposta da IA que repete o nome.
test('M11: sobrenomes e confirmações curtas do português não marcam', () => {
  const casos = [
    [['106', 'Pedro Dias', 'Isso.'], ['Para qual unidade?', 'Qual o seu nome?', 'Pedro Dias, certo?']],
    [['31', 'Rafael Del Nero', 'Isso aí'], ['Qual o seu nome?', 'Rafael Del Nero, certo?']],
    [['Entrega no 106', 'Pedro Dias', 'Isso, iFood'], ['Qual o seu nome?', 'Pedro Dias, certo? É de qual empresa?']],
    [['Entrega no 106', 'Pedro Dias', 'Sim'], ['Pedro Dias, certo?']],
    [['meu nome é Vinicius Dias', 'é isso aí'], ['Vinicius Dias, certo?']],
    [['Vinicius Dias'], ['Vinicius Dias, correto?']],
    [['é isso aí', 'Del Rey'], ['Del Rey, certo?']],
    [['sou o Carlos Del Rey', 'vim visitar a Ana'], ['Carlos Del Rey, certo? Vou avisar a Ana.']],
    [['Maria de Souza dos Santos', 'isso'], ['Maria de Souza dos Santos, certo?']],
    [['João da Silva Dias', 'exato'], ['João da Silva Dias, certo?']],
    [['Ana Del Pino Dias', 'correto, isso mesmo'], ['Ana Del Pino Dias, certo?']],
    [['vim visitar a minha tia', 'Joana Dias'], ['Joana Dias, certo?']],
    [['si', 'isso'], ['Certo.']],
    [['Hilda Dias', 'Ok'], ['Hilda Dias, certo?']],
  ];
  for (const [visitante, ia] of casos) {
    assert.equal(pareceLinguaEstrangeira(visitante, ia), false, visitante.join(' / '));
    assert.equal(pareceLinguaEstrangeira(visitante), false, visitante.join(' / '));
  }
});

test('M11: o nome dito e repetido pela IA não conta, mesmo com palavra estrangeira', () => {
  // "Soy" e "Hi" como parte de nome repetido pela IA no meio da frase
  assert.equal(pareceLinguaEstrangeira(['Pedro Hi Dias', 'isso'], ['Pedro Hi Dias, certo?']), false);
});

test('M11: a fala da IA sozinha não leva um marcador do visitante a marcar', () => {
  assert.equal(pareceLinguaEstrangeira(['buenas'], ['Hola. Para qué unidad es?']), false);
  assert.equal(pareceLinguaEstrangeira(['buenas', 'vengo a ver a mi amiga'], ['Hola. Para qué unidad es?']), true);
});

test('M11: inglês e espanhol de verdade continuam marcando', () => {
  assert.equal(pareceLinguaEstrangeira(['hello good evening', 'apartment one oh six please']), true);
  assert.equal(pareceLinguaEstrangeira(['buenos dias', 'me llamo Pedro Dias']), true);
  assert.equal(pareceLinguaEstrangeira(['buenas tardes', 'quiero visitar a mi amigo del bloque b'], ['Hola, cuál es su nombre?']), true);
  assert.equal(pareceLinguaEstrangeira(['hi my name is john', 'yes'], ['Hello John, which apartment?']), true);
});

test('M11 revisão: o "I" maiúsculo da IA em inglês não vira palavra de nome', () => {
  // "I" no meio da frase da IA não pode apagar o "i" de "i am" do visitante
  assert.equal(pareceLinguaEstrangeira(['I am Carlos', 'apartment 106'], ['Thank you Carlos, I will call the resident.']), true);
  assert.equal(pareceLinguaEstrangeira(['yes I am', 'apartment 106'], ['Okay, I will call apartment 106.']), true);
});
