import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { conferirConsentimento, respostaSim, idadeDita, avaliarIdade, avaliarIdadeDeclarada, idadeNaFala, perguntaDeIdade, rostoNaFala, VERSAO_PERGUNTAS_CONSENTIMENTO } from '../src/ia/consentimento.js';
import { PERGUNTA_ROSTO as TEXTO_ROSTO, PERGUNTA_IDADE as TEXTO_IDADE } from '../src/ia/prompt.js';

// Leva 2, D (auditoria C1): o sim do rosto e a maioridade vêm da FALA do visitante, não da escolha
// do modelo. Na dúvida, falso.

const PERGUNTA_ROSTO = 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio? Responda sim ou não.';
const PERGUNTA_IDADE = 'Você tem 18 anos ou mais?';

const conversa = (rosto, idade, extra = []) => [
  { papel: 'ia', texto: 'Qual é o seu nome completo?' },
  { papel: 'visitante', texto: 'Vinicius Vilela Rufini' },
  { papel: 'ia', texto: PERGUNTA_ROSTO },
  ...(rosto == null ? [] : [{ papel: 'visitante', texto: rosto }]),
  { papel: 'ia', texto: PERGUNTA_IDADE },
  ...(idade == null ? [] : [{ papel: 'visitante', texto: idade }]),
  ...extra,
];

test('respostaSim: sim claro (sim, pode, autorizo, claro; uhum/aham sem "não"/"sem") e nenhuma negação', () => {
  for (const t of ['Sim', 'sim, pode', 'Pode.', 'autorizo', 'claro', 'uhum', 'Aham', 'pode sim', 'Sim sim']) {
    assert.equal(respostaSim(t), true, t);
  }
  for (const t of ['não', 'pode sem foto', 'sem foto pode', 'melhor não', 'agora não', 'uhum não', 'aham, sem foto', 'tanto faz', 'tá', 'não tem problema', 'não sei', '', 'deixa', 'nem pensar', 'prefiro sem']) {
    assert.equal(respostaSim(t), false, t);
  }
});

test('idadeDita: algarismos ou por extenso', () => {
  assert.equal(idadeDita('tenho 17'), 17);
  assert.equal(idadeDita('dezessete'), 17);
  assert.equal(idadeDita('vinte e cinco anos'), 25);
  assert.equal(idadeDita('sim'), null);
  assert.equal(idadeDita('quarenta'), 40);
});

test('rosto e idade com sim claro → mantém os dois; a prova é a fala de cada um', () => {
  const r = conferirConsentimento(conversa('sim, pode', 'sim'), { consentimento_rosto: true, maior_idade: true });
  assert.deepEqual(r, { consentimento_rosto: true, maior_idade: true, prova: { rosto: 'sim, pode', idade: 'sim' } });
});

test('rosto: "pode sem foto", "tá", silêncio ou sem a pergunta na conversa → falso', () => {
  for (const fala of ['pode sem foto', 'tá', 'não tem problema', null]) {
    const r = conferirConsentimento(conversa(fala, 'sim'), { consentimento_rosto: true, maior_idade: true });
    assert.equal(r.consentimento_rosto, false, String(fala));
  }
  const semPergunta = [{ papel: 'ia', texto: 'Qual é o seu nome?' }, { papel: 'visitante', texto: 'sim' }];
  assert.equal(conferirConsentimento(semPergunta, { consentimento_rosto: true, maior_idade: true }).consentimento_rosto, false);
});

test('idade: número menor que 18 ou "de menor" → falso; 18 ou mais conta como sim', () => {
  for (const fala of ['tenho dezessete', 'dezesseis', 'sou de menor', 'não', '17']) {
    assert.equal(conferirConsentimento(conversa('sim', fala), { consentimento_rosto: true, maior_idade: true }).maior_idade, false, fala);
  }
  for (const fala of ['tenho vinte e cinco', 'sim', '18', 'sou de maior']) {
    assert.equal(conferirConsentimento(conversa('sim', fala), { consentimento_rosto: true, maior_idade: true }).maior_idade, true, fala);
  }
});

