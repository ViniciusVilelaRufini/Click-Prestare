import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mascararTexto, mascararArgs, mascararDocumento, mascararNome, resumirResultado, mascararTranscricao } from '../src/ia/mascara.js';
import { criarExecutor } from '../src/ia/ferramentas.js';

// Leva 2, F (auditoria O1/O2): o log mostra o que a IA mandou, sem dado pessoal.

test('mascararTexto: 9+ dígitos (algarismos ou por extenso) somem; unidade e horário ficam', () => {
  assert.equal(mascararTexto('meu CPF é 453.466.488-52, ok'), 'meu CPF é [removido], ok');
  assert.equal(mascararTexto('liga no (17) 99660-8148'), 'liga no [removido]');
  assert.equal(mascararTexto('quatro cinco três quatro meia meia quatro oito oito cinco dois'), '[removido]');
  assert.equal(mascararTexto('quatrocentos e cinquenta e três, quatrocentos e sessenta e seis, quatrocentos e oitenta e oito, cinquenta e dois'), '[removido]');
  assert.equal(mascararTexto('bloco A 106 às 15:30'), 'bloco A 106 às 15:30');
  assert.equal(mascararTexto('apartamento cento e seis do bloco dois'), 'apartamento cento e seis do bloco dois');
  assert.equal(mascararTexto('12345678'), '12345678');
});

test('mascararDocumento: 3 primeiros e 2 últimos; mascararNome: primeiro nome + inicial do último', () => {
  assert.equal(mascararDocumento('529.982.247-25'), '529******25');
  assert.equal(mascararDocumento('MG 12.345.678'), 'MG1*****78');
  assert.equal(mascararDocumento('1234'), '****');
  assert.equal(mascararNome('Vinicius Vilela Rufini'), 'Vinicius R.');
  assert.equal(mascararNome('  Ana  '), 'Ana');
  assert.equal(mascararNome('maria de souza'), 'maria S.');
});

test('mascararArgs: nome, documento e textos livres mascarados; enums e booleanos inteiros', () => {
  assert.deepEqual(
    mascararArgs({ nome: 'Vinicius Vilela Rufini', documento: '529.982.247-25', documento_tipo: 'cpf', motivo: 'visita, meu zap 17 99660 8148', tipo: 'visita', consentimento_rosto: true, empresa: 'Reformas JK' }),
    { nome: 'Vinicius R.', documento: '529******25', documento_tipo: 'cpf', motivo: 'visita, meu zap [removido]', tipo: 'visita', consentimento_rosto: true, empresa: 'Reformas JK' },
  );
  assert.deepEqual(mascararArgs({ nome_visitante: 'Ana Lima', texto: 'bloco A 106' }), { nome_visitante: 'Ana L.', texto: 'bloco A 106' });
  assert.deepEqual(mascararArgs(null), {});
  // identificar_unidade pelo nome do morador (bancada 29/11): o nome do morador também é mascarado.
  assert.deepEqual(mascararArgs({ nome_morador: 'Joaquim da Silva Pereira' }), { nome_morador: 'Joaquim P.' });
});

test('resumirResultado: textos cortados e mascarados', () => {
  assert.equal(resumirResultado({ ok: false, motivo: 'documento_invalido' }), '{"ok":false,"motivo":"documento_invalido"}');
  assert.equal(resumirResultado({ resposta: 'x'.repeat(200) }).length < 120, true);
});

test('executor: cada ferramenta vai ao log com args mascarados e o resultado resumido', async () => {
  const linhas = [];
  const log = { info: (m) => linhas.push(m), warn: (m) => linhas.push(m), error() {} };
  const api = { async iaPedido() { return { ok: false, motivo: 'documento_invalido' }; }, async iaEsperado() { throw Object.assign(new Error('x'), { status: 503 }); } };
  const ex = criarExecutor({ api, idChamada: 42, log });
  await ex('avisar_morador', { nome: 'Vinicius Vilela Rufini', motivo: 'visita', tipo: 'visita', documento: '529.982.247-25', documento_tipo: 'cpf', consentimento_rosto: false });
  await ex('esperados_hoje', { nome_visitante: 'Vinicius Vilela Rufini', documento: '52998224725' });
  assert.equal(
    linhas[0],
    '[ia 42] ferramenta avisar_morador args={"nome":"Vinicius R.","motivo":"visita","tipo":"visita","documento":"529******25","documento_tipo":"cpf","consentimento_rosto":false} → {"ok":false,"motivo":"documento_invalido"}',
  );
  assert.match(linhas[1], /^\[ia 42\] ferramenta esperados_hoje args=\{"nome_visitante":"Vinicius R\.","documento":"529\*{6}25"\} → indisponível/);
  for (const l of linhas) {
    assert.doesNotMatch(l, /Vilela|Rufini|982/);
  }
});

