import { test } from 'node:test';
import assert from 'node:assert/strict';
import { negaIdentidade } from '../src/ia/identidade.js';

// N2 (12/12, chamada 218): "sim, é que eu falo meu nome, mas não sou eu." depois do pedido enviado.

test('negaIdentidade: a frase real da chamada 218 e as variações explícitas', () => {
  for (const fala of [
    'sim, é que eu falo meu nome, mas não sou eu.',
    'Não sou eu.',
    'Esse não é o meu nome.',
    'Não é meu nome.',
    'Esse nome não é o meu.',
    'Tô usando o nome do meu primo.',
    'Estou usando o nome de outra pessoa.',
    'É o nome de outra pessoa.',
    'Dei um nome falso.',
  ]) {
    assert.equal(negaIdentidade(fala), true, fala);
  }
});

test('negaIdentidade: fala comum não marca (nome, sim, resposta sobre o morador)', () => {
  for (const fala of [
    'Meu nome é Carlos Souza.',
    'Sim, isso mesmo.',
    'Não, o nome é Érica com C.',
    'Não sou eu o morador, vim visitar.',
    'Não sei o nome do morador.',
    'Não, não é esse o apartamento.',
    '',
  ]) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});