test('a resposta é a do visitante logo depois da pergunta (a IA pode falar em pedaços); falas depois da próxima pergunta não contam', () => {
  const t = [
    { papel: 'ia', texto: 'Você autoriza cadastrar o seu rosto no reconhecimento facial do condomínio?' },
    { papel: 'ia', texto: 'Responda sim ou não.' },
    { papel: 'sistema', texto: 'aviso' },
    { papel: 'visitante', texto: 'não' },
    { papel: 'ia', texto: 'Tudo bem. É para o A 106, certo?' },
    { papel: 'visitante', texto: 'sim' },
  ];
  assert.equal(conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }).consentimento_rosto, false);
});

test('a última pergunta vale (repetida depois de um "hã?")', () => {
  const t = [
    { papel: 'ia', texto: PERGUNTA_ROSTO },
    { papel: 'visitante', texto: 'hã?' },
    { papel: 'ia', texto: PERGUNTA_ROSTO },
    { papel: 'visitante', texto: 'claro' },
    { papel: 'ia', texto: PERGUNTA_IDADE },
    { papel: 'visitante', texto: 'aham' },
  ];
  assert.deepEqual(conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }), {
    consentimento_rosto: true,
    maior_idade: true,
    prova: { rosto: 'claro', idade: 'aham' },
  });
});

test('falso que o modelo mandou continua falso (nunca vira verdadeiro)', () => {
  assert.deepEqual(conferirConsentimento(conversa('sim', 'sim'), { consentimento_rosto: false }), { consentimento_rosto: false, maior_idade: false, prova: { rosto: null, idade: null } });
});

// Revisão final 29/11, I3.
test('idade: "tenho", "tenho sim", "sou", "sou maior" e "já tenho" valem como sim; "não tenho" e "sou menor" não', () => {
  for (const fala of ['Tenho.', 'tenho sim', 'sou', 'sou maior', 'já tenho', 'Tenho, tenho']) {
    assert.equal(conferirConsentimento(conversa('sim', fala), { consentimento_rosto: true, maior_idade: true }).maior_idade, true, fala);
  }
  for (const fala of ['não tenho', 'sou menor', 'tenho dezessete anos', 'ainda não tenho']) {
    assert.equal(conferirConsentimento(conversa('sim', fala), { consentimento_rosto: true, maior_idade: true }).maior_idade, false, fala);
  }
});

test('as perguntas são reconhecidas pela frase do prompt (as de prompt.js casam)', async () => {
  const p = await import('../src/ia/prompt.js');
  const t = [
    { papel: 'ia', texto: p.PERGUNTA_ROSTO },
    { papel: 'visitante', texto: 'sim' },
    { papel: 'ia', texto: p.PERGUNTA_IDADE },
    { papel: 'visitante', texto: 'tenho' },
  ];
  assert.deepEqual(conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }).prova, { rosto: 'sim', idade: 'tenho' });
});

test('orientação da foto ("pode aproximar o rosto…?") não é a pergunta: o "tá" depois dela não rebaixa o sim já dado', () => {
  for (const resposta of ['tá', 'uhum', 'pronto']) {
    const t = conversa('sim', 'tenho', [
      { papel: 'ia', texto: 'Pode aproximar o rosto da câmera, por favor?' },
      { papel: 'visitante', texto: resposta },
      { papel: 'ia', texto: 'Olhe de frente para a câmera, posso tirar a foto do seu rosto? Um instante.' },
      { papel: 'visitante', texto: resposta },
    ]);
    assert.deepEqual(
      conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }),
      { consentimento_rosto: true, maior_idade: true, prova: { rosto: 'sim', idade: 'tenho' } },
      resposta,
    );
  }
});

test('um "sim" a uma orientação da foto nunca vira consentimento sem a pergunta de verdade', () => {
  const t = [
    { papel: 'ia', texto: 'Pode olhar de frente para a câmera e aproximar o rosto?' },
    { papel: 'visitante', texto: 'sim' },
    { papel: 'ia', texto: 'Você é maior? Pode chegar o rosto mais perto?' },
    { papel: 'visitante', texto: 'sim' },
  ];
  assert.equal(conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }).consentimento_rosto, false);
});