// Revisão final 29/11, M2: o CPF ditado em pedaços, uma fala por pausa do ASR.
test('mascararTranscricao: depois da pergunta do documento, sequências de 3+ dígitos saem de cada fala; fora dela, só 9+', () => {
  const falas = [
    { papel: 'ia', texto: 'Para qual apartamento?', t_s: 1 },
    { papel: 'visitante', texto: 'cento e seis, bloco 2', t_s: 2 },
    { papel: 'ia', texto: 'Qual é o seu CPF?', t_s: 3 },
    { papel: 'visitante', texto: 'quatro cinco três', t_s: 4 },
    { papel: 'visitante', texto: 'quatro meia meia', t_s: 5 },
    { papel: 'visitante', texto: '488', t_s: 6 },
    { papel: 'visitante', texto: 'cinco dois', t_s: 7 },
    { papel: 'ia', texto: 'Confirmando: quatro cinco três', t_s: 8 },
    { papel: 'ia', texto: 'quatro meia meia, quatro oito oito, cinco dois. Certo?', t_s: 9 },
    { papel: 'visitante', texto: 'não, é 489 no fim', t_s: 10 },
    { papel: 'ia', texto: 'Obrigada. Você autoriza cadastrar o seu rosto?', t_s: 11 },
    { papel: 'visitante', texto: 'sim, moro no 302 antigo', t_s: 12 },
  ];
  assert.deepEqual(mascararTranscricao(falas).map((f) => f.texto), [
    'Para qual apartamento?',
    'cento e seis, bloco 2',
    'Qual é o seu CPF?',
    '[removido]',
    '[removido]',
    '[removido]',
    // Falas seguidas do visitante somam 11 dígitos: o pedaço de 2 sai junto (11/12).
    '[removido]',
    'Confirmando: [removido]',
    '[removido]. Certo?',
    'não, é [removido] no fim',
    'Obrigada. Você autoriza cadastrar o seu rosto?',
    'sim, moro no 302 antigo',
  ]);
  assert.deepEqual(mascararTranscricao(falas)[3], { papel: 'visitante', texto: '[removido]', t_s: 4 });
});

test('mascararTranscricao: [sistema] não fecha a janela; RG também abre; sem pergunta do documento é o mascararTexto de sempre', () => {
  const t = mascararTranscricao([
    { papel: 'ia', texto: 'Pode me dizer o número do seu RG?', t_s: 1 },
    { papel: 'sistema', texto: 'aviso', t_s: 2 },
    { papel: 'visitante', texto: 'doze três quatro cinco', t_s: 3 },
  ]);
  assert.equal(t[2].texto, '[removido]');
  const sem = [{ papel: 'visitante', texto: 'é o 106, o número é 17 99660 8148', t_s: 1 }];
  assert.deepEqual(mascararTranscricao(sem).map((f) => f.texto), ['é o 106, o número é [removido]']);
  // 12/12 (revisão da integração): "telefone" agora abre a janela; os 3+ dígitos da mesma fala saem junto
  // (o custo aceito: a unidade dita na fala do telefone some da transcrição, nunca o telefone fica).
  const comTelefone = [{ papel: 'visitante', texto: 'é o 106, telefone 17 99660 8148', t_s: 1 }];
  assert.deepEqual(mascararTranscricao(comTelefone).map((f) => f.texto), ['é o [removido], telefone [removido]']);
  assert.deepEqual(mascararTranscricao(null), []);
});

// Vazamento de 11/12 (chamadas 34 e 230 de produção): o "Pode dizer" fechava a janela antes do CPF,
// e o visitante que dita o documento sem a IA pedir não abria a janela.
const textos = (falas) => mascararTranscricao(falas.map(([papel, texto], i) => ({ papel, texto, t_s: i }))).map((f) => f.texto);

