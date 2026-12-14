import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { conferirConsentimento, perguntaDeVolta, respostaSim, idadeDita, avaliarIdade, idadeNaFala, rostoNaFala, VERSAO_PERGUNTAS_CONSENTIMENTO } from '../src/ia/consentimento.js';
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
  for (const t of ['não', 'pode sem foto', 'sem foto pode', 'melhor não', 'agora não', 'uhum não', 'aham, sem foto', 'tanto faz', 'tá', 'pode sem foto, sem problema', 'não sei', '', 'deixa', 'nem pensar', 'prefiro sem']) {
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
  for (const fala of ['pode sem foto', 'tá', 'pode sem foto, sem problema', null]) {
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
  assert.equal(hash, '827316ad1a7db128', 'a pergunta mudou: suba VERSAO_PERGUNTAS_CONSENTIMENTO e o hash');
  assert.equal(VERSAO_PERGUNTAS_CONSENTIMENTO, 'voz-2026-12-12b');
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

// ------------------------------------------------------------------ desencontros (12/12)
// Varredura dos desencontros entre a resposta natural do visitante e o que a conferência aceita.
// Pedido de repetição não é sim nem não; sim idiomático é sim; idade dita vence a negação idiomática.

const so = (p, fala) => [{ papel: 'ia', texto: p }, { papel: 'visitante', texto: fala }];
const tudo = { consentimento_rosto: true, maior_idade: true };

test('desencontros: pedido de repetição ("pode repetir?", "sim?", "o quê?", "não entendi") não é sim nem não ao rosto', () => {
  for (const f of ['Pode repetir?', 'Pode repetir, moça?', 'Pode falar de novo?', 'Pode explicar?', 'Pode me explicar o que é isso?', 'Pode falar mais alto?', 'Pode o quê?', 'Sim?', 'O quê?', 'Como?', 'Não entendi.', 'Desculpa, não ouvi.', 'Não sei, pra que serve?', 'Não entendi, pode repetir?', 'Como assim?', 'Pra que serve?']) {
    assert.equal(respostaSim(f), false, f);
    assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'ambigua', f);
  }
  // o sim de verdade continua sim, mesmo com "pode falar" ou "o que precisar" junto
  for (const f of ['Pode.', 'Pode sim.', 'Pode, sim.', 'Pode cadastrar.', 'Sim, pode falar com o morador.', 'Pode repetir? Ah, entendi, sim, pode.', 'Sim, pode, o que precisar.']) {
    assert.equal(respostaSim(f), true, f);
  }
  // "Não entendi, mas pode" fica na dúvida (pergunta de novo); "Não, o que é isso?" continua não
  assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, 'Não entendi, mas pode.')).avaliacao, 'ambigua');
  assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, 'Não, o que é isso?')).avaliacao, 'nao');
});