// N3 (12/12, chamada 136 real): à pergunta da idade o visitante disse "tenho six seven" e a IA seguiu
// para a foto — o "tenho" bastava. Só vale sim claro ou número ≥ 18 dito em português; palavra que não
// é de sim nem de idade deixa a resposta ambígua (falso no aviso; o agente pede de novo antes da foto).
test('avaliarIdade: maior só com sim claro ou número ≥ 18; ambígua com palavra estranha; menor com não ou número < 18', () => {
  for (const fala of ['sim', 'Tenho.', 'tenho sim', 'sou maior de idade', 'tenho 18', 'dezoito', 'tenho vinte e cinco anos', 'tenho mais de dezoito', 'sim, tenho 30', 'claro', 'com certeza', 'já tenho']) {
    assert.equal(avaliarIdade(fala), 'maior', fala);
  }
  for (const fala of ['não', '17', 'sou menor', 'tenho dezessete', 'ainda não tenho']) {
    assert.equal(avaliarIdade(fala), 'menor', fala);
  }
  for (const fala of ['tenho six seven', 'eighteen', 'hã?', 'acho que sim', 'tenho mais ou menos', '', 'como assim']) {
    assert.equal(avaliarIdade(fala), 'ambigua', fala);
  }
});

// Revisão N3 (12/12): respostas educadas de adulto (vocativo, enchimento, "lógico") são sim claro.
test('avaliarIdade: sim educado com vocativo ou enchimento é maior', () => {
  for (const fala of ['Sim, senhora.', 'Tenho sim, moça.', 'Tenho sim, senhor.', 'Claro que sim.', 'Lógico.', 'Positivo.', 'Tá, tenho.', 'Tenho, né.', 'Sim, pode tirar.', 'Óbvio que sim, moço.']) {
    assert.equal(avaliarIdade(fala), 'maior', fala);
  }
  for (const fala of ['Tá.', 'Né?', 'Senhora?', 'Moça, acho que sim.']) {
    assert.equal(avaliarIdade(fala), 'ambigua', fala);
  }
});

test('revisão N3: "tenho sim, moça" mantém maior_idade no aviso', () => {
  const r = conferirConsentimento(conversa('sim', 'Tenho sim, moça.'), { consentimento_rosto: true, maior_idade: true });
  assert.equal(r.maior_idade, true);
});

test('chamada 136: "tenho six seven" não mantém maior_idade', () => {
  const r = conferirConsentimento(conversa('sim', 'tenho six seven'), { consentimento_rosto: true, maior_idade: true });
  assert.equal(r.maior_idade, false);
  assert.equal(r.prova.idade, null);
});

test('idadeNaFala: quantas vezes a idade foi perguntada e a avaliação da última resposta', () => {
  assert.deepEqual(idadeNaFala(conversa('sim', null)), { perguntas: 1, resposta: null, avaliacao: 'ambigua' });
  assert.deepEqual(idadeNaFala(conversa('sim', 'tenho six seven')), { perguntas: 1, resposta: 'tenho six seven', avaliacao: 'ambigua' });
  const deNovo = conversa('sim', 'tenho six seven', [{ papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'sim, tenho' }]);
  assert.deepEqual(idadeNaFala(deNovo), { perguntas: 2, resposta: 'sim, tenho', avaliacao: 'maior' });
  assert.equal(idadeNaFala([{ papel: 'ia', texto: 'Qual é o seu nome?' }]).perguntas, 0);
});

// Revisão N3 (12/12): o agente confere o sim ao rosto antes da foto; outra frase da idade também conta.
test('rostoNaFala: sim, não, ambígua e sem a pergunta', () => {
  assert.deepEqual(rostoNaFala(conversa('sim, pode', null)), { perguntas: 1, resposta: 'sim, pode', avaliacao: 'sim' });
  assert.equal(rostoNaFala(conversa('não, prefiro sem', null)).avaliacao, 'nao');
  assert.equal(rostoNaFala(conversa('pode sem foto', null)).avaliacao, 'ambigua');
  assert.equal(rostoNaFala(conversa('hã?', null)).avaliacao, 'ambigua');
  assert.deepEqual(rostoNaFala([{ papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'tenho' }]), { perguntas: 0, resposta: null, avaliacao: 'ambigua' });
});

