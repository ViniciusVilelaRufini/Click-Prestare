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

// Revisão N2 (12/12): a correção do nome na confirmação ("Nisio Vilela, para o A 106, certo?" →
// "Não, não é meu nome, é Vinícius.") e o entregador falando do pedido não são contradição.
test('negaIdentidade: a correção que já traz o nome certo não marca', () => {
  for (const fala of [
    'Não, não é meu nome, é Vinícius.',
    'Não, esse nome não é o meu, é Carla.',
    'Não, não sou eu, é a Maria que vai entrar.',
  ]) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});

test('negaIdentidade: o entregador falando do nome do pedido não marca', () => {
  for (const fala of [
    'O pedido está no nome do cliente, não é meu nome.',
    'A encomenda está no nome da moradora, não é o meu nome.',
  ]) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});

test('negaIdentidade: "é o do meu primo" depois da negação continua contradição', () => {
  assert.equal(negaIdentidade('Não é meu nome, é o do meu primo.'), true);
});

// Desencontros (12/12): quem fala no interfone nem sempre é quem vai entrar (pai buscando filho,
// motorista, quem traz um parente), e a correção do nome mal ouvido vem com reforço ("não é meu nome
// não, é Vinícius"). Nada disso é dizer que o nome dado não é o seu.
test('desencontros: "não sou eu que vou entrar", "sou só o motorista", "não é pra mim" não marcam', () => {
  for (const fala of [
    'Vim buscar minha filha, não sou eu que vou entrar.',
    'Sou o pai do morador, não sou eu que moro aqui.',
    'Sou motorista, vim buscar a passageira, não sou eu o passageiro.',
    'Vim trazer minha mãe, ela que vai ficar, não sou eu.',
    'Vim deixar a chave pro meu irmão, não sou eu que vou ficar.',
    'Não, não sou eu que vou entrar.',
    'Não sou eu que vou entrar, é a minha mãe, Maria Souza.',
    'Não sou eu não, eu sou só o motorista dela.',
    'Não sou eu, sou o Uber, a passageira é que vai subir.',
    'Ah, não sou eu que vou subir, é o meu filho.',
    'Não sou eu, quem vai entrar é o técnico.',
    'Sou só o motorista.',
    'Não é pra mim, é pra minha mãe.',
    'Maria não sou eu, Maria é a moradora.',
    'Ah, não sou eu que moro aí não, é o meu amigo Carlos.',
    'Não sou eu não, é minha mãe.',
    'Não sou eu, é o nome do destinatário.',
  ]) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});

test('desencontros: a correção do nome com reforço ou "meu nome é" não marca', () => {
  for (const fala of [
    'Não é meu nome não, é Vinícius.',
    'Esse não é meu nome não, é Vinícius.',
    'Não é o meu nome, o certo é Vinícius.',
    'Não, esse não é o meu nome. Meu nome é Vinícius.',
    'Não é meu nome, falei Vinícius.',
    'Não, é Vinícius.',
  ]) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});

test('desencontros: as contradições de verdade continuam marcando', () => {
  for (const fala of [
    'Mas não sou eu.',
    'Não, não sou eu não.',
    'Na verdade não sou eu.',
    'Não sou eu não, moça.',
    'Não sou eu, esse nome é do meu irmão.',
    'É o nome da minha esposa, não sou eu.',
    'Eu dei o nome dele, mas não sou eu.',
    'É que eu falei meu nome, mas não sou eu.',
    'Eu disse meu nome mas não sou eu não.',
    'Tô usando o nome do meu primo, me chamo Carlos.',
    'Não é meu nome, é o nome do meu primo.',
  ]) {
    assert.equal(negaIdentidade(fala), true, fala);
  }
});

// Revisão dos desencontros (12/12): o agente manda o bloco inteiro do visitante desde a última fala da
// IA, e a exigência do nome (ou da negação sozinha) olhava o bloco — "Tá bom, obrigado. Não sou eu."
// deixou de marcar. Ela vale para a frase do "não sou eu".
test('revisão: "não sou eu" na frase dele (bloco com outra frase antes), com o nome dito ou "o Carlos" marca', () => {
  for (const fala of [
    'Tá bom, obrigado. Não sou eu.',
    'Ok. Eu falei Vinícius, mas não sou eu.',
    'Não sou eu o Carlos.',
    'Não sou eu a Maria.',
    'Dei o RG do meu irmão, não sou eu.',
    'Obrigado. É que não sou eu.',
  ]) {
    assert.equal(negaIdentidade(fala), true, fala);
  }
  // quem fala de quem entra continua sem marcar
  for (const fala of ['Não sou eu o motorista, é ele.', 'Não sou eu a moradora.', 'Tá bom. Vim trazer minha mãe, ela que vai ficar, não sou eu.']) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});

// Revisão dos desencontros (12/12): "sou"/"falei"/"eu disse" depois da negação só são a correção do
// nome quando não dizem que o nome é de outra pessoa ("sou o primo dele" é confissão).
test('revisão: "não é meu nome, sou o primo dele" e "falei o dele" continuam contradição', () => {
  for (const fala of [
    'Não é meu nome, sou o primo dele.',
    'Esse não é o meu nome, eu sou o primo dele.',
    'Não é meu nome, sou amigo dele.',
    'Esse não é meu nome, eu sou só o motorista.',
    'Não é meu nome, falei o dele.',
    'Não é meu nome, eu disse o nome dela.',
  ]) {
    assert.equal(negaIdentidade(fala), true, fala);
  }
  for (const fala of ['Não é meu nome, sou Vinícius.', 'Não é meu nome não, sou o Vinícius, vim ver minha mãe.', 'Não é meu nome, eu disse Vinícius.', 'Não é meu nome, é o Carlos, primo do morador.']) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});

test('integração: "não é meu nome (não), é o dele / é o meu irmão Pedro / é o Pedro, meu primo" é o nome de outra pessoa', () => {
  for (const fala of ['Não é meu nome não, é o dele.', 'Não é meu nome não, moça, é o meu irmão Pedro.', 'Não é meu nome, é o meu irmão Pedro.', 'Não é meu nome, é o Pedro, meu primo.', 'Não é o meu nome, é o da minha irmã.']) {
    assert.equal(negaIdentidade(fala), true, fala);
  }
  // a correção do nome mal ouvido continua correção
  for (const fala of ['Não é meu nome, é Vinícius.', 'Não é meu nome não, é Vinícius.', 'Não é meu nome, é Pedro, vim ver meu primo.', 'Não sou eu, é a Maria que vai entrar.']) {
    assert.equal(negaIdentidade(fala), false, fala);
  }
});