test('desencontros: depois da pergunta de volta, a IA repete com outras palavras (ou explica) e vale a resposta seguinte', () => {
  const casos = [
    ['Não entendi.', 'É para você entrar pelo reconhecimento facial nas próximas vezes. Você autoriza?'],
    ['Desculpa, não ouvi.', 'Posso cadastrar o seu rosto no reconhecimento facial?'],
    ['Não sei, pra que serve?', 'É para você entrar pelo reconhecimento facial nas próximas vezes.'],
    ['Pode repetir?', 'Você permite cadastrar o seu rosto?'],
  ];
  for (const [deVolta, ia] of casos) {
    const t = [...so(PERGUNTA_ROSTO, deVolta), { papel: 'ia', texto: ia }, { papel: 'visitante', texto: 'Ah, então pode, sim.' }];
    const r = rostoNaFala(t);
    assert.equal(r.avaliacao, 'sim', deVolta);
    assert.equal(r.resposta, 'Ah, então pode, sim.', deVolta);
    assert.equal(r.perguntas, 1, `${deVolta}: a repetição pedida não gasta a pergunta`);
  }
  // explicação em duas falas (sem "?" e depois a pergunta curta)
  const duas = [...so(PERGUNTA_ROSTO, 'O quê?'), { papel: 'ia', texto: 'É o cadastro do rosto para o reconhecimento facial.' }, { papel: 'ia', texto: 'Você autoriza?' }, { papel: 'visitante', texto: 'Sim.' }];
  assert.equal(rostoNaFala(duas).avaliacao, 'sim');
  // depois de "pode repetir?", a resposta à pergunta repetida é a que vale — e é ela que vai na prova
  const prova = [...so(PERGUNTA_ROSTO, 'Pode repetir?'), { papel: 'ia', texto: 'Posso cadastrar o seu rosto no reconhecimento facial do condomínio? Sim ou não?' }, { papel: 'visitante', texto: 'Tá bom.' }, { papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'Tenho.' }];
  const c = conferirConsentimento(prova, tudo);
  assert.equal(c.consentimento_rosto, false, '"Tá bom" não é sim claro, e "Pode repetir?" nunca é a prova');
  assert.notEqual(c.prova.rosto, 'Pode repetir?');
  const nao = [...so(PERGUNTA_ROSTO, 'Pode repetir?'), { papel: 'ia', texto: 'Posso cadastrar o seu rosto?' }, { papel: 'visitante', texto: 'Não.' }];
  assert.equal(rostoNaFala(nao).avaliacao, 'nao');
  // a IA mudou de assunto (desistiu do rosto): o "pode ser rapidinho" do motivo não é o sim
  const outro = [...so(PERGUNTA_ROSTO, 'Pra que serve?'), { papel: 'ia', texto: 'Tudo bem, sem o reconhecimento facial. Qual o motivo da visita?' }, { papel: 'visitante', texto: 'Vim consertar o ar, pode ser rapidinho.' }];
  assert.equal(rostoNaFala(outro).avaliacao, 'ambigua');
});

test('desencontros: sim idiomático ao rosto ("sem problema", "não tem problema", "sem dúvida", "com certeza", "lógico", "beleza", "pode ser") é sim', () => {
  for (const f of ['Sem problema.', 'Sem problemas, moça.', 'Sem problema nenhum.', 'Não tem problema.', 'Não tem problema não.', 'Tem problema não.', 'Problema nenhum.', 'Não me importo.', 'Por que não?', 'Sem dúvida.', 'Com certeza.', 'Lógico.', 'Óbvio.', 'Positivo.', 'Aceito.', 'Concordo.', 'Beleza.', 'Pode sim.', 'Pode ser.', 'Sim, sem problema.', 'Pode, não tem problema.', 'Claro, sem problema nenhum.', 'Autorizo sim, sem dúvida.', 'Ahã.', 'Hum hum.']) {
    assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'sim', f);
    assert.equal(respostaSim(f), true, f);
  }
  // a recusa continua recusa; o sim com "sem foto" continua dúvida
  for (const f of ['Não.', 'Não, sem foto.', 'Prefiro sem.', 'Nem pensar.', 'Não aceito.', 'Com certeza não.', 'Lógico que não.', 'Sem foto, sem problema.', 'Melhor não.']) {
    assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'nao', f);
  }
  for (const f of ['Pode sem foto.', 'Suave, mano.', 'Tá.', 'Tudo bem.', 'Tranquilo.']) {
    assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'ambigua', f);
  }
});

test('desencontros: idade dita vence a negação idiomática ("sem dúvida", "não sou menor, não", "tenho 40, nem parece")', () => {
  for (const f of ['Sem dúvida.', 'Tenho, sem dúvida.', 'Sim, sem dúvida nenhuma.', 'Não sou menor, não.', 'Não sou de menor não.', 'Tenho 40, nem parece, né?', 'Nem me fala, tenho 70.', 'Deixa eu ver... tenho 34.', 'Tenho 25, não sou de menor não.', 'Dezessete, não, vinte e sete.', 'Trinta... não, trinta e um.', 'Claro, não sou menor.', 'Não sou mais criança.', 'Tenho sim, pode tirar sem problema.', 'Tenho, como não.']) {
    assert.equal(avaliarIdade(f), 'maior', f);
  }
  for (const f of ['Não.', 'Não tenho.', 'Tenho não.', 'Não tenho 18.', 'Ainda não tenho dezoito.', 'Sem dúvida que não.', 'Não, tenho dezesseis.', 'Não, sou menor.', 'Tenho menos de 18.', 'Tenho 17, não 18.']) {
    assert.equal(avaliarIdade(f), 'menor', f);
  }
  // sem pontuação, "não sou criança" pode ser "não, sou criança": pede o número
  for (const f of ['Não sou criança.', 'Não sou de menor.']) assert.equal(avaliarIdade(f), 'ambigua', f);
  // a correção vale também na prova
  const c = conferirConsentimento(conversa('sim', 'Dezessete, não, vinte e sete.'), tudo);
  assert.equal(c.maior_idade, true);
  assert.equal(c.prova.idade_anos, 27);
});

