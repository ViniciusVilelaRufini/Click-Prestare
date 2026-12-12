'use strict';

/**
 * A10/N5 — re-sync na Dahua/Intelbras não devolve usos já gastos.
 * Aparelho FALSO em 127.0.0.1 (nunca um terminal de verdade).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const dahua = require('../src/drivers/dahua-facial');
const { useTimeAGravar, impressaoDoCadastro } = require('../src/lib/dahua-usos');

function aparelho(estado) {
  // estado.usuarios: Map UserID → usuário; estado.listaFunciona: bool
  const chamadas = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        chamadas.push({ url: req.url, raw });
        const u = new URL(req.url, 'http://x');
        const acao = u.searchParams.get('action');
        if (u.pathname.endsWith('AccessUser.cgi') && acao === 'list') {
          if (!estado.listaFunciona) {
            res.statusCode = 400;
            return res.end('Error');
          }
          const id = u.searchParams.get('UserIDList[0]');
          const usr = estado.usuarios.get(id);
          return res.end(JSON.stringify({ UserList: usr ? [usr] : [] }));
        }
        if (u.pathname.endsWith('AccessUser.cgi') && acao === 'removeMulti') {
          estado.usuarios.delete(u.searchParams.get('UserIDList[0]'));
          return res.end('OK');
        }
        if (u.pathname.endsWith('AccessUser.cgi') && acao === 'insertMulti') {
          const usr = JSON.parse(raw).UserList[0];
          estado.usuarios.set(usr.UserID, { ...usr });
          return res.end('OK');
        }
        res.end('OK');
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        chamadas,
        device: { id: Math.floor(Math.random() * 1e9), nome: 'Falso', fabricante: 'intelbras', ip: '127.0.0.1', porta: port },
        fechar: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

const CMD = {
  type: 'update',
  externalId: 'pessoa_7',
  nome: 'Visita',
  userTimes: 2,
  validFrom: '2026-12-11 08:00:00',
  validTo: '2026-12-11 23:59:59',
};
const inserts = (ap) => ap.chamadas.filter((c) => /action=insertMulti/.test(c.url) && /AccessUser/.test(c.url));

test('re-sync com a mesma janela preserva o uso já gasto (lê o restante no aparelho)', async () => {
  const estado = { listaFunciona: true, usuarios: new Map() };
  const ap = await aparelho(estado);
  try {
    assert.equal((await dahua.executar(ap.device, CMD)).ok, true);
    assert.equal(estado.usuarios.get('pessoa_7').UseTime, 2);
    // A visita passou pelo facial: o aparelho desconta 1 uso.
    estado.usuarios.get('pessoa_7').UseTime = 1;
    // Re-sync de 30 min (ou da reconexão) com o mesmo comando: não pode voltar a 2.
    const r = await dahua.executar(ap.device, { ...CMD, nome: 'Visita (nome corrigido)' });
    assert.equal(r.ok, true);
    assert.equal(estado.usuarios.get('pessoa_7').UseTime, 1);
  } finally {
    await ap.fechar();
  }
});

test('blindagem 11/12: sem conseguir ler o usuário, cai no comportamento antigo (recria com o limite pedido)', async () => {
  const estado = { listaFunciona: false, usuarios: new Map() };
  const ap = await aparelho(estado);
  try {
    await dahua.executar(ap.device, CMD);
    estado.usuarios.get('pessoa_7').UseTime = 0; // gastou tudo
    const r = await dahua.executar(ap.device, { ...CMD });
    assert.equal(r.ok, true);
    assert.equal(r.semMudanca, undefined);
    assert.equal(inserts(ap).length, 2);
    assert.equal(estado.usuarios.get('pessoa_7').UseTime, CMD.userTimes);
  } finally {
    await ap.fechar();
  }
});

test('janela nova (nova visita) grava os usos pedidos', async () => {
  const estado = { listaFunciona: true, usuarios: new Map() };
  const ap = await aparelho(estado);
  try {
    await dahua.executar(ap.device, CMD);
    estado.usuarios.get('pessoa_7').UseTime = 0;
    await dahua.executar(ap.device, { ...CMD, validFrom: '2026-12-12 08:00:00', validTo: '2026-12-12 23:59:59' });
    assert.equal(estado.usuarios.get('pessoa_7').UseTime, 2);
  } finally {
    await ap.fechar();
  }
});

test('usuário removido do aparelho é recriado mesmo com a mesma impressão', async () => {
  const estado = { listaFunciona: true, usuarios: new Map() };
  const ap = await aparelho(estado);
  try {
    await dahua.executar(ap.device, CMD);
    estado.usuarios.delete('pessoa_7'); // apagado à mão no aparelho
    const r = await dahua.executar(ap.device, CMD);
    assert.equal(r.semMudanca, undefined);
    assert.equal(estado.usuarios.get('pessoa_7').UseTime, 2);
  } finally {
    await ap.fechar();
  }
});

test('depois de um remove pelo agente, o próximo cadastro grava de novo', async () => {
  const estado = { listaFunciona: false, usuarios: new Map() };
  const ap = await aparelho(estado);
  try {
    await dahua.executar(ap.device, CMD);
    await dahua.executar(ap.device, { type: 'remove', faceId: 'pessoa_7' });
    await dahua.executar(ap.device, CMD);
    assert.equal(inserts(ap).length, 2);
  } finally {
    await ap.fechar();
  }
});

test('useTimeAGravar: ilimitado e usuário ausente gravam o pedido', () => {
  const novo = { UseTime: 2, ValidFrom: 'a', ValidTo: 'b' };
  assert.equal(useTimeAGravar(novo, null), 2);
  assert.equal(useTimeAGravar({ ...novo, UseTime: -1 }, { UseTime: 0, ValidFrom: 'a', ValidTo: 'b' }), -1);
  assert.equal(useTimeAGravar(novo, { UseTime: '1', ValidFrom: 'a', ValidTo: 'b' }), 1);
  assert.equal(useTimeAGravar(novo, { UseTime: 5, ValidFrom: 'a', ValidTo: 'b' }), 2);
  assert.notEqual(impressaoDoCadastro({ ...novo, UserID: 'x' }, 'f1'), impressaoDoCadastro({ ...novo, UserID: 'x' }, 'f2'));
});
