'use strict';

/**
 * agent/src/drivers/hikvision-facial.js — contra um aparelho FALSO (servidor
 * HTTP local em 127.0.0.1): recusa de cadastro sem identificador e o ciclo
 * de vida do ouvinte (`parar()` fecha a conexão do stream).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const hikvision = require('../src/drivers/hikvision-facial');

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

test('enroll: sem externalId e sem faceId é recusado sem falar com o aparelho (não cria o employeeNo "undefined")', async () => {
  let chamadas = 0;
  const server = http.createServer((req, res) => {
    chamadas++;
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const device = { id: 9700, nome: 'Falso Hik', fabricante: 'hikvision', ip: '127.0.0.1', porta: server.address().port };
    const r = await hikvision.executar(device, { type: 'enroll', nome: 'Fulano' });
    assert.equal(r.ok, false);
    assert.match(r.error, /externalId|faceId/);
    assert.equal(chamadas, 0);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('escutar(): parar() FECHA a conexão do stream aberto (trocar a senha no portal não deixa dois streams no aparelho)', async () => {
  let streamsAbertos = 0;
  let streamsFechados = 0;
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (!/^Digest /.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="r", nonce="n", qop="auth"' });
      return res.end();
    }
    streamsAbertos++;
    res.on('close', () => streamsFechados++);
    res.writeHead(200, { 'Content-Type': 'multipart/mixed; boundary=boundary' });
    res.write('--boundary\r\n');
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const device = { id: 9701, nome: 'Falso Hik', fabricante: 'hikvision', ip: '127.0.0.1', porta: server.address().port, api_user: 'admin', api_password: 'x' };
  let conexoes = 0;
  const parar = hikvision.escutar(device, () => {}, { aoConectar: () => conexoes++ });
  try {
    await espera(150);
    assert.equal(streamsAbertos, 1);
    assert.equal(conexoes, 1);
    assert.equal(streamsFechados, 0);
    parar();
    await espera(150);
    assert.equal(streamsFechados, 1, 'o stream antigo foi encerrado pelo agente');
    assert.equal(streamsAbertos, 1, 'e não reabriu depois de parado');
  } finally {
    parar();
    for (const s of sockets) s.destroy();
    await new Promise((r) => server.close(r));
  }
});

test('Q6 open_door: prazo do comando já acabou → não chama o aparelho', async () => {
  let chamadas = 0;
  const server = http.createServer((req, res) => {
    chamadas++;
    res.writeHead(200);
    res.end('OK');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const device = { id: 9700, nome: 'Falso', fabricante: 'hikvision', ip: '127.0.0.1', porta: server.address().port };
    const r = await hikvision.executar(device, { type: 'open_door', _prazoRestanteMs: () => 0 });
    assert.equal(r.ok, false);
    assert.match(r.error, /prazo/);
    assert.equal(chamadas, 0);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

// ---------- PIN / cartão do visitante (credencial) ----------

/** Aparelho falso que grava as requisições e responde por rota. */
async function aparelhoFalso(rotasPedidas = {}) {
  // Search de cartões: padrão = 0 cartões no formato documentado.
  const rotas = { 'POST /ISAPI/AccessControl/CardInfo/Search': () => comCartoes(0), ...rotasPedidas };
  const reqs = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const corpo = Buffer.concat(chunks).toString('utf8');
      const chave = `${req.method} ${req.url.split('?')[0]}`;
      reqs.push({ chave, corpo });
      const r = rotas[chave];
      const resp = typeof r === 'function' ? r(corpo) : r;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(resp || { statusCode: 1, statusString: 'OK' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const device = { id: 9702, nome: 'Falso Hik', fabricante: 'hikvision', ip: '127.0.0.1', porta: server.address().port };
  return { server, device, reqs, fechar: () => new Promise((r) => server.close(r)) };
}
const corpoDe = (reqs, chave) => reqs.filter((r) => r.chave === chave).map((r) => JSON.parse(r.corpo));
const USER_REC = 'POST /ISAPI/AccessControl/UserInfo/Record';
const USER_MOD = 'PUT /ISAPI/AccessControl/UserInfo/Modify';
const USER_SEARCH = 'POST /ISAPI/AccessControl/UserInfo/Search';
const CARD_REC = 'POST /ISAPI/AccessControl/CardInfo/Record';
const CARD_MOD = 'PUT /ISAPI/AccessControl/CardInfo/Modify';
const CARD_DEL = 'PUT /ISAPI/AccessControl/CardInfo/Delete';
const FACE = 'POST /ISAPI/Intelligent/FDLib/FaceDataRecord';
const CARD_SEARCH = 'POST /ISAPI/AccessControl/CardInfo/Search';
const comCartoes = (n) => ({ CardInfoSearch: { responseStatusStrg: n ? 'OK' : 'NO MATCH', numOfMatches: n, totalMatches: n, ...(n ? { CardInfo: [{ employeeNo: '482913', cardNo: 'velho' }] } : {}) } });
/** Search que devolve as contagens em sequência (a última se repete). */
const buscasEm = (...ns) => { let i = 0; return () => comCartoes(ns[Math.min(i++, ns.length - 1)]); };

test('capacidades: senha so_pin, qr false', () => {
  assert.deepEqual(hikvision.capacidades, { senha: 'so_pin', qr: false });
});

test('enroll com credencial: password, userVerifyMode e maxOpenDoorTime no usuário; sem foto não sobe rosto', async () => {
  const f = await aparelhoFalso();
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'Visita', userTimes: 3,
      credencial: { senha: '482913', modo: 'so_pin' },
    });
    assert.equal(r.ok, true);
    const u = corpoDe(f.reqs, USER_REC)[0].UserInfo[0];
    assert.equal(u.employeeNo, '482913');
    assert.equal(u.password, '482913');
    assert.equal(u.userVerifyMode, 'cardOrfaceOrPw');
    assert.equal(u.maxOpenDoorTime, 3);
    assert.equal(f.reqs.filter((x) => x.chave === FACE).length, 0);
  } finally { await f.fechar(); }
});