test('desencontros: "quase 18", "vou fazer 18", "faço 18 mês que vem" são menor; "faço N" de adulto segue maior', () => {
  for (const f of ['Quase 18.', 'Vou fazer 18 em março.', 'Faço dezoito mês que vem.', 'Faço 18 semana que vem.', 'Tô quase fazendo 18.', 'Tenho quase 18.', 'Quase dezoito.', 'Mês que vem faço 18.', 'Vou completar 18 em janeiro.', 'Dezoito mês que vem.', 'Daqui a dois meses faço dezoito.']) {
    assert.equal(avaliarIdade(f), 'menor', f);
  }
  for (const f of ['Tenho 18.', 'Dezoito.', 'Fiz 18 mês passado.', 'Já fiz 18.', 'Completei 18.', 'Tenho 22, faço 23 em março.', 'Quase 40.', 'Faço 30 mês que vem.', 'Quase 19.', 'Tenho 18, faço 19 em março.', 'Tenho sim, faço 25 semana que vem.', 'Faço 18 hoje.']) {
    assert.equal(avaliarIdade(f), 'maior', f);
  }
  const c = conferirConsentimento(conversa('Pode sim.', 'Faço 18 semana que vem.'), tudo);
  assert.equal(c.maior_idade, false);
  assert.equal(c.prova.idade_anos, undefined);
});

test('desencontros: idade com enchimento, vocativo ou reclamação ("já falei que tenho", "tenho sim, obrigado") é maior', () => {
  for (const f of ['Já falei que tenho.', 'Eu disse que sim, moça.', 'Tenho sim, obrigado.', 'Tenho, mano.', 'Sou de maior, parceiro.', 'Ah, tenho.', 'Olha, tenho sim.', 'Então, tenho.', 'Hum, tenho sim.', 'Um, tenho.', 'Ahã, tenho.', 'Tenho, por quê?', 'Tenho sim, viu.', 'Tenho sim, faz tempo.', 'Sim, minha filha.', 'Sim, dona.', 'Tenho sim, meu filho.', 'Suave, tenho.', 'Exato.', 'Correto.']) {
    assert.equal(avaliarIdade(f), 'maior', f);
  }
  for (const f of ['tenho six seven', 'Acho que sim.', 'Sei lá.', 'Faz tempo.', 'Tudo bem.', 'Mais ou menos.', 'Não entendi.', 'Como?', 'Não ouvi, pode repetir?', 'Quantos?', 'Um.', 'Dois anos.']) {
    assert.equal(avaliarIdade(f), 'ambigua', f);
  }
});

test('desencontros: "Maior." e "Bem mais" (a resposta a "18 anos ou mais?") são maior; "Menos." é menor', () => {
  for (const f of ['Maior.', 'Bem mais, minha filha.', 'Muito mais, moça.', 'Maior, maior.', 'Tenho mais.', 'Mais de dezoito.']) assert.equal(avaliarIdade(f), 'maior', f);
  // revisão do resgate da cauda: "Mais." / "Ou mais." sozinhos são o eco do fim da pergunta — a IA pergunta de novo
  for (const f of ['Mais.', 'mais', 'Ou mais.', 'Mais, mais.']) assert.equal(avaliarIdade(f), 'ambigua', f);
  for (const f of ['Menos.', 'Tenho menos.']) assert.equal(avaliarIdade(f), 'menor', f);
});

