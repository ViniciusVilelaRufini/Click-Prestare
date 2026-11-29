import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mascararTexto, mascararArgs, mascararDocumento, mascararNome, resumirResultado } from '../src/ia/mascara.js';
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