test('enroll com credencial e userTimes 0: sem limite (maxOpenDoorTime omitido)', async () => {
  const f = await aparelhoFalso();
  try {
    await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V', userTimes: 0,
      credencial: { senha: '482913', modo: 'so_pin' },
    });
    const u = corpoDe(f.reqs, USER_REC)[0].UserInfo[0];
    assert.equal('maxOpenDoorTime' in u, false);
  } finally { await f.fechar(); }
});

test('enroll sem credencial: usuário sem password/userVerifyMode (comportamento antigo)', async () => {
  const f = await aparelhoFalso();
  try {
    await hikvision.executar(f.device, { type: 'enroll', externalId: 'pessoa_5', nome: 'M' });
    const u = corpoDe(f.reqs, USER_REC)[0].UserInfo[0];
    assert.equal('password' in u, false);
    assert.equal('userVerifyMode' in u, false);
    assert.equal('maxOpenDoorTime' in u, false);
    assert.equal(f.reqs.filter((x) => x.chave === CARD_DEL || x.chave === CARD_REC).length, 0);
  } finally { await f.fechar(); }
});

test('enroll com cartão: Search 0 cartões -> sem Delete, grava com employeeNo, cardNo e cardType normalCard', async () => {
  const f = await aparelhoFalso({ [CARD_SEARCH]: comCartoes(0) });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '0012345678', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(corpoDe(f.reqs, CARD_REC)[0].CardInfo, { employeeNo: '482913', cardNo: '0012345678', cardType: 'normalCard' });
    assert.equal(f.reqs.filter((x) => x.chave === CARD_DEL).length, 0);
    assert.deepEqual(corpoDe(f.reqs, CARD_SEARCH)[0].CardInfoSearchCond.EmployeeNoList, [{ employeeNo: '482913' }]);
  } finally { await f.fechar(); }
});