test('desencontros: a pergunta da idade repetida a pedido ("Como?") não gasta a repetição; outra frase da pergunta conta', () => {
  const t = [...so(PERGUNTA_IDADE, 'Como?'), { papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'Tenho, por quê?' }];
  assert.deepEqual(idadeNaFala(t), { perguntas: 1, resposta: 'Tenho, por quê?', avaliacao: 'maior' });
  const ambigua = [...so(PERGUNTA_IDADE, 'Como?'), { papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'Ah, tá bom.' }];
  assert.equal(idadeNaFala(ambigua).perguntas, 1, 'ainda cabe a repetição do agente');
  const deNovo = [...so(PERGUNTA_IDADE, 'Não entendi.'), { papel: 'ia', texto: 'Você tem mais de dezoito?' }, { papel: 'visitante', texto: 'Tenho, 35.' }];
  assert.equal(idadeNaFala(deNovo).avaliacao, 'maior');
  for (const p of ['Você tem mais de 18?', 'Você tem dezoito ou mais?', 'Você é maior?']) {
    assert.deepEqual(idadeNaFala(so(p, 'Tenho trinta.')), { perguntas: 1, resposta: 'Tenho trinta.', avaliacao: 'maior' }, p);
  }
});

test('desencontros: a idade dita junto do sim ao rosto ("Pode, tenho 35 anos") vale, sem perguntar de novo', () => {
  for (const f of ['Pode, tenho 35 anos.', 'Sim, sou maior de idade.', 'Autorizo, tenho 40.', 'Pode sim, sou de maior.', 'Claro, já tenho 60 anos.']) {
    const t = so(PERGUNTA_ROSTO, f);
    assert.equal(rostoNaFala(t).avaliacao, 'sim', f);
    assert.deepEqual(idadeNaFala(t), { perguntas: 0, resposta: f, avaliacao: 'maior' }, f);
    const c = conferirConsentimento(t, tudo);
    assert.deepEqual([c.consentimento_rosto, c.maior_idade, c.prova.rosto, c.prova.idade], [true, true, f, f], f);
  }
  assert.equal(conferirConsentimento(so(PERGUNTA_ROSTO, 'Pode, tenho 35 anos.'), tudo).prova.idade_anos, 35);
  // menor dito junto do sim: menor (sem foto), sem perguntar de novo
  assert.equal(idadeNaFala(so(PERGUNTA_ROSTO, 'Pode, tenho 16.')).avaliacao, 'menor');
  // só o sim, sem idade: a idade ainda é perguntada
  assert.deepEqual(idadeNaFala(so(PERGUNTA_ROSTO, 'Pode.')), { perguntas: 0, resposta: null, avaliacao: 'ambigua' });
  // número que não é idade (unidade, bloco) e o "menor" de outra pessoa não decidem a idade: ela é perguntada
  for (const f of ['Pode, é pro apartamento 12.', 'Pode, vim no 15.', 'Sim, bloco 2, apto 14.', 'Pode, mas o meu filho é menor.']) {
    assert.deepEqual(idadeNaFala(so(PERGUNTA_ROSTO, f)), { perguntas: 0, resposta: null, avaliacao: 'ambigua' }, f);
  }
  // a resposta à pergunta da idade, quando houve, vence a do rosto
  const depois = [...so(PERGUNTA_ROSTO, 'Pode, tenho 35.'), { papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'Tenho dezessete.' }];
  assert.equal(idadeNaFala(depois).avaliacao, 'menor');
});

test('desencontros: idadeNaFala marca o corte ("dois anos") e reconhece a repetição "começando com eu tenho"', () => {
  assert.deepEqual(idadeNaFala(so(PERGUNTA_IDADE, 'dois anos')), { perguntas: 1, resposta: 'dois anos', avaliacao: 'ambigua', corte: true });
  assert.equal(idadeNaFala(so(PERGUNTA_IDADE, 'Tenho six seven.')).corte, undefined);
  const repetida = [...so(PERGUNTA_IDADE, 'dois anos'), { papel: 'ia', texto: 'Desculpe, não ouvi o começo. Pode repetir a sua idade começando com eu tenho?' }, { papel: 'visitante', texto: 'nho vinte e dois anos' }];
  assert.deepEqual(idadeNaFala(repetida), { perguntas: 2, resposta: 'nho vinte e dois anos', avaliacao: 'maior' });
});