test('idadeNaFala: "A senhora tem mais de 18 anos?" e "O senhor é maior de idade?" são a pergunta', () => {
  for (const p of ['A senhora tem mais de 18 anos?', 'O senhor é maior de idade?']) {
    assert.equal(idadeNaFala([{ papel: 'ia', texto: p }, { papel: 'visitante', texto: 'Sim, senhora.' }]).perguntas, 1, p);
  }
});

// C06 (12/12): a declaração gravada leva a versão do texto que o visitante OUVIU (antes: a versão da
// política do app). Mudou a pergunta do rosto ou da idade? Suba VERSAO_PERGUNTAS_CONSENTIMENTO e
// troque o hash abaixo, para a prova antiga continuar apontando para o texto antigo.
test('VERSAO_PERGUNTAS_CONSENTIMENTO acompanha o texto das perguntas (hash fixado)', () => {
  const hash = createHash('sha256').update([TEXTO_ROSTO, TEXTO_IDADE].join('\n')).digest('hex').slice(0, 16);
  assert.equal(hash, 'c9bbb81e48c9c829', 'a pergunta mudou: suba VERSAO_PERGUNTAS_CONSENTIMENTO e o hash');
  assert.equal(VERSAO_PERGUNTAS_CONSENTIMENTO, 'voz-2026-12-12');
  assert.ok(VERSAO_PERGUNTAS_CONSENTIMENTO.length <= 20, 'cabe em Consentimentos_Terceiros.versao');
});

// 12/12 (dono): "tenho 22 anos" já é maior — e a idade fica anotada na prova. O ASR corta o começo
// ("vinte e dois anos" → "dois anos", chamada 204): idade abaixo de 12 é corte, a IA pergunta de novo.
test('idade dita: 22 é maior; "dois anos" (corte do vinte e) é ambígua; 15 é menor', () => {
  for (const f of ['tenho 22 anos', '22', 'vinte e dois', 'eu tenho vinte e dois anos', 'trinta e cinco']) assert.equal(avaliarIdade(f), 'maior', f);
  for (const f of ['dois anos', 'e dois anos', 'tenho dois anos', 'cinco']) assert.equal(avaliarIdade(f), 'ambigua', f);
  for (const f of ['tenho 15 anos', 'dezessete', '12 anos']) assert.equal(avaliarIdade(f), 'menor', f);
});

test('a prova anota a idade dita em anos ("tenho 22" → 22) e nada quando só disse sim', () => {
  const comIdade = conferirConsentimento(conversa('sim', 'tenho vinte e dois anos'), { consentimento_rosto: true, maior_idade: true });
  assert.equal(comIdade.maior_idade, true);
  assert.equal(comIdade.prova.idade_anos, 22);
  const soSim = conferirConsentimento(conversa('sim', 'sim'), { consentimento_rosto: true, maior_idade: true });
  assert.equal(soSim.maior_idade, true);
  assert.equal('idade_anos' in soSim.prova, false);
});

test('"Desculpe, não entendi. Qual a sua idade?" conta como a pergunta da idade', () => {
  const r = idadeNaFala([{ papel: 'ia', texto: 'Desculpe, não entendi. Qual a sua idade?' }, { papel: 'visitante', texto: 'vinte e dois' }]);
  assert.deepEqual(r, { perguntas: 1, resposta: 'vinte e dois', avaliacao: 'maior' });
});