test('enroll com cartão: Search 1 -> Delete -> Search 0 -> grava (nesta ordem)', async () => {
  const f = await aparelhoFalso({ [CARD_SEARCH]: buscasEm(1, 0) });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, true);
    const ordem = f.reqs.map((x) => x.chave).filter((k) => [CARD_SEARCH, CARD_DEL, CARD_REC].includes(k));
    assert.deepEqual(ordem, [CARD_SEARCH, CARD_DEL, CARD_SEARCH, CARD_REC]);
    assert.deepEqual(corpoDe(f.reqs, CARD_DEL)[0].CardInfoDelCond.EmployeeNoList, [{ employeeNo: '482913' }]);
  } finally { await f.fechar(); }
});

test('enroll com cartão: Record recusado cai para CardInfo/Modify', async () => {
  const f = await aparelhoFalso({ [CARD_SEARCH]: comCartoes(0), [CARD_REC]: { statusCode: 4, statusString: 'Invalid Operation', subStatusCode: 'error' } });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, true);
    assert.equal(corpoDe(f.reqs, CARD_MOD).length, 1);
  } finally { await f.fechar(); }
});

test('enroll com credencial sem cartão: apaga cartão velho do mesmo PIN (Search 1 -> Delete -> Search 0) e não grava outro', async () => {
  const f = await aparelhoFalso({ [CARD_SEARCH]: buscasEm(1, 0) });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', modo: 'so_pin' },
    });
    assert.equal(r.ok, true);
    assert.equal(f.reqs.filter((x) => x.chave === CARD_DEL).length, 1);
    assert.equal(f.reqs.filter((x) => x.chave === CARD_REC).length, 0);
  } finally { await f.fechar(); }
});

test('credencial.nova com ID já existente: conflito, nada é gravado nem removido', async () => {
  const f = await aparelhoFalso({
    [USER_SEARCH]: { UserInfoSearch: { responseStatusStrg: 'OK', numOfMatches: 1, totalMatches: 1, UserInfo: [{ employeeNo: '482913', name: 'Manual' }] } },
  });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', modo: 'so_pin', nova: true },
    });
    assert.equal(r.ok, false);
    assert.equal(r.conflito, true);
    assert.equal(r.error, 'id ja existe no aparelho');
    const busca = corpoDe(f.reqs, USER_SEARCH)[0].UserInfoSearchCond;
    assert.deepEqual(busca.EmployeeNoList, [{ employeeNo: '482913' }]);
    assert.deepEqual(f.reqs.map((x) => x.chave).filter((k) => k !== USER_SEARCH), []);
  } finally { await f.fechar(); }
});

test('credencial.nova com ID livre (Search sem resultado): grava normalmente', async () => {
  const f = await aparelhoFalso({
    [USER_SEARCH]: { UserInfoSearch: { responseStatusStrg: 'NO MATCH', numOfMatches: 0, totalMatches: 0 } },
  });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', modo: 'so_pin', nova: true },
    });
    assert.equal(r.ok, true);
    assert.equal(corpoDe(f.reqs, USER_REC).length, 1);
  } finally { await f.fechar(); }
});

test('credencial.nova: Record recusado NÃO cai para Modify (não sobrescreve usuário que apareceu no meio)', async () => {
  const f = await aparelhoFalso({
    [USER_SEARCH]: { UserInfoSearch: { numOfMatches: 0, totalMatches: 0 } },
    [USER_REC]: { statusCode: 4, statusString: 'Employee No Already Exist', subStatusCode: 'employeeNoAlreadyExist' },
  });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', modo: 'so_pin', nova: true },
    });
    assert.equal(r.ok, false);
    assert.equal(r.conflito, true);
    assert.equal(f.reqs.filter((x) => x.chave === USER_MOD).length, 0);
  } finally { await f.fechar(); }
});

test('enroll com credencial e foto: sobe o rosto também', async () => {
  const f = await aparelhoFalso();
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V', fotoBase64: Buffer.from('jpegfalso').toString('base64'),
      credencial: { senha: '482913', modo: 'so_pin' },
    });
    assert.equal(r.ok, true);
    assert.equal(f.reqs.filter((x) => x.chave === FACE).length, 1);
  } finally { await f.fechar(); }
});