// ------------------------------------------------------------------ revisão dos desencontros (12/12)

test('revisão: pergunta seguida de recusa ("Por quê? Não autorizo.", "Como? Não.") não é o "por que não"/"como não" do sim', () => {
  for (const f of ['Por quê? Não autorizo.', 'Por quê? Não quero.', 'Como? Não.', 'Por que? Não precisa.', 'Porque não quero', 'Por que não posso só falar meu nome?', 'Tem problema não tirar?', 'Hum… hum, sei lá']) {
    assert.equal(respostaSim(f), false, f);
    assert.notEqual(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'sim', f);
  }
  // a recusa não vira prova LGPD do consentimento
  const t = [...so(PERGUNTA_ROSTO, 'Por quê? Não autorizo.'), { papel: 'ia', texto: PERGUNTA_IDADE }, { papel: 'visitante', texto: 'Tenho 30' }];
  const c = conferirConsentimento(t, tudo);
  assert.deepEqual([c.consentimento_rosto, c.prova.rosto], [false, null]);
  // o sim idiomático continua sim quando o "não" fecha a frase
  for (const f of ['Por que não?', 'Por que não, né?', 'Ué, por que não? Pode tirar.', 'Como não!', 'Tem problema não.', 'Tem problema nenhum, pode tirar.', 'Não tem problema não.', 'Hum hum.']) {
    assert.equal(respostaSim(f), true, f);
  }
  // dúvida não é sim nem recusa: a IA pergunta de novo
  for (const f of ['Não sei.', 'Sei lá.', 'Talvez.', 'Hum… hum, sei lá', 'Pode, sei lá.']) {
    assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'ambigua', f);
  }
});

test('revisão: "É." e "É, moça." (a confirmação) não são pergunta de volta; "É?", "Como?", "Que?" e "Oi?" são', () => {
  for (const f of ['É.', 'É, moça.', 'É', 'Como.', 'Que.', 'Oi.']) assert.equal(perguntaDeVolta(f), false, f);
  for (const f of ['É?', 'Como?', 'Que?', 'Oi?', 'Hã?', 'Hein?', 'O quê?', 'Como assim?', 'Pode repetir?', 'Sim?']) assert.equal(perguntaDeVolta(f), true, f);
});

test('revisão: a correção da idade só vale com a idade logo depois do "não" — a idade de outra pessoa não vira a dele', () => {
  for (const f of ['Tenho 17. Não, quem vai entrar é meu pai, ele tem 45.', 'Dezessete. Não, mas minha mãe tem quarenta.', 'Dezessete, não, meu irmão tem vinte.', 'Tenho 16, não, ela tem 30.']) {
    assert.equal(avaliarIdade(f), 'menor', f);
    const c = conferirConsentimento(conversa('Pode.', f), tudo);
    assert.deepEqual([c.maior_idade, c.prova.idade_anos], [false, undefined], f);
  }
  for (const f of ['Dezessete, não, vinte e sete.', 'Dezessete, não, eu tenho vinte e sete.', 'Dezessete, quer dizer, vinte e sete.', 'Dezessete, na verdade tenho vinte e sete.', 'Trinta... não, trinta e um.', 'Dezessete, não, moça, vinte e sete.']) {
    assert.equal(avaliarIdade(f), 'maior', f);
  }
});

test('revisão: só a idade de quem responde no sim ao rosto dispensa a pergunta — "minha mãe tem 40 anos", "há 20 anos", "com 20 caixas" não', () => {
  for (const f of ['Pode, minha mãe tem 40 anos, ela que vai subir.', 'Pode, conheço ele há 20 anos.', 'Sim, vim com 20 caixas.', 'Sim, tenho 20 caixas pra entregar.', 'Pode, ele tem 40 e eu tenho 16.']) {
    const t = so(PERGUNTA_ROSTO, f);
    assert.deepEqual(idadeNaFala(t), { perguntas: 0, resposta: null, avaliacao: 'ambigua' }, f);
    const c = conferirConsentimento(t, tudo);
    assert.deepEqual([c.maior_idade, c.prova.idade, c.prova.idade_anos], [false, null, undefined], f);
  }
  for (const f of ['Pode, tenho vinte e cinco anos.', 'Pode, tô com 40.', 'Sim, tenho quase 40.', 'Pode, eu tenho 35 anos, sim.']) {
    assert.equal(idadeNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'maior', f);
  }
  // a pergunta da idade feita e ainda sem resposta: vale a resposta a ela, não a fala do rosto
  const semResposta = [...so(PERGUNTA_ROSTO, 'Pode, tenho 35 anos.'), { papel: 'ia', texto: PERGUNTA_IDADE }];
  assert.deepEqual(idadeNaFala(semResposta), { perguntas: 1, resposta: null, avaliacao: 'ambigua' });
  assert.equal(conferirConsentimento(semResposta, tudo).maior_idade, false);
});

