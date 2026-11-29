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
    'cinco dois',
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
  const sem = [{ papel: 'visitante', texto: 'é o 106, telefone 17 99660 8148', t_s: 1 }];
  assert.deepEqual(mascararTranscricao(sem).map((f) => f.texto), ['é o 106, telefone [removido]']);
  assert.deepEqual(mascararTranscricao(null), []);
});