test('log de enroll nunca traz o PIN inteiro', async () => {
  const f = await aparelhoFalso({ [USER_REC]: { statusCode: 4 } , [USER_MOD]: { statusCode: 4 } });
  const linhas = [];
  const orig = [console.log, console.warn, console.error];
  console.log = console.warn = console.error = (...a) => linhas.push(a.join(' '));
  try {
    await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V', credencial: { senha: '482913', modo: 'so_pin' },
    });
  } finally {
    [console.log, console.warn, console.error] = orig;
    await f.fechar();
  }
  assert.ok(!linhas.join('\n').includes('482913'));
});

// ---------- eventos: metodo por currentVerifyMode ----------

test('parseEventoHikvision/consume: currentVerifyMode vira metodo (senha, cartao, qr, face)', () => {
  const ev = (modo) => `{"AccessControllerEvent":{"employeeNoString":"482913","currentVerifyMode":"${modo}"}}`;
  const lido = (modo) => {
    const out = [];
    hikvision.consumeHikvisionEvents(ev(modo), (d) => out.push(d));
    return out[0];
  };
  assert.equal(lido('pw').metodo, 'senha');
  assert.equal(lido('cardOrPw').metodo, 'senha');
  assert.equal(lido('cardAndPw').metodo, 'senha');
  assert.equal(lido('card').metodo, 'cartao');
  assert.equal(lido('QRCode').metodo, 'qr');
  assert.equal(lido('faceOrPw').metodo, 'face');
  assert.equal(lido('cardOrfaceOrPw').metodo, 'face');
  assert.equal(lido('face').metodo, 'face');
  assert.equal(lido('desconhecido').metodo, 'face');
  const sem = [];
  hikvision.consumeHikvisionEvents('{"AccessControllerEvent":{"employeeNoString":"1"}}', (d) => sem.push(d));
  assert.equal(sem[0].metodo, 'face');
});

test('parse XML: currentVerifyMode também vira metodo', () => {
  const out = [];
  hikvision.consumeHikvisionEvents(
    '<EventNotificationAlert><AccessControllerEvent><employeeNoString>482913</employeeNoString><currentVerifyMode>pw</currentVerifyMode></AccessControllerEvent></EventNotificationAlert>',
    (d) => out.push(d),
  );
  assert.equal(out[0].metodo, 'senha');
});

test('buscarDesde (replay): metodo vem de currentVerifyMode do AcsEvent', async () => {
  const f = await aparelhoFalso({
    'POST /ISAPI/AccessControl/AcsEvent': { AcsEvent: { InfoList: [
      { serialNo: 5, employeeNoString: '482913', currentVerifyMode: 'pw', time: '2026-12-13T10:00:00-03:00' },
      { serialNo: 6, employeeNoString: '77', currentVerifyMode: 'cardOrfaceOrPw', time: '2026-12-13T10:01:00-03:00' },
      { serialNo: 7, employeeNoString: '88', time: '2026-12-13T10:02:00-03:00' },
    ] } },
  });
  try {
    const r = await hikvision.buscarDesde(f.device, 4);
    assert.deepEqual(r.eventos.map((e) => e.metodo), ['senha', 'face', 'face']);
  } finally { await f.fechar(); }
});

test('cartão: Delete não surtiu efeito (2ª Search ainda 1) -> ok:false, sem Record, sem PIN no erro', async () => {
  const f = await aparelhoFalso({ [CARD_SEARCH]: buscasEm(1, 1) });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, false);
    assert.equal(f.reqs.filter((x) => x.chave === CARD_REC || x.chave === CARD_MOD).length, 0);
    assert.ok(!JSON.stringify(r).includes('482913'));
  } finally { await f.fechar(); }
});

test('cartão: Search com erro HTTP -> ok:false, nada de cartão gravado (fail-closed)', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(req.url.includes('CardInfo/Search') ? 500 : 200, { 'Content-Type': 'application/json' });
    res.end('{"statusCode":1}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const device = { id: 9703, nome: 'F', fabricante: 'hikvision', ip: '127.0.0.1', porta: server.address().port };
    const r = await hikvision.executar(device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes('482913'));
  } finally { await new Promise((r) => server.close(r)); }
});