test('revisão: depois da pergunta de volta ao rosto, a pergunta da idade (mesmo falando do facial) fecha a resposta', () => {
  const t = [...so(PERGUNTA_ROSTO, 'Como?'), { papel: 'ia', texto: 'Para o reconhecimento facial, você tem 18 anos ou mais?' }, { papel: 'visitante', texto: 'Sim' }];
  assert.notEqual(rostoNaFala(t).avaliacao, 'sim', 'o sim à idade não é o sim ao rosto');
  const c = conferirConsentimento(t, tudo);
  assert.deepEqual([c.consentimento_rosto, c.prova.rosto], [false, null]);
  // e o contrário: depois da pergunta de volta à idade, a pergunta do rosto (falando de maior) fecha a da idade
  const i = [...so(PERGUNTA_IDADE, 'Como?'), { papel: 'ia', texto: 'Para maiores de idade: você autoriza cadastrar o seu rosto no reconhecimento facial?' }, { papel: 'visitante', texto: 'Sim' }];
  assert.notEqual(idadeNaFala(i).avaliacao, 'maior', 'o sim ao rosto não é a maioridade');
  // a repetição da própria pergunta continua valendo
  const r = [...so(PERGUNTA_ROSTO, 'Como?'), { papel: 'ia', texto: 'Posso cadastrar o seu rosto no reconhecimento facial?' }, { papel: 'visitante', texto: 'Sim' }];
  assert.equal(rostoNaFala(r).avaliacao, 'sim');
});

// Revisão 12/12 (d-conversa), unida à conferência da d-conf (uma regra só, em consentimento.js).
test('revisão: aniversário que vem e idade de outra pessoa não dão maior; "sim" sem número com exigeNumero é ambígua', () => {
  for (const f of ['Faço 18 anos semana que vem.', 'Vou fazer dezoito.', 'Quase 18.', 'Tenho 17, faço 18 semana que vem.']) {
    assert.equal(avaliarIdade(f), 'menor', f);
  }
  // duas idades sem correção, uma de cada lado do 18: não se sabe de quem é a primeira
  for (const f of ['Meu pai tem 45, eu tenho 16.', 'Tenho 40, vim com meu filho de 15 anos.']) assert.equal(avaliarIdade(f), 'ambigua', f);
  for (const f of ['Tenho trinta.', 'Sou maior de idade.', 'Tenho 30, minha mãe tem 60.']) assert.equal(avaliarIdade(f, { exigeNumero: true }), 'maior', f);
  for (const f of ['Isso, sim.', 'Sim.', 'Eu tenho.', 'Tenho sim.', 'Não entendi.']) assert.equal(avaliarIdade(f, { exigeNumero: true }), 'ambigua', f);
  assert.equal(avaliarIdade('Não, tenho 16.', { exigeNumero: true }), 'menor');
});