test('mascararTranscricao (chamada 34): o convite "Pode dizer" não fecha a janela; o CPF em 8 + 2 dígitos sai inteiro', () => {
  assert.deepEqual(
    textos([
      ['ia', 'Você gostaria de informar o seu documento?'],
      ['visitante', 'posso falar sim.'],
      ['ia', 'Pode dizer, por favor.'],
      ['visitante', 'cinco três quatro meia meia quatro oito oito'],
      ['visitante', 'cinco dois'],
    ]),
    ['Você gostaria de informar o seu documento?', 'posso falar sim.', 'Pode dizer, por favor.', '[removido]', '[removido]'],
  );
  // Outros convites também não fecham: "Estou ouvindo", "Sim, por favor", "Pode continuar".
  assert.deepEqual(
    textos([
      ['ia', 'Qual é o seu CPF?'],
      ['ia', 'Estou ouvindo.'],
      ['visitante', 'quatro cinco três'],
      ['ia', 'Sim, por favor. Pode continuar.'],
      ['visitante', 'quatro meia meia'],
    ]),
    ['Qual é o seu CPF?', 'Estou ouvindo.', '[removido]', 'Sim, por favor. Pode continuar.', '[removido]'],
  );
});

test('mascararTranscricao (chamada 230): o visitante que fala do CPF sem a IA pedir abre a janela; o começo ditado sai junto com o resto', () => {
  const t = textos([
    ['ia', 'Para qual apartamento?'],
    ['visitante', 'seis. meu nome é vinícius villela ruffini, meu cpf é quatro cinco'],
    ['visitante', 'três quatro meia meia quatro oito oito cinco dois'],
  ]);
  // O "seis." (fim da resposta da unidade) é outra sequência e fica; o "quatro cinco" emenda no resto.
  assert.deepEqual(t, ['Para qual apartamento?', 'seis. meu nome é vinícius villela ruffini, meu cpf é [removido]', '[removido]']);
  // A própria fala do visitante já sai com o limite da janela (3+ dígitos).
  assert.deepEqual(textos([['visitante', 'meu RG é doze três quatro'], ['ia', 'Certo.'], ['visitante', 'cinco seis sete']]), [
    'meu RG é [removido]',
    'Certo.',
    '[removido]',
  ]);
});

test('mascararTranscricao: caso feliz — CPF em pedaços, a IA confirma em grupos, o visitante confirma e a janela fecha no assunto seguinte', () => {
  assert.deepEqual(
    textos([
      ['ia', 'Qual o número do seu CPF?'],
      ['visitante', 'quatro cinco três'],
      ['visitante', 'quatro meia meia'],
      ['visitante', 'quatro oito oito'],
      ['visitante', 'cinco dois'],
      ['ia', 'O seu CPF é quatro cinco três, quatro meia meia, quatro oito oito, cinco dois, certo?'],
      ['visitante', 'isso'],
      ['ia', 'Obrigada. Qual o motivo da visita?'],
      ['visitante', 'visita no apartamento 302, chego às 15:30'],
    ]),
    [
      'Qual o número do seu CPF?',
      '[removido]',
      '[removido]',
      '[removido]',
      '[removido]',
      'O seu CPF é [removido], certo?',
      'isso',
      'Obrigada. Qual o motivo da visita?',
      'visita no apartamento 302, chego às 15:30',
    ],
  );
  // A IA repetindo em grupos, em falas separadas, também sai.
  assert.deepEqual(
    textos([
      ['ia', 'Qual é o seu CPF?'],
      ['visitante', 'quatro cinco três quatro meia meia quatro oito oito cinco dois'],
      ['ia', 'Confirmando: quatro cinco três'],
      ['ia', 'quatro meia meia, quatro oito oito, cinco dois. Certo?'],
    ]),
    ['Qual é o seu CPF?', '[removido]', 'Confirmando: [removido]', '[removido]. Certo?'],
  );
});

test('mascararTranscricao: fora da janela, unidade, bloco e idade ficam (falas seguidas do visitante com poucos dígitos)', () => {
  assert.deepEqual(
    textos([
      ['ia', 'Para qual apartamento?'],
      ['visitante', 'cento e seis'],
      ['visitante', 'bloco a apartamento cento e seis'],
      ['ia', 'Qual a sua idade?'],
      ['visitante', 'tenho vinte e dois'],
    ]),
    ['Para qual apartamento?', 'cento e seis', 'bloco a apartamento cento e seis', 'Qual a sua idade?', 'tenho vinte e dois'],
  );
});

