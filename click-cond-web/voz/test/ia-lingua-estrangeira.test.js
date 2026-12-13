import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarLingua, ehNomeDoVisitante, identificar, negouPortugues, NOMES_BRASIL, pareceLinguaEstrangeira, nomeEstrangeiro } from '../src/ia/lingua-estrangeira.js';
import { createRequire } from 'node:module';

test('inglês do sintético 42 marca', () => {
  assert.equal(pareceLinguaEstrangeira(['and good evening i am here to visit', 'my friend in block a apartment one oh six']), true);
  assert.equal(pareceLinguaEstrangeira(['and good evening i am here to visit', 'my friend in block a apartment one oh six', 'my name is john miller', 'yes']), true);
});

test('uma fala só nunca marca (01/12: 2 falas seguidas); um marcador só também não', () => {
  assert.equal(pareceLinguaEstrangeira(['Hello, I am here to visit my friend']), false);
  assert.equal(avaliarLingua(['Hello, I am here to visit my friend']).decisao, 'duvida');
  assert.equal(pareceLinguaEstrangeira(['hello']), false);
  assert.equal(pareceLinguaEstrangeira(['yes']), false);
  assert.equal(pareceLinguaEstrangeira(['yes', 'no']), false);
});

test('espanhol marca', () => {
  assert.equal(pareceLinguaEstrangeira(['Buenas noches, vengo a visitar a mi amigo', 'me llamo Carlos Pérez']), true);
  // palavras soltas são fracas: 2 fracas sem uma forte ficam na dúvida
  assert.equal(pareceLinguaEstrangeira(['hola', 'gracias']), false);
  assert.equal(avaliarLingua(['hola', 'gracias']).decisao, 'duvida');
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

test('01/12: a fala da IA não é evidência de língua (só ajuda a achar o nome repetido)', () => {
  // espanhol misturado com pt: a fala em pt zera a sequência; a IA em espanhol não desempata mais
  assert.equal(pareceLinguaEstrangeira(['buenas noches', 'minha amiga do bloco']), false);
  assert.equal(pareceLinguaEstrangeira(['buenas noches', 'minha amiga do bloco'], ['Hola. Para qué unidad es? Gracias.']), false);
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
  // "yes" é empréstimo solto: uma fala estrangeira só → dúvida (a IA pergunta se fala português)
  assert.equal(pareceLinguaEstrangeira(['hi my name is john', 'yes'], ['Hello John, which apartment?']), false);
  assert.equal(avaliarLingua(['hi my name is john', 'yes'], ['Hello John, which apartment?']).decisao, 'duvida');
  assert.equal(pareceLinguaEstrangeira(['hi my name is john', 'no, i do not speak portuguese'], ['Hello John. Do you speak Portuguese?']), true);
});

test('M11 revisão: o "I" maiúsculo da IA em inglês não vira palavra de nome', () => {
  // "I" no meio da frase da IA não pode apagar o "i" de "i am" do visitante
  assert.equal(pareceLinguaEstrangeira(['I am Carlos, here to visit my friend', 'apartment 106 please'], ['Thank you Carlos, I will call the resident.']), true);
  assert.equal(pareceLinguaEstrangeira(['yes I am here to visit', 'apartment 106, I am waiting'], ['Okay, I will call apartment 106.']), true);
  // "i am" e "apartment" sozinhos são fracos: dúvida, não troca
  assert.equal(avaliarLingua(['I am Carlos', 'apartment 106'], ['Thank you Carlos, I will call the resident.']).decisao, 'duvida');
});

// ------------------------------------------------------------------ 01/12: detector inteligente
// Pedido do dono: o mais inteligente possível, sem nunca confundir brasileiro com sobrenome
// estrangeiro. Dicionário de nomes (IBGE + TSE), nomes do condomínio, identificador estatístico (eld)
// e 2 falas seguidas.

const lerDicionario = () => createRequire(import.meta.url)('../src/ia/dados/nomes-brasil.json');

test('dicionário: ≥ 1.500 prenomes e ≥ 2.000 sobrenomes, com fonte, e os de origem estrangeira', () => {
  const d = lerDicionario();
  assert.ok(d.prenomes.length >= 1500, `prenomes ${d.prenomes.length}`);
  assert.ok(d.sobrenomes.length >= 2000, `sobrenomes ${d.sobrenomes.length}`);
  assert.ok(d.fontes.some((f) => /IBGE/.test(f)) && d.fontes.some((f) => /TSE/.test(f)));
  for (const w of ['dias', 'del', 'rossi', 'schmidt', 'yamamoto', 'haddad', 'oliveira', 'da', 'de', 'dos', 'van', 'von', 'nero', 'tanaka', 'muller']) {
    assert.ok(NOMES_BRASIL.has(w), w);
  }
  // palavras de função do inglês/espanhol nunca valem como nome
  for (const w of ['la', 'el', 'los', 'my', 'the', 'soy', 'hola', 'will', 'may']) assert.ok(!NOMES_BRASIL.has(w), w);
});

test('identificar: inglês e espanhol com confiança; texto curto não decide', () => {
  assert.deepEqual(identificar('i am here to visit my friend'), { lingua: 'en', confiavel: true });
  assert.deepEqual(identificar('vengo a visitar a mi amigo'), { lingua: 'es', confiavel: true });
  assert.equal(identificar('tenho uma entrega para o cento e seis').lingua, 'pt');
  assert.deepEqual(identificar('ok'), { lingua: null, confiavel: false });
  assert.deepEqual(identificar('i am'), { lingua: null, confiavel: false });
});

test('brasileiros com sobrenome estrangeiro, sem a IA repetir o nome, nunca marcam nem ficam em dúvida', () => {
  const casos = [
    ['Pedro Dias'],
    ['Pedro Dias', 'Pedro Dias'],
    ['Rafael Del Nero', 'Rafael Del Nero', 'isso'],
    ['Hiro Yamamoto', 'Hiro Yamamoto'],
    ['Ana Schmidt', 'Ana Schmidt'],
    ['Hans Schmidt', 'Hans Schmidt', 'trezentos e dois bloco dê'],
    ['meu nome é Giuseppe Rossi', 'Giuseppe Rossi'],
    ['Yuki Tanaka Nakamura', 'Abdala Haddad Salomão', 'Klaus Müller Weber'],
    ['Wellington Washington', 'Kelly Christine Johnson'],
    ['John Miller', 'John Miller', 'cento e seis'],
    ['Lucas Van Der Berg', 'Maria Von Kruger'],
  ];
  for (const falas of casos) assert.equal(avaliarLingua(falas).decisao, 'portugues', falas.join(' / '));
});

test('empréstimos soltos (ok, delivery, please, bye, iFood) não contam', () => {
  const casos = [
    ['ok', 'delivery do iFood', 'ok please', 'bye'],
    ['hello', 'yes', 'ok', 'bye', 'thank you'],
    ['Pedro Dias', 'delivery', 'ok'],
    ['Lucas Rossi delivery', 'ok bye'],
    ['delivery', 'delivery do rappi pro cento e seis', 'ok obrigado'],
  ];
  for (const falas of casos) assert.equal(avaliarLingua(falas).decisao, 'portugues', falas.join(' / '));
});

test('nomes do condomínio (conhecidos) também saem do texto', () => {
  // sobrenome raro, fora do dicionário, com cara de inglês: sem o contexto fica na dúvida (nunca troca)
  const falas = ['Whitworth Thornberry', 'Whitworth Thornberry'];
  assert.equal(avaliarLingua(falas).decisao, 'duvida');
  assert.equal(pareceLinguaEstrangeira(falas), false);
  assert.equal(avaliarLingua(falas, [], { conhecidos: ['whitworth', 'thornberry'] }).decisao, 'portugues');
  // acento e caixa do token não importam; token inválido é ignorado
  assert.equal(avaliarLingua(falas, [], { conhecidos: ['Whitworth', 'THORNBERRY', null, 3] }).decisao, 'portugues');
  // palavra protegida não vira nome nem pelo condomínio
  assert.equal(pareceLinguaEstrangeira(['hello my name is', 'i am here to visit my friend'], [], { conhecidos: ['my', 'friend'] }), true);
});

test('2 falas seguidas: fala em português no meio zera; fala neutra no meio não', () => {
  assert.equal(avaliarLingua(['hello good evening', 'boa noite, vim visitar meu amigo', 'apartment one oh six please']).decisao, 'duvida');
  assert.equal(avaliarLingua(['hello good evening', '106', 'apartment one oh six please']).decisao, 'estrangeiro');
  // português vence no total: mais falas em pt que estrangeiras não marca
  assert.equal(avaliarLingua(['sim', 'isso', 'boa noite', 'hello good evening', 'i am here to visit my friend']).decisao, 'duvida');
});

test('estrangeiro de verdade: idioma devolvido', () => {
  const en = avaliarLingua(['Hi, good evening. I am here to visit my friend', 'block A, apartment one oh six', 'my name is John Miller']);
  assert.deepEqual([en.decisao, en.idioma], ['estrangeiro', 'en']);
  const es = avaliarLingua(['Hola, buenas noches. Vengo a visitar a mi amiga', 'me llamo Lucía Fernández']);
  assert.deepEqual([es.decisao, es.idioma], ['estrangeiro', 'es']);
  const nao = avaliarLingua(['no, english', 'sorry, i do not speak portuguese']);
  assert.deepEqual([nao.decisao, nao.idioma], ['estrangeiro', 'en']);
});

test('avaliarLingua: entradas inválidas são português', () => {
  for (const x of [null, undefined, [], [null, 3], 'texto']) assert.equal(avaliarLingua(x).decisao, 'portugues');
});

test('sintético 41: nome dito com "llamo" colado no número ("seisme llamo") e ehNomeDoVisitante', () => {
  assert.equal(nomeEstrangeiro(['bloque a cento seisme llamo lucia fernandez']), 'lucia fernandez');
  const falas = ['olá buenas noches', 'vengo a visitar a minha amiga del bloque a cento seisme llamo lucia fernandez'];
  assert.equal(ehNomeDoVisitante('lucia fernandez', falas), true);
  assert.equal(ehNomeDoVisitante('Lúcia Fernández', falas), true);
  assert.equal(ehNomeDoVisitante('lucia', falas), true);
  assert.equal(ehNomeDoVisitante('Maria Souza', falas), false);
  assert.equal(ehNomeDoVisitante('lucia', ['bloque a']), false);
  assert.equal(ehNomeDoVisitante('', falas), false);
});

// ------------------------------------------------------------------ desencontros (12/12)
// À pergunta "Você fala português?", "não", "não falo", "só um pouco" e "no" dizem que a pessoa NÃO
// fala; o "sí" do espanhol chega escrito "sim" e, com o resto da fala em espanhol, não é português.

const conversaLingua = (resposta, pergunta = 'Você fala português?') => [
  { papel: 'visitante', texto: 'Hola, buenas tardes.' },
  { papel: 'ia', texto: pergunta },
  { papel: 'visitante', texto: resposta },
];

test('desencontros: fala só de negação ("Não.", "No, no.") não é voto de português', () => {
  for (const r of ['Não.', 'Não, não.', 'No.', 'No, sorry.']) {
    assert.notEqual(avaliarLingua(['Hola, buenas tardes.', r]).decisao, 'portugues', r);
  }
  // sem evidência estrangeira, "não" continua sem marcar nada
  assert.equal(avaliarLingua(['não', 'não']).decisao, 'portugues');
});

test('desencontros: "sim" (o "sí" do ASR) com o resto da fala em espanhol não conta como português', () => {
  for (const r of ['Sim, un poquito.', 'Sim, sim, un poco.']) {
    assert.equal(avaliarLingua(['Hola, buenas tardes.', r]).decisao, 'estrangeiro', r);
  }
  // o gaúcho e o "sim" sozinho à pergunta da língua continuam português (o design: o sim tira a dúvida)
  assert.equal(avaliarLingua(['Buenas tardes, tchê.', 'Sim.']).decisao, 'portugues');
  assert.equal(avaliarLingua(['Hola, buenas tardes.', 'Sim.', 'Lucía Fernández.', 'Sim, bloco A cento e seis.']).decisao, 'portugues');
});

test('desencontros: negouPortugues lê a resposta à pergunta da língua pelo sentido', () => {
  for (const r of ['Não.', 'No.', 'No, no.', 'Não falo.', 'Não, não falo.', 'Só um pouco.', 'Um pouco.', 'Sim, um pouquinho.', 'Sim, un poquito.', 'Mais ou menos.', 'No, sorry.', 'Un poco.', 'A little.', 'Not really.', 'Falo pouco.']) {
    assert.equal(negouPortugues(conversaLingua(r)), true, r);
  }
  assert.equal(negouPortugues(conversaLingua('No.', 'Do you speak Portuguese? / Você fala português?')), true);
  assert.equal(negouPortugues(conversaLingua('No.', '¿Habla portugués?')), true);
  for (const r of ['Sim.', 'Sí.', 'Claro.', 'Falo.', 'Falo sim.', 'Não entendi.', 'Como?', 'Uai, claro que sim.', 'Não, sou brasileiro.', 'Sim, sim.']) {
    assert.equal(negouPortugues(conversaLingua(r)), false, r);
  }
  // só a resposta à pergunta da língua: o "Não." a "Tem convite?" não é sobre a língua
  assert.equal(negouPortugues(conversaLingua('Não.', 'Você tem convite?')), false);
  assert.equal(negouPortugues(conversaLingua('Não.', 'Você fala português? Tem convite?')), false);
  assert.equal(negouPortugues([...conversaLingua('Sim.'), { papel: 'ia', texto: 'Tem convite?' }, { papel: 'visitante', texto: 'Não.' }]), false);
  for (const x of [null, [], [{ papel: 'ia', texto: 'Você fala português?' }]]) assert.equal(negouPortugues(x), false);
});

test('nome#12: nomeEstrangeiro prefere "me llamo"/"my name is" e não pega "soy de X" nem "I am from X"', () => {
  assert.equal(nomeEstrangeiro(['Soy de Argentina, me llamo Juan Pérez.']), 'juan perez');
  assert.equal(nomeEstrangeiro(['Hola, soy de Argentina', 'me llamo Juan Pérez']), 'juan perez');
  assert.equal(nomeEstrangeiro(['Soy amigo de Pedro', 'me llamo Juan']), 'juan');
  assert.equal(nomeEstrangeiro(['Soy la hermana de María', 'me llamo Lucía']), 'lucia');
  assert.equal(nomeEstrangeiro(['I am from Canada, my name is John.']), 'john');
  assert.equal(nomeEstrangeiro(['I am visiting my friend John', 'My name is Kevin']), 'kevin');
  assert.equal(nomeEstrangeiro(['Soy de Chile, mi nombre es Ana.']), 'ana');
  assert.equal(nomeEstrangeiro(["I'm John Smith"]), 'john smith');
  assert.equal(nomeEstrangeiro(['soy juan y vengo a ver a mi amigo']), 'juan');
  for (const f of ['Soy el novio de Ana', 'soy argentino', 'soy de Buenos Aires', 'I am visiting my friend John', 'Sorry, I do not speak Portuguese. I am here to visit my friend.']) {
    assert.equal(nomeEstrangeiro([f]), null, f);
  }
  for (const [f, n] of [['Soy Adriana', 'adriana'], ['Soy Cristina', 'cristina'], ['Soy Teresa', 'teresa'], ['Soy Germán', 'german'], ['I am Sterling', 'sterling'], ['I am Christian', 'christian']]) {
    assert.equal(nomeEstrangeiro([f]), n, f);
  }
  assert.equal(ehNomeDoVisitante('Juan Pérez', ['Hola, soy de Argentina', 'me llamo Juan Pérez']), true);
});

test('integração: "pouco" e "mais ou menos" no meio de outra coisa, com o "falo", não negam o português', () => {
  for (const r of ['Falo, tô com pouco tempo.', 'Falo, pode falar um pouco mais alto?', 'Falo, é que a ligação tá ruim, tô ouvindo pouco.', 'Falo, moço, mais ou menos o que você precisa?', 'Nem um pouco estrangeiro, falo.']) {
    assert.equal(negouPortugues(conversaLingua(r)), false, r);
  }
  for (const r of ['Só um pouco.', 'Falo pouco.', 'Sim, um pouquinho.', 'Mais ou menos, moça.', 'A little bit.']) assert.equal(negouPortugues(conversaLingua(r)), true, r);
});