test('revisão: a idade dita no sim ao rosto só em primeira pessoa com número; "tenho N" < 18 é menor', () => {
  const idade = (f) => idadeNaFala(so(PERGUNTA_ROSTO, f)).avaliacao;
  for (const [f, anos] of [['Pode, tenho 35 anos.', 35], ['Autorizo, tenho quarenta.', 40], ['Claro, já tenho 60 anos, pode tirar.', 60]]) {
    assert.equal(idade(f), 'maior', f);
    assert.equal(conferirConsentimento(so(PERGUNTA_ROSTO, f), tudo).prova.idade_anos, anos, f);
  }
  assert.equal(idade('Sim, sou maior de idade.'), 'maior');
  for (const f of ['Pode. Tenho 17, faço 18 anos semana que vem.', 'Pode, tenho dezessete, vou fazer dezoito anos.', 'Pode sim, tenho 17, quase 18 anos.', 'Pode. Tenho 16, vim com meu pai, ele tem 45 anos.', 'Pode, não tenho 18 ainda.', 'Sou menor de idade.', 'Pode. Faço 18 anos semana que vem.']) {
    assert.equal(idade(f), 'menor', f);
  }
  // sem a idade de quem responde (ou com a de outra pessoa junto): a IA pergunta a idade
  for (const f of ['Sim, pode. Eu tenho sim.', 'Pode, meu pai tem 45 anos.', 'Pode, tenho 40, vim com meu filho de 15 anos.', 'Pode, tenho 20 minutos só.', 'Pode, moro aqui há 20 anos.', 'Sim, pode, o final do CPF é 488 52.', 'Pode, tenho dois.', 'Vim ver minha mãe, tenho 30 anos.']) {
    assert.equal(idade(f), 'ambigua', f);
  }
});

test('revisão: as outras frases da pergunta da idade contam; a confirmação do CPF ou do apartamento com 18 não', () => {
  for (const p of ['Você tem 18 anos ou mais?', 'Você tem mais de 18?', 'Você tem dezoito ou mais?', 'E você é maior de idade?', 'Qual a sua idade?']) assert.equal(idadeNaFala(so(p, 'Tenho trinta.')).perguntas, 1, p);
  for (const p of ['O seu CPF é 529 982 247 18, certo?', 'É o apartamento 18 do bloco B?', 'Qual é o seu nome?']) assert.equal(idadeNaFala(so(p, 'Isso.')).perguntas, 0, p);
});

test('revisão: à pergunta aberta ("Qual a sua idade?", "Quantos anos você tem?", a repetição "começando com eu tenho") só o número ou "maior de idade" é maior', () => {
  for (const p of ['Desculpe, não entendi. Qual a sua idade? Pode responder começando com eu tenho.', 'Quantos anos você tem?', 'Desculpe, não ouvi o começo. Pode repetir a sua idade começando com eu tenho?']) {
    for (const f of ['Eu tenho.', 'Tenho sim.', 'Sim.']) {
      const t = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'sim' }, { papel: 'ia', texto: p }, { papel: 'visitante', texto: f }];
      assert.equal(idadeNaFala(t).avaliacao, 'ambigua', `${p} → ${f}`);
      assert.equal(conferirConsentimento(t, tudo).maior_idade, false, `${p} → ${f}`);
    }
    for (const f of ['Eu tenho 25.', 'Sou maior de idade.']) {
      const t = [{ papel: 'ia', texto: PERGUNTA_ROSTO }, { papel: 'visitante', texto: 'sim' }, { papel: 'ia', texto: p }, { papel: 'visitante', texto: f }];
      assert.equal(idadeNaFala(t).avaliacao, 'maior', `${p} → ${f}`);
      assert.equal(conferirConsentimento(t, tudo).maior_idade, true, `${p} → ${f}`);
    }
  }
  // A pergunta de sim ou não continua aceitando o "tenho".
  assert.equal(idadeNaFala(conversa('sim', 'Tenho.')).avaliacao, 'maior');
});

test('integração: a negação depois do número ("Dezoito não, moça.", "Tenho 18 não.") é menor e não leva o rosto', () => {
  const negadas = ['Dezoito não, moça.', 'Não, 18 não.', 'Tenho 18 não.', 'Tenho dezoito anos não.', 'Mais de 18 não.', 'Pode repetir? Tenho 18 não.'];
  for (const f of negadas) {
    assert.equal(avaliarIdade(f), 'menor', f);
    const c = conferirConsentimento(conversa('Sim.', f), tudo);
    assert.equal(c.maior_idade, false, f);
    assert.equal(c.prova.idade_anos, undefined, f);
  }
  // acima de 18 negado não decide (a IA pergunta); a correção para outra idade e o "não" que não fecha a frase seguem
  assert.equal(avaliarIdade('Quarenta não, moça.'), 'ambigua');
  for (const f of ['Dezoito não, vinte e oito.', 'Tenho 40 anos, não tenho problema com isso.', 'Dezessete, não, vinte e sete.']) assert.equal(avaliarIdade(f), 'maior', f);
  assert.equal(avaliarIdade('Tenho 17, não 18.'), 'menor');
});

