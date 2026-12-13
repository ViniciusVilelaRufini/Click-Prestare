'use strict';

/**
 * A1 (auditoria 11/12): a varredura de fantasmas no Hikvision e no Control iD
 * filtra a listagem pelo NOSSO_EXTERNAL_ID. Sem `pessoa` no padrão, o rosto
 * `pessoa_N` (visitante/prestador da modelagem nova) que sumiu do banco
 * ficava no aparelho para sempre. Aqui, contra aparelhos FALSOS (127.0.0.1),
 * reproduzimos a varredura como a nuvem a faz: list_users → tira quem está
 * no banco → remove_users do resto — e conferimos que o `pessoa_N` sumido é
 * apagado e o usuário do instalador não.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { NOSSO_EXTERNAL_ID } = require('../src/drivers/comum/fantasmas');
const hikvision = require('../src/drivers/hikvision-facial');
const controlid = require('../src/drivers/controlid-facial');

function servidor(handler) {
  return new Promise((resolve) => {
    const chamadas = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let corpo = null;
        try {
          corpo = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          /* sem corpo JSON */
        }
        const caminho = req.url.split('?')[0];
        chamadas.push({ method: req.method, caminho, corpo });
        const r = handler(caminho, corpo) || { status: 404, json: {} };
        res.writeHead(r.status || 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(r.json ?? {}));
      });
    });
    server.listen(0, '127.0.0.1', () =>
      resolve({ chamadas, port: server.address().port, fechar: () => new Promise((r) => server.close(r)) }),
    );
  });
}

/** O que a nuvem faz no tickFantasmas: tudo que o aparelho lista e o banco não tem. */
async function varrer(driver, device, idsNoBanco) {
  const lista = await driver.executar(device, { type: 'list_users' });
  assert.equal(lista.ok, true, lista.error);
  const fantasmas = lista.userIds.filter((id) => !idsNoBanco.has(id));
  if (fantasmas.length > 0) {
    const r = await driver.executar(device, { type: 'remove_users', faceIds: fantasmas });
    assert.equal(r.ok, true, r.error);
  }
  return { listados: lista.userIds, fantasmas };
}

test('NOSSO_EXTERNAL_ID reconhece pessoa_N (modelagem nova) e continua recusando o que não é nosso', () => {
  assert.equal(NOSSO_EXTERNAL_ID.test('pessoa_10'), true);
  assert.equal(NOSSO_EXTERNAL_ID.test('pessoa_'), false);
  assert.equal(NOSSO_EXTERNAL_ID.test('pessoa_abc'), false);
  assert.equal(NOSSO_EXTERNAL_ID.test('admin'), false);
});

test('NOSSO_EXTERNAL_ID do agente é o mesmo da API (facial-device-client.service.ts)', () => {
  const api = fs.readFileSync(
    path.join(__dirname, '..', '..', 'apps', 'api', 'src', 'app', 'facial', 'facial-device-client.service.ts'),
    'utf8',
  );
  const m = api.match(/const NOSSO_EXTERNAL_ID = \/(.+)\/;/);
  assert.ok(m, 'NOSSO_EXTERNAL_ID não encontrado na API');
  const prefixos = (fonte) => fonte.match(/\^\((.+)\)_/)[1].split('|').sort();
  assert.deepEqual(prefixos(NOSSO_EXTERNAL_ID.source), prefixos(m[1]));
});

test('Hikvision: varredura remove pessoa_N sumido do banco e não toca no admin do instalador', async () => {
  const usuarios = [
    { employeeNo: 'admin' },
    { employeeNo: 'morador_1' },
    { employeeNo: 'pessoa_7' }, // ainda no banco
    { employeeNo: 'pessoa_8' }, // sumiu do banco
  ];
  const srv = await servidor((caminho) => {
    if (caminho === '/ISAPI/AccessControl/UserInfo/Search') {
      return { json: { UserInfoSearch: { UserInfo: usuarios, responseStatusStrg: 'OK' } } };
    }
    if (caminho === '/ISAPI/AccessControl/UserInfo/Delete') return { json: { statusCode: 1 } };
    if (caminho === '/ISAPI/Intelligent/FDLib/FDSetUp') return { json: {} };
    return null;
  });
  try {
    const device = { id: 9801, nome: 'Falso Hik', fabricante: 'hikvision', ip: '127.0.0.1', porta: srv.port, api_user: 'admin', api_password: 'x' };
    const { listados, fantasmas } = await varrer(hikvision, device, new Set(['morador_1', 'pessoa_7']));
    assert.deepEqual(listados, ['morador_1', 'pessoa_7', 'pessoa_8']);
    assert.deepEqual(fantasmas, ['pessoa_8']);
    const apagados = srv.chamadas
      .filter((c) => c.caminho === '/ISAPI/AccessControl/UserInfo/Delete')
      .flatMap((c) => c.corpo.UserInfoDelCond.EmployeeNoList.map((e) => e.employeeNo));
    assert.deepEqual(apagados, ['pessoa_8']);
  } finally {
    await srv.fechar();
  }
});

test('Control iD: varredura remove o usuário de matrícula pessoa_N sumido do banco e não toca no admin', async () => {
  const usuarios = [
    { id: 1, registration: 'admin' },
    { id: 2, registration: 'morador_1' },
    { id: 3, registration: 'pessoa_8' }, // sumiu do banco
  ];
  const srv = await servidor((caminho) => {
    if (caminho === '/login.fcgi') return { json: { session: 's1' } };
    if (caminho === '/load_objects.fcgi') return { json: { users: usuarios } };
    if (caminho === '/destroy_objects.fcgi') return { json: { changes: 1 } };
    return null;
  });
  try {
    const device = { id: 9802, nome: 'Falso Control iD', fabricante: 'control_id', ip: '127.0.0.1', porta: srv.port };
    // No Control iD a varredura trabalha com o id interno do aparelho.
    const { listados, fantasmas } = await varrer(controlid, device, new Set(['2']));
    assert.deepEqual(listados, ['2', '3']);
    assert.deepEqual(fantasmas, ['3']);
    const apagados = srv.chamadas
      .filter((c) => c.caminho === '/destroy_objects.fcgi' && c.corpo.object === 'users')
      .map((c) => c.corpo.where.users.id);
    assert.deepEqual(apagados, [3]);
  } finally {
    await srv.fechar();
  }
});