test('remove: apaga o cartão por employeeNo explicitamente', async () => {
  const f = await aparelhoFalso();
  try {
    await hikvision.executar(f.device, { type: 'remove', faceId: '482913' });
    assert.deepEqual(corpoDe(f.reqs, CARD_DEL)[0].CardInfoDelCond.EmployeeNoList, [{ employeeNo: '482913' }]);
  } finally { await f.fechar(); }
});

test('cartão: Search com formato desconhecido (sem CardInfoSearch) -> ok:false, nada gravado', async () => {
  const f = await aparelhoFalso({ [CARD_SEARCH]: { statusCode: 1, statusString: 'OK' } });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, false);
    assert.equal(f.reqs.filter((x) => x.chave === CARD_REC || x.chave === CARD_MOD).length, 0);
  } finally { await f.fechar(); }
});

test('cartão: 2ª Search com formato desconhecido -> ok:false, sem Record', async () => {
  let n = 0;
  const f = await aparelhoFalso({ [CARD_SEARCH]: () => (n++ === 0 ? comCartoes(1) : { statusCode: 1 }) });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, false);
    assert.equal(f.reqs.filter((x) => x.chave === CARD_REC || x.chave === CARD_MOD).length, 0);
  } finally { await f.fechar(); }
});

const USER_DEL = 'PUT /ISAPI/AccessControl/UserInfo/Delete';

test('usuário novo + cartão recusado: o usuário é apagado (nada fica com senha ativa)', async () => {
  const f = await aparelhoFalso({ [CARD_REC]: { statusCode: 4, subStatusCode: 'error' }, [CARD_MOD]: { statusCode: 4, subStatusCode: 'error' } });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V',
      credencial: { senha: '482913', cartao: '999', modo: 'id_e_senha', nova: true },
    });
    assert.equal(r.ok, false);
    assert.ok(!('faceId' in r));
    assert.deepEqual(corpoDe(f.reqs, USER_DEL)[0].UserInfoDelCond.EmployeeNoList, [{ employeeNo: '482913' }]);
  } finally { await f.fechar(); }
});

test('usuário novo + rosto recusado: o usuário é apagado (inclusive o rosto na FDLib)', async () => {
  const f = await aparelhoFalso({ [FACE]: { statusCode: 4, subStatusCode: 'error' } });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V', fotoBase64: Buffer.from('x').toString('base64'),
      credencial: { senha: '482913', modo: 'so_pin', nova: true },
    });
    assert.equal(r.ok, false);
    assert.ok(!('faceId' in r));
    assert.equal(f.reqs.filter((x) => x.chave === USER_DEL).length, 1);
    assert.equal(f.reqs.filter((x) => x.chave === 'PUT /ISAPI/Intelligent/FDLib/FDSetUp').length, 1);
  } finally { await f.fechar(); }
});

test('usuário que já existia (caminho Modify): falha depois NÃO apaga o usuário', async () => {
  const f = await aparelhoFalso({
    [USER_REC]: { statusCode: 4, subStatusCode: 'error' },
    [FACE]: { statusCode: 4, subStatusCode: 'error' },
  });
  try {
    const r = await hikvision.executar(f.device, {
      type: 'enroll', externalId: '482913', nome: 'V', fotoBase64: Buffer.from('x').toString('base64'),
      credencial: { senha: '482913', modo: 'so_pin' },
    });
    assert.equal(r.ok, false);
    assert.equal(f.reqs.filter((x) => x.chave === USER_MOD).length, 1);
    assert.equal(f.reqs.filter((x) => x.chave === USER_DEL).length, 0);
  } finally { await f.fechar(); }
});

test('modo_verificacao: modo é por usuário nesta marca — responde porUsuario sem tocar o aparelho', async () => {
  const drv = require('../src/drivers/hikvision-facial');
  const device = { id: 9799, nome: 'Sem rede', fabricante: 'hikvision', ip: '127.0.0.1', porta: 1 };
  for (const acao of ['ler', 'ajustar']) {
    const r = await drv.executar(device, { type: 'modo_verificacao', acao });
    assert.deepEqual(r, { ok: true, porUsuario: true, aceitaSenhaCartao: true });
  }
});