test('integração: "18 daqui a pouco", "em março", "esse ano", "só em janeiro" e "vou pra 18" ainda são 17', () => {
  for (const f of ['Dezoito daqui a pouco.', 'Dezoito em março.', 'Dezoito esse ano.', 'Dezoito só em janeiro.', 'Vou pra 18.', 'Tô indo pra 18.', 'Vou ter 18 no fim do ano.']) {
    assert.equal(avaliarIdade(f), 'menor', f);
    assert.equal(conferirConsentimento(conversa('Sim.', f), tudo).maior_idade, false, f);
  }
  for (const f of ['Fiz 18 em março.', 'Completei 18 esse ano.', 'Tenho 30, faço 31 em março.']) assert.equal(avaliarIdade(f), 'maior', f);
});

test('integração: "porque não" sem a interrogação é dúvida; "por que não?" segue sim', () => {
  for (const f of ['Porque não.', 'Porque não', 'Ah, porque não.']) {
    assert.equal(respostaSim(f), false, f);
    assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'ambigua', f);
  }
  for (const f of ['Por que não?', 'Por que não, né?', 'Ué, por que não? Pode tirar.']) assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'sim', f);
  assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, 'Porque não quero.')).avaliacao, 'nao');
});

test('integração: a hesitação ao rosto é dúvida como na idade; "num pode" e "pode esquecer" não são sim', () => {
  for (const f of ['Acho que sim.', 'Pode ser que sim.', 'Eu acho.', 'Sei não.', 'Pode deixar.', 'Pode esquecer.', 'Num pode.', 'Pode... acho que pode.']) {
    assert.equal(respostaSim(f), false, f);
    assert.notEqual(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'sim', f);
    assert.equal(conferirConsentimento(conversa(f, 'Tenho 30.'), tudo).consentimento_rosto, false, f);
  }
  for (const f of ['Acho que sim.', 'Pode ser que sim.', 'Eu acho.', 'Sei não.', 'Pode deixar.']) assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'ambigua', f);
  for (const f of ['Acho que não.', 'Num quero.', 'Esquece.']) assert.equal(rostoNaFala(so(PERGUNTA_ROSTO, f)).avaliacao, 'nao', f);
  for (const f of ['Sim.', 'Pode.', 'Pode sim.', 'Pode ser.', 'Claro.']) assert.equal(respostaSim(f), true, f);
});

// Ciclos 14/12 (item 12): a mesma idade abaixo do corte dita duas vezes (a 2ª depois do "começando com eu tenho")
// é a idade de verdade — uma criança —, não corte do ASR; sem 3ª pergunta.
const REPETE_IDADE = { papel: 'ia', texto: 'Desculpe, não ouvi o começo. Pode repetir a sua idade começando com eu tenho?' };
test('ciclos 14/12 item 12: mesma idade < 12 dita duas vezes vale como menor', () => {
  const t = (segunda) => [...so(PERGUNTA_IDADE, 'oito anos'), REPETE_IDADE, { papel: 'visitante', texto: segunda }];
  assert.equal(idadeNaFala(t('eu tenho oito anos')).avaliacao, 'menor');
  assert.equal(idadeNaFala(t('eu tenho oito anos')).corte, undefined);
  assert.equal(idadeNaFala(t('eu tenho vinte e oito')).avaliacao, 'maior');
  const dois = idadeNaFala([...so(PERGUNTA_IDADE, 'dois anos'), REPETE_IDADE, { papel: 'visitante', texto: 'dois' }]);
  assert.equal(dois.avaliacao, 'ambigua');
  assert.equal(dois.corte, true);
  assert.equal(idadeNaFala(t('eu tenho cinco anos')).avaliacao, 'ambigua'); // idades diferentes: segue corte
});
