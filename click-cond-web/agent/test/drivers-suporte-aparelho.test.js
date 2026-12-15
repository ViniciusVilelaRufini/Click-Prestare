'use strict';

/**
 * Suporte remoto (`info`, `relogio_acertar`, `reiniciar`) nas três marcas,
 * contra os aparelhos FALSOS do harness (agent/harness/mock-device.js).
 * Reboot e payloads de hora da Hikvision/Control iD: só a doc (sem bancada).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const dahua = require('../src/drivers/dahua-facial');
const hikvision = require('../src/drivers/hikvision-facial');
const controlid = require('../src/drivers/controlid-facial');
const mock = require('../harness/mock-device');

const { estado } = mock;
let sDahua;
let sHik;
let sCid;
const base = { ip: '127.0.0.1', api_user: mock.USER, api_password: mock.PASS };
let dDahua;
let dHik;
let dCid;

test.before(async () => {
  sDahua = mock.servidorDahua(0, () => {});
  sHik = mock.servidorHik(0, () => {});
  sCid = mock.servidorControlId(0);
  await Promise.all([once(sDahua, 'listening'), once(sHik, 'listening'), once(sCid, 'listening')]);
  dDahua = { ...base, id: 8101, nome: 'Dahua falso', fabricante: 'intelbras', porta: sDahua.address().port };
  dHik = { ...base, id: 8102, nome: 'Hik falso', fabricante: 'hikvision', porta: sHik.address().port };
  dCid = { ...base, id: 8103, nome: 'CID falso', fabricante: 'control_id', porta: sCid.address().port };
});
test.after(async () => {
  await Promise.all([sDahua.fecharAgora(), sHik.fecharAgora(), sCid.fecharAgora()]);
});
test.beforeEach(() => {
  estado.dahua.semVersao = false;
  estado.dahua.relogioDesvioS = 0;
  estado.dahua.reboots = 0;
  estado.dahua.horasGravadas.length = 0;
  estado.dahua.rpc2ExigeSessao = false;
  estado.dahua.semStartFind = false;
  estado.dahua.semRecordFinderUsuarios = false;
  estado.dahua.sessoesAbertas = 0;
  estado.dahua.loginCriaSessaoENega = false;
  estado.dahua.atrasoMs = 0;
  estado.dahua.logouts = 0;
  estado.dahua.usuarios.clear();
  estado.hik.reboots = 0;
  estado.hik.horasGravadas.length = 0;
  estado.cid.reboots = 0;
  estado.cid.horasGravadas.length = 0;
});

const CHAVES_INFO = ['desvio_s', 'firmware', 'hora_aparelho', 'modelo', 'numero_serie'];

// ---------- Dahua / Intelbras ----------

test('dahua info: lê modelo, firmware (antes da vírgula), série e hora', async () => {
  const r = await dahua.executar(dDahua, { type: 'info' });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.dados).sort(), CHAVES_INFO);
  assert.equal(r.dados.modelo, 'SS3530');
  assert.equal(r.dados.firmware, '4.000.0000000.1.R');
  assert.equal(r.dados.numero_serie, '9A0B1C2D3E4F5');
  assert.match(r.dados.hora_aparelho, /^\d{4}-\d\d-\d\dT/);
  assert.ok(Math.abs(r.dados.desvio_s) <= 3, `desvio ${r.dados.desvio_s}`);
});

test('dahua info: firmware/série em formato inesperado → null, sem erro', async () => {
  estado.dahua.semVersao = true;
  const r = await dahua.executar(dDahua, { type: 'info' });
  assert.equal(r.ok, true);
  assert.equal(r.dados.modelo, 'SS3530');
  assert.equal(r.dados.firmware, null);
  assert.equal(r.dados.numero_serie, null);
});

test('dahua relogio_acertar: grava a hora (setCurrentTime) e devolve acertado_para + desvio antes', async () => {
  estado.dahua.relogioDesvioS = 120;
  const r = await dahua.executar(dDahua, { type: 'relogio_acertar' });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.dados).sort(), ['acertado_para', 'desvio_antes_s']);
  assert.ok(!Number.isNaN(Date.parse(r.dados.acertado_para)));
  assert.ok(Math.abs(r.dados.desvio_antes_s - 120) <= 3, `desvio ${r.dados.desvio_antes_s}`);
  assert.equal(estado.dahua.horasGravadas.length, 1);
});

test('dahua reiniciar: chama o reboot uma vez', async () => {
  const r = await dahua.executar(dDahua, { type: 'reiniciar' });
  assert.deepEqual(r, { ok: true, dados: { reiniciando: true } });
  assert.equal(estado.dahua.reboots, 1);
});

test('dahua: senha errada (401) → ok:false com motivo credencial, sem reiniciar', async () => {
  const ruim = { ...dDahua, api_password: 'errada' };
  for (const type of ['info', 'relogio_acertar', 'reiniciar']) {
    const r = await dahua.executar(ruim, { type });
    assert.equal(r.ok, false, type);
    assert.equal(r.motivo, 'credencial', type);
  }
  assert.equal(estado.dahua.reboots, 0);
  assert.equal(estado.dahua.horasGravadas.length, 0);
});

test('dahua: aparelho sem resposta (porta fechada) → ok:false com motivo recusado, não lança', async () => {
  const morto = { ...dDahua, porta: 1 };
  const r = await dahua.executar(morto, { type: 'reiniciar' });
  assert.equal(r.ok, false);
  assert.ok(['recusado', 'sem_resposta'].includes(r.motivo), r.motivo);
});

// ---------- Dahua: diag_listagem (só leitura) ----------

const FORMAS = ['rpc2_sessao', 'cgi_startfind', 'recordfinder'];
const cadastrar = (n) => {
  for (let i = 1; i <= n; i++) estado.dahua.usuarios.set(`morador_${i}`, { UserID: `morador_${i}` });
};

test('dahua diag_listagem: as 3 formas funcionam, total e amostra de até 5 IDs, sessão encerrada', async () => {
  cadastrar(7);
  estado.dahua.rpc2ExigeSessao = true;
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.dados), FORMAS);
  for (const f of FORMAS) {
    assert.equal(r.dados[f].ok, true, `${f}: ${r.dados[f].erro}`);
    assert.equal(r.dados[f].total, 7, f);
    assert.equal(r.dados[f].amostra.length, 5, f);
    assert.equal(r.dados[f].amostra[0], 'morador_1', f);
    assert.equal(r.dados[f].erro, null, f);
  }
  // Não deixa sessão aberta no aparelho (estoura o limite de conexões).
  assert.equal(estado.dahua.logouts, 1);
  assert.equal(estado.dahua.sessoesAbertas, 0);
});

test('dahua diag_listagem: ID com cara de PIN (credencial) sai mascarado na amostra', async () => {
  estado.dahua.usuarios.set('482913', { UserID: '482913' });
  estado.dahua.usuarios.set('morador_1', { UserID: 'morador_1' });
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  assert.equal(r.ok, true);
  for (const f of FORMAS) {
    assert.equal(r.dados[f].ok, true, `${f}: ${r.dados[f].erro}`);
    assert.ok(!r.dados[f].amostra.includes('482913'), f);
    assert.ok(r.dados[f].amostra.includes('cred:****13'), f);
    assert.ok(r.dados[f].amostra.includes('morador_1'), f);
  }
});

test('dahua diag_listagem: é só leitura (nenhuma gravação/remoção no aparelho)', async () => {
  cadastrar(2);
  estado.dahua.requisicoes.length = 0;
  await dahua.executar(dDahua, { type: 'diag_listagem' });
  assert.equal(estado.dahua.usuarios.size, 2);
  assert.equal(estado.dahua.reboots, 0);
  assert.equal(estado.dahua.horasGravadas.length, 0);
  const escrita = estado.dahua.requisicoes.filter((q) => /removeMulti|insertMulti|updateMulti|setConfig|setCurrentTime|reboot|openDoor/.test(q));
  assert.deepEqual(escrita, []);
});

test('dahua diag_listagem: forma que falha vira erro só dela; as outras seguem', async () => {
  cadastrar(3);
  estado.dahua.semStartFind = true;
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  assert.equal(r.ok, true);
  assert.equal(r.dados.cgi_startfind.ok, false);
  assert.equal(r.dados.cgi_startfind.total, null);
  assert.deepEqual(r.dados.cgi_startfind.amostra, []);
  assert.match(r.dados.cgi_startfind.erro, /400/);
  assert.equal(r.dados.rpc2_sessao.ok, true);
  assert.equal(r.dados.recordfinder.ok, true);
});

test('dahua diag_listagem: recordFinder recusado pelo firmware → erro reportado', async () => {
  estado.dahua.semRecordFinderUsuarios = true;
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  assert.equal(r.dados.recordfinder.ok, false);
  assert.ok(r.dados.recordfinder.erro);
  assert.equal(r.dados.rpc2_sessao.ok, true);
});

test('dahua diag_listagem: login RPC2 recusado (senha errada) → forma com erro, sem lançar', async () => {
  const ruim = { ...dDahua, api_password: 'errada' };
  const r = await dahua.executar(ruim, { type: 'diag_listagem' });
  assert.equal(r.ok, true);
  assert.equal(r.dados.rpc2_sessao.ok, false);
  assert.ok(r.dados.rpc2_sessao.erro);
  assert.equal(estado.dahua.sessoesAbertas, 0);
});

test('dahua diag_listagem: etapa 2 do login falha depois de o aparelho criar a sessão → tenta o logout dela', async () => {
  cadastrar(2);
  estado.dahua.loginCriaSessaoENega = true;
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  assert.equal(r.dados.rpc2_sessao.ok, false);
  assert.equal(estado.dahua.logouts, 1);
  assert.equal(estado.dahua.sessoesAbertas, 0);
  assert.equal(r.dados.cgi_startfind.ok, true);
});

test('dahua diag_listagem: aparelho que não responde → termina em até 19 s (cabe nos 20 s do agente)', async () => {
  cadastrar(2);
  estado.dahua.atrasoMs = 12000;
  const t0 = Date.now();
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  const gasto = Date.now() - t0;
  estado.dahua.atrasoMs = 0;
  assert.equal(r.ok, true);
  for (const f of FORMAS) assert.equal(r.dados[f].ok, false, f);
  assert.ok(gasto <= 19000, `levou ${gasto} ms`);
});

test('dahua diag_listagem: aparelho vazio → ok com total 0 e amostra vazia', async () => {
  const r = await dahua.executar(dDahua, { type: 'diag_listagem' });
  for (const f of FORMAS) {
    assert.equal(r.dados[f].ok, true, f);
    assert.equal(r.dados[f].total, 0, f);
    assert.deepEqual(r.dados[f].amostra, [], f);
  }
});

test('dahua listarUsuarios: recordFinder não depende da sessão RPC2 (que derruba o socket neste firmware)', async () => {
  cadastrar(1);
  estado.dahua.rpc2ExigeSessao = true;
  const r = await dahua.executar(dDahua, { type: 'list_users' });
  assert.equal(r.ok, true);
  assert.equal(r.userIds.length, 1);
});

// ---------- Hikvision ----------

test('hikvision info / relogio_acertar / reiniciar', async () => {
  const info = await hikvision.executar(dHik, { type: 'info' });
  assert.equal(info.ok, true);
  assert.deepEqual(Object.keys(info.dados).sort(), CHAVES_INFO);
  assert.equal(info.dados.modelo, 'DS-K1T671M');
  assert.equal(info.dados.firmware, 'V3.7.0');
  assert.match(info.dados.numero_serie, /^DS-K1T671M/);
  assert.ok(Math.abs(info.dados.desvio_s) <= 3);

  const rel = await hikvision.executar(dHik, { type: 'relogio_acertar' });
  assert.equal(rel.ok, true);
  assert.ok(!Number.isNaN(Date.parse(rel.dados.acertado_para)));
  assert.equal(estado.hik.horasGravadas.length, 1);
  assert.match(estado.hik.horasGravadas[0], /<localTime>\d{4}-\d\d-\d\dT[\d:]{8}-03:00<\/localTime>/);

  const rb = await hikvision.executar(dHik, { type: 'reiniciar' });
  assert.deepEqual(rb, { ok: true, dados: { reiniciando: true } });
  assert.equal(estado.hik.reboots, 1);
});

test('hikvision: senha errada → ok:false motivo credencial', async () => {
  const r = await hikvision.executar({ ...dHik, api_password: 'errada' }, { type: 'reiniciar' });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'credencial');
  assert.equal(estado.hik.reboots, 0);
});

// ---------- Control iD ----------

test('control_id info / relogio_acertar / reiniciar', async () => {
  const info = await controlid.executar(dCid, { type: 'info' });
  assert.equal(info.ok, true);
  assert.deepEqual(Object.keys(info.dados).sort(), CHAVES_INFO);
  assert.equal(info.dados.modelo, 'iDFace Max');
  assert.equal(info.dados.firmware, '6.2.1');
  assert.equal(info.dados.numero_serie, 'CID-SN-0001');
  assert.ok(Math.abs(info.dados.desvio_s) <= 3);

  const rel = await controlid.executar(dCid, { type: 'relogio_acertar' });
  assert.equal(rel.ok, true);
  assert.ok(!Number.isNaN(Date.parse(rel.dados.acertado_para)));
  assert.equal(estado.cid.horasGravadas.length, 1);
  assert.deepEqual(Object.keys(estado.cid.horasGravadas[0]).sort(), ['day', 'hour', 'minute', 'month', 'second', 'year']);

  const rb = await controlid.executar(dCid, { type: 'reiniciar' });
  assert.deepEqual(rb, { ok: true, dados: { reiniciando: true } });
  assert.equal(estado.cid.reboots, 1);
});

test('control_id: login recusado (401) → ok:false motivo credencial', async () => {
  const r = await controlid.executar({ ...dCid, api_password: 'errada' }, { type: 'reiniciar' });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'credencial');
  assert.equal(estado.cid.reboots, 0);
});

// ---------- Correções da revisão ----------

test('tagXml: não come o "s" do valor e tira os espaços ao redor', () => {
  const { tagXml } = require('../src/drivers/comum/suporte-aparelho');
  assert.equal(tagXml('<serialNumber>SN123ss</serialNumber>', 'serialNumber'), 'SN123ss');
  assert.equal(tagXml('<serialNumber>  SN123S  </serialNumber>', 'serialNumber'), 'SN123S');
  assert.equal(tagXml('<a></a>', 'a'), null);
});

test('dahua info: firmware separado do build por espaço ("V4.0 build:...")', async () => {
  const antes = estado.dahua.versaoTexto;
  estado.dahua.versaoTexto = 'V4.0.1 build:2023-03-01';
  try {
    const r = await dahua.executar(dDahua, { type: 'info' });
    assert.equal(r.dados.firmware, 'V4.0.1');
  } finally {
    estado.dahua.versaoTexto = antes;
  }
});

test('dahua reiniciar: aparelho derruba o socket ao receber o reboot → sucesso provável', async () => {
  estado.dahua.derrubarNoReboot = true;
  try {
    const r = await dahua.executar(dDahua, { type: 'reiniciar' });
    assert.deepEqual(r, { ok: true, dados: { reiniciando: true, provavel: true } });
    assert.equal(estado.dahua.reboots, 1);
  } finally {
    estado.dahua.derrubarNoReboot = false;
  }
});

test('hikvision reiniciar: aparelho derruba o socket no reboot → sucesso provável', async () => {
  estado.hik.derrubarNoReboot = true;
  try {
    const r = await hikvision.executar(dHik, { type: 'reiniciar' });
    assert.deepEqual(r, { ok: true, dados: { reiniciando: true, provavel: true } });
    assert.equal(estado.hik.reboots, 1);
  } finally {
    estado.hik.derrubarNoReboot = false;
  }
});

test('control_id reiniciar: aparelho derruba o socket no reboot → sucesso provável', async () => {
  estado.cid.derrubarNoReboot = true;
  try {
    const r = await controlid.executar(dCid, { type: 'reiniciar' });
    assert.deepEqual(r, { ok: true, dados: { reiniciando: true, provavel: true } });
    assert.equal(estado.cid.reboots, 1);
  } finally {
    estado.cid.derrubarNoReboot = false;
  }
});

test('reiniciarTolerante: só erro marcado `enviado` vira provável; conexão que nunca abriu, recusado, 401 e 5xx são falha', async () => {
  const { reiniciarTolerante } = require('../src/drivers/comum/suporte-aparelho');
  const erro = (code, msg, extra = {}) => Object.assign(new Error(msg || code), { code, ...extra });
  const falha = async (e) => reiniciarTolerante(async () => { throw e; });
  // Antes do envio: falha, com o motivo.
  assert.equal((await falha(erro('ECONNREFUSED'))).ok, false);
  assert.equal((await falha(erro('ETIMEDOUT'))).motivo, 'sem_resposta');
  assert.equal((await falha(erro('EHOSTUNREACH'))).ok, false);
  assert.equal((await falha(erro(undefined, 'timeout'))).ok, false); // timeout sem `enviado`
  assert.equal((await falha(erro('ECONNRESET'))).ok, false); // reset sem `enviado`
  assert.equal((await falha(erro(undefined, 'login', { statusCode: 401 }))).motivo, 'credencial');
  assert.equal((await reiniciarTolerante(async () => ({ status: 401 }))).motivo, 'credencial');
  assert.equal((await reiniciarTolerante(async () => ({ status: 500 }))).ok, false);
  // Depois do envio.
  for (const e of [erro('ECONNRESET'), erro('EPIPE'), erro(undefined, 'socket hang up'), erro(undefined, 'timeout')]) {
    e.enviado = true;
    assert.deepEqual(await falha(e), { ok: true, dados: { reiniciando: true, provavel: true } });
  }
});

test('lanRequest: marca `enviado` só quando o pedido saiu num socket conectado (timeout de conexão não)', async () => {
  const net = require('node:net');
  const { lanRequest } = require('../src/lib/http');
  // Aceita a conexão e nunca responde → timeout DEPOIS do envio.
  const mudo = net.createServer(() => {});
  await new Promise((r) => mudo.listen(0, '127.0.0.1', r));
  try {
    const dev = { ip: '127.0.0.1', porta: mudo.address().port, fabricante: 'control_id' };
    await assert.rejects(lanRequest(dev, 'POST', '/x', { timeout: 100 }), (e) => e.enviado === true);
  } finally {
    mudo.close();
  }
  // Porta fechada → recusado, sem marca.
  await assert.rejects(lanRequest({ ip: '127.0.0.1', porta: 1, fabricante: 'control_id' }, 'POST', '/x', { timeout: 500 }), (e) => e.enviado !== true);
  // Digest: o 1º pedido (só o desafio) sem marca mesmo que caia.
  const cai = net.createServer((s) => s.destroy());
  await new Promise((r) => cai.listen(0, '127.0.0.1', r));
  try {
    const dev = { ip: '127.0.0.1', porta: cai.address().port, fabricante: 'hikvision', api_user: 'a', api_password: 'b' };
    await assert.rejects(lanRequest(dev, 'PUT', '/x', { timeout: 500 }), (e) => e.enviado !== true);
  } finally {
    cai.close();
  }
});