test('mascararTranscricao: telefone ditado — numa fala só ou em falas seguidas do visitante (só [sistema] no meio), soma 9+ e sai tudo, mesmo sem janela', () => {
  assert.deepEqual(textos([['visitante', 'meu telefone é dezessete nove nove seis seis zero oito um quatro oito']]), [
    'meu telefone é [removido]',
  ]);
  assert.deepEqual(
    textos([
      ['visitante', 'meu telefone é dezessete nove nove'],
      ['sistema', 'aviso'],
      ['visitante', 'seis seis zero oito'],
      ['visitante', 'um quatro oito'],
      ['ia', 'Obrigada. Vou avisar o morador do 106.'],
    ]),
    // 12/12 (revisão da integração): "telefone" abre a janela; a fala da IA com 3+ dígitos logo depois
    // conta como a confirmação e sai também (a janela fecha na fala seguinte).
    ['meu telefone é [removido]', 'aviso', '[removido]', '[removido]', 'Obrigada. Vou avisar o morador do [removido].'],
  );
});

// 12/12 (revisão da integração): a janela só abria com cpf/rg/cnh/documento/identidade. Telefone ditado em
// pausas, com uma fala curta da IA no meio, ficava inteiro na transcrição (30 dias): a soma entre falas só
// junta falas SEGUIDAS do visitante. Agora telefone, celular, whatsapp e zap também abrem a janela.
test('mascararTranscricao: telefone/celular/whatsapp/zap abrem a janela — o número ditado em pausas com a IA no meio sai', () => {
  assert.deepEqual(
    textos([
      ['visitante', 'meu celular é 17'],
      ['ia', 'Ok, pode falar.'],
      ['visitante', '99660'],
      ['ia', 'Entendi, continue.'],
      ['visitante', '8148'],
    ]),
    ['meu celular é 17', 'Ok, pode falar.', '[removido]', 'Entendi, continue.', '[removido]'],
  );
  for (const palavra of ['telefone', 'WhatsApp', 'zap']) {
    const saida = textos([
      ['visitante', `o meu ${palavra} é dezessete`],
      ['ia', 'Pode dizer.'],
      ['visitante', 'nove nove seis seis zero'],
      ['ia', 'Certo, continue.'],
      ['visitante', 'oito um quatro oito'],
    ]);
    assert.deepEqual([saida[2], saida[4]], ['[removido]', '[removido]'], palavra);
  }
});

// PIN do convite (14/12, spec 2026-12-14-ia-convite-pin): nunca em claro no log nem na transcrição guardada.
test('pin_convite nos argumentos sai todo mascarado', () => {
  assert.deepEqual(mascararArgs({ pin_convite: '451233', nome: 'Vinicius Vilela' }), { pin_convite: '******', nome: 'Vinicius V.' });
});

test('a pergunta do PIN abre a janela: os números ditos saem da transcrição', () => {
  const falas = mascararTranscricao([
    { papel: 'ia', texto: 'Você tem o PIN do convite? Se tiver, diga os seis números.' },
    { papel: 'visitante', texto: 'tenho, é 451' },
    { papel: 'visitante', texto: '233' },
  ]);
  assert.ok(!/451|233/.test(falas.map((f) => f.texto).join(' ')), JSON.stringify(falas));
});

// Revisão final 14/12 (I6 e minor 14): o PIN ditado aos pedaços some; a dica do QR Code não apaga números.
test('PIN ditado um número por fala: nenhum dígito do visitante fica', () => {
  const falas = mascararTranscricao([
    { papel: 'ia', texto: 'Você tem o PIN do convite? Se tiver, diga os seis números.' },
    ...['4', '5', '1', '2', '3', '3'].map((t) => ({ papel: 'visitante', texto: t })),
  ]);
  assert.ok(!/\d/.test(falas.slice(1).map((f) => f.texto).join(' ')), JSON.stringify(falas));
});

test('PIN dito sem a pergunta ("meu código é ...") também some', () => {
  const falas = mascararTranscricao([{ papel: 'visitante', texto: 'meu código é 451233' }]);
  assert.doesNotMatch(falas[0].texto, /451233/);
});

test('a dica do QR Code ou PIN no leitor não abre a janela: o número do apartamento fica', () => {
  const falas = mascararTranscricao([
    { papel: 'ia', texto: 'Enquanto isso, se tiver o QR Code ou o PIN do convite, pode usar no leitor.' },
    { papel: 'visitante', texto: 'É no apartamento 101.' },
  ]);
  assert.match(falas[1].texto, /101/);
});