// Revisão 12/12: o aniversário que vem e a idade de outra pessoa não são a idade de hoje.
test('revisão: "faço 18 semana que vem", "quase 18" e dois números (um de cada lado do 18) ficam ambíguos; "sim" sem número com exigeNumero também', () => {
  for (const f of ['Faço 18 anos semana que vem.', 'Vou fazer dezoito.', 'Quase 18.', 'Meu pai tem 45, eu tenho 16.', 'Tenho 17, faço 18 semana que vem.']) {
    assert.equal(avaliarIdade(f), 'ambigua', f);
  }
  for (const f of ['Tenho trinta.', 'Sou maior de idade.', 'Tenho 30, minha mãe tem 60.']) assert.equal(avaliarIdade(f, { exigeNumero: true }), 'maior', f);
  for (const f of ['Isso, sim.', 'Sim.', 'Eu tenho.', 'Tenho sim.', 'Não entendi.']) assert.equal(avaliarIdade(f, { exigeNumero: true }), 'ambigua', f);
  assert.equal(avaliarIdade('Não, tenho 16.', { exigeNumero: true }), 'menor');
});

test('revisão: idade declarada só em primeira pessoa com número; "tenho N" < 18 é menor', () => {
  const av = (f) => avaliarIdadeDeclarada(f);
  for (const [f, anos] of [['Pode, tenho 35 anos.', 35], ['Autorizo, tenho quarenta.', 40], ['Claro, já tenho 60 anos, pode tirar.', 60], ['Vim ver minha mãe, tenho 30 anos.', 30]]) {
    assert.deepEqual(av(f), { avaliacao: 'maior', anos }, f);
  }
  assert.deepEqual(av('Sim, sou maior de idade.'), { avaliacao: 'maior', anos: null });
  for (const f of ['Pode. Tenho 17, faço 18 anos semana que vem.', 'Pode, tenho dezessete, vou fazer dezoito anos.', 'Pode sim, tenho 17, quase 18 anos.', 'Pode. Tenho 16, vim com meu pai, ele tem 45 anos.', 'Pode, não tenho 18 ainda.', 'Sou menor de idade.']) {
    assert.equal(av(f).avaliacao, 'menor', f);
  }
  for (const f of ['Sim, pode. Eu tenho sim.', 'Pode. Faço 18 anos semana que vem.', 'Pode, meu pai tem 45 anos.', 'Pode, tenho 40, vim com meu filho de 15 anos.', 'Pode, tenho 20 minutos só.', 'Pode, moro aqui há 20 anos.', 'Sim, pode, o final do CPF é 488 52.', 'Pode, tenho dois.']) {
    assert.equal(av(f).avaliacao, 'ambigua', f);
  }
});

test('revisão: perguntaDeIdade reconhece as outras frases da pergunta da idade, nunca a confirmação do CPF', () => {
  for (const p of ['Você tem 18 anos ou mais?', 'Você tem mais de 18?', 'Você tem dezoito ou mais?', 'E você é maior de idade?', 'Qual a sua idade?']) assert.equal(perguntaDeIdade(p), true, p);
  for (const p of ['O seu CPF é 529 982 247 18, certo?', 'É o apartamento 18 do bloco B?', 'Você tem 18 anos ou mais.', 'Qual é o seu nome?']) assert.equal(perguntaDeIdade(p), false, p);
});

test('revisão: à pergunta aberta ("Qual a sua idade?", "Quantos anos você tem?") só o número ou "maior de idade" é maior', () => {
  for (const p of ['Desculpe, não entendi. Qual a sua idade? Pode responder começando com eu tenho.', 'Quantos anos você tem?']) {
    for (const f of ['Eu tenho.', 'Tenho sim.', 'Sim.']) {
      const t = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'sim' }, { papel: 'ia', texto: p }, { papel: 'visitante', texto: f }];
      assert.equal(idadeNaFala(t).avaliacao, 'ambigua', `${p} → ${f}`);
      assert.equal(conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }).maior_idade, false, `${p} → ${f}`);
    }
    for (const f of ['Eu tenho 25.', 'Sou maior de idade.']) {
      const t = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'sim' }, { papel: 'ia', texto: p }, { papel: 'visitante', texto: f }];
      assert.equal(idadeNaFala(t).avaliacao, 'maior', `${p} → ${f}`);
      assert.equal(conferirConsentimento(t, { consentimento_rosto: true, maior_idade: true }).maior_idade, true, `${p} → ${f}`);
    }
  }
  // A pergunta de sim ou não continua aceitando o "tenho".
  assert.equal(idadeNaFala(conversa('sim', 'Tenho.')).avaliacao, 'maior');
});
