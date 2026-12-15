'use strict';

/**
 * agent/src/drivers/dahua-facial.js — contra um APARELHO FALSO (servidor HTTP
 * local em 127.0.0.1, nunca um terminal de verdade): listagem/remoção via
 * RPC2 quando a resposta vem SEM Content-Type (string), recusa de cadastro
 * sem identificador, e o laço de `escutar` (reabertura e log de queda).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const dahua = require('../src/drivers/dahua-facial');

function comServidor(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    const sockets = new Set();
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        port,
        fechar: () =>
          new Promise((r) => {
            for (const s of sockets) s.destroy();
            server.close(r);
          }),
      });
    });
  });
}

function lerCorpo(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => resolve(raw));
  });
}

/** Aparelho falso que responde o RPC2 como o firmware real: JSON SEM Content-Type. */
async function aparelhoRpc2(responder) {
  const chamadas = [];
  const srv = await comServidor(async (req, res) => {
    const raw = await lerCorpo(req);
    let corpo = null;
    try {
      corpo = JSON.parse(raw);
    } catch {
      /* não-JSON */
    }
    chamadas.push({ url: req.url, method: req.method, corpo });
    const r = responder(corpo, req) || {};
    if (r.derrubar) {
      req.socket.destroy(); // conexão cai sem resposta (ECONNRESET/socket hang up)
      return;
    }
    res.statusCode = r.status || 200;
    res.end(r.texto ?? ''); // sem setHeader: nenhum Content-Type
  });
  return {
    ...srv,
    chamadas,
    device: { id: 9001, nome: 'Falso Dahua', fabricante: 'intelbras', ip: '127.0.0.1', porta: srv.port },
  };
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- list_users ----------
// SS 3530 MF FACE W (fw 2.000.00IB009.0.R): sem UserInfo no RPC2; a listagem é
// recordFinder.cgi name=AccessUserInfo (INI: found=N, records[i].UserID=...).

function ini(ids, found = ids.length) {
  return [`found=${found}`, ...ids.map((id, i) => `records[${i}].UserID=${id}`)].join('\r\n') + '\r\n';
}

async function listarCom(texto, status = 200) {
  const ap = await aparelhoRpc2(() => ({ texto, status }));
  try {
    return { r: await dahua.executar(ap.device, { type: 'list_users' }), ap };
  } finally {
    await ap.fechar();
  }
}

test('list_users: recordFinder AccessUserInfo — lista completa, sem placeholders', async () => {
  const { r, ap } = await listarCom(ini(['morador_772', 'FFFFFF', 'pessoa_2000018']));
  assert.deepEqual(r, { ok: true, userIds: ['morador_772', 'pessoa_2000018'] });
  assert.match(ap.chamadas[0].url, /recordFinder\.cgi\?action=find&name=AccessUserInfo&count=5000/);
  assert.equal(ap.chamadas.length, 1, 'não usa RPC2');
});

test('list_users: duplicados são removidos', async () => {
  const { r } = await listarCom(ini(['morador_1', 'morador_2', 'morador_1']));
  assert.deepEqual(r, { ok: true, userIds: ['morador_1', 'morador_2'] });
});

test('list_users: aparelho vazio legítimo (found=0) → ok:true com lista vazia', async () => {
  const { r } = await listarCom('found=0\r\n');
  assert.deepEqual(r, { ok: true, userIds: [] });
});

test('list_users: registros == teto (5000) → ok:false (possivelmente cortada)', async () => {
  const ids = Array.from({ length: 5000 }, (_, i) => `morador_${i}`);
  const { r } = await listarCom(ini(ids));
  assert.equal(r.ok, false);
  assert.equal(r.userIds, undefined);
  assert.match(r.error, /possivelmente incompleta/);
});

test('list_users: found maior que os registros lidos → ok:false', async () => {
  const { r } = await listarCom(ini(['morador_1', 'morador_2'], 7));
  assert.equal(r.ok, false);
  assert.equal(r.userIds, undefined);
  assert.match(r.error, /possivelmente incompleta/);
});

test('list_users: total declarado = o MAIOR found/totalCount da resposta', async () => {
  const { r } = await listarCom(ini(['morador_1', 'morador_2'], 2) + 'totalCount=9' + String.fromCharCode(13,10));
  assert.equal(r.ok, false);
  assert.match(r.error, /possivelmente incompleta/);
});

test('list_users: erro de resposta não interpretável mascara credencial (PIN) no trecho', async () => {
  const { r } = await listarCom('Falha pin 123456 token');
  assert.equal(r.ok, false);
  assert.ok(!r.error.includes('123456'), r.error);
});

test('list_users: HTML de login, corpo vazio ou erro → ok:false, NUNCA lista vazia com ok:true', async () => {
  for (const [texto, status] of [['<html><body>login</body></html>', 200], ['', 200], ['Error\r\nBad Request!\r\n', 400], ['Method not found!', 200]]) {
    const { r } = await listarCom(texto, status);
    assert.equal(r.ok, false, `texto=${texto}`);
    assert.equal(r.userIds, undefined, `texto=${texto}`);
  }
});

// ---------- remove_users ----------

async function aparelhoRemocao(responder) {
  return aparelhoRpc2((corpo, req) => responder(req.url) || { texto: 'OK\r\n' });
}
const idsDe = (url) => [...new URL(url, 'http://x').searchParams.entries()].filter(([k]) => k.startsWith('UserIDList[')).map(([, v]) => v);
const removeUsuario = (c) => /AccessUser\.cgi\?action=removeMulti/.test(c.url);

test('remove_users: vários lotes de 10 pelo CGI (sem RPC2), ids codificados', async () => {
  const ap = await aparelhoRemocao(() => null);
  try {
    const ids = Array.from({ length: 25 }, (_, i) => `pessoa_${i}`);
    ids[3] = 'a b&c';
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ids });
    assert.deepEqual(r, { ok: true, removidos: 25, falharam: [] });
    const lotes = ap.chamadas.filter(removeUsuario);
    assert.deepEqual(lotes.map((c) => idsDe(c.url).length), [10, 10, 5]);
    assert.ok(!ap.chamadas.some((c) => c.url === '/RPC2'));
    assert.match(lotes[0].url, /UserIDList\[3\]=a%20b%26c/);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: lote recusado → refaz um a um e segue com os próximos lotes', async () => {
  let recusou = false;
  const ap = await aparelhoRemocao((url) => {
    if (removeUsuario({ url }) && idsDe(url).length > 1 && !recusou) {
      recusou = true;
      return { texto: 'Error\r\nBad Request!\r\n', status: 400 };
    }
    return null;
  });
  try {
    const ids = Array.from({ length: 25 }, (_, i) => `pessoa_${i}`);
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ids });
    assert.deepEqual(r, { ok: true, removidos: 25, falharam: [] });
    const unitarias = ap.chamadas.filter((c) => removeUsuario(c) && idsDe(c.url).length === 1);
    assert.equal(unitarias.length, 10);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: id que nem sozinho sai vai em falharam; os demais seguem', async () => {
  const ap = await aparelhoRemocao((url) => (removeUsuario({ url }) && idsDe(url).includes('ruim') ? { texto: 'Error\r\nBad Request!\r\n', status: 400 } : null));
  try {
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ['a', 'ruim', 'b'] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.falharam, ['ruim']);
    assert.equal(r.removidos, 2);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: queda de socket no lote → ok:false com removidos (não lança)', async () => {
  let n = 0;
  const ap = await aparelhoRemocao((url) => (removeUsuario({ url }) && ++n === 2 ? { derrubar: true } : null));
  try {
    const ids = Array.from({ length: 25 }, (_, i) => `pessoa_${i}`);
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ids });
    assert.equal(r.ok, false);
    assert.equal(r.removidos, 10);
    assert.ok(r.error);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: prazo estourado → ok:false "prazo", sem chamar o aparelho', async () => {
  const ap = await aparelhoRemocao(() => null);
  try {
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ['a', 'b'], _prazoRestanteMs: () => 1500 });
    assert.equal(r.ok, false);
    assert.equal(r.removidos, 0);
    assert.match(r.error, /prazo; o restante fica para a próxima rodada/);
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: ids vazios/falsy são ignorados', async () => {
  const ap = await aparelhoRemocao(() => null);
  try {
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ['', null, undefined, 'a'] });
    assert.equal(r.ok, true);
    assert.equal(r.removidos, 1);
    assert.deepEqual(idsDe(ap.chamadas.find(removeUsuario).url), ['a']);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: corpo não interpretável (HTML, vazio) → ok:false, nunca ok cego', async () => {
  for (const texto of ['<html>login</html>', '']) {
    const ap = await aparelhoRemocao(() => ({ texto }));
    try {
      const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ['morador_1'] });
      assert.equal(r.ok, false, texto);
      assert.equal(r.removidos, 0);
      assert.deepEqual(r.falharam, ['morador_1']);
    } finally {
      await ap.fechar();
    }
  }
});

test('remove_users: mais de 100 ids → remove os 100 primeiros e devolve ok:false', async () => {
  const ap = await aparelhoRemocao(() => null);
  try {
    const ids = Array.from({ length: 130 }, (_, i) => `pessoa_${i}`);
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: ids });
    assert.equal(r.ok, false);
    assert.equal(r.removidos, 100);
    assert.match(r.error, /lote limitado a 100; o restante fica para a próxima rodada/);
    assert.equal(ap.chamadas.filter(removeUsuario).length, 10);
  } finally {
    await ap.fechar();
  }
});

// ---------- remove (CGI) ----------

test('remove: CGI responde 200 com "Error" no corpo → ok:false (a remoção NÃO conta como feita)', async () => {
  const ap = await aparelhoRpc2(() => ({ texto: 'Error\r\nBad Request!\r\n' }));
  try {
    const r = await dahua.executar(ap.device, { type: 'remove', faceId: 'pessoa_5' });
    assert.equal(r.ok, false);
    assert.match(ap.chamadas[0].url, /action=removeMulti&UserIDList\[0\]=pessoa_5/);
  } finally {
    await ap.fechar();
  }
});

test('remove: CGI responde 200 "OK" → ok:true; HTTP 500 → ok:false', async () => {
  const bom = await aparelhoRpc2(() => ({ texto: 'OK\r\n' }));
  try {
    const r = await dahua.executar(bom.device, { type: 'remove', faceId: 'morador_1' });
    assert.equal(r.ok, true);
  } finally {
    await bom.fechar();
  }
  const ruim = await aparelhoRpc2(() => ({ status: 500, texto: '' }));
  try {
    const r = await dahua.executar(ruim.device, { type: 'remove', faceId: 'morador_1' });
    assert.equal(r.ok, false);
  } finally {
    await ruim.fechar();
  }
});

// ---------- enroll sem identificador ----------

test('enroll: sem externalId e sem faceId é recusado SEM falar com o aparelho (não cria o usuário "undefined")', async () => {
  const ap = await aparelhoRpc2(() => ({ texto: 'OK' }));
  try {
    for (const cmd of [
      { type: 'enroll', nome: 'Fulano' },
      { type: 'enroll', nome: 'Fulano', externalId: '', faceId: null },
      { type: 'update', nome: 'Fulano', externalId: '   ' },
    ]) {
      const r = await dahua.executar(ap.device, cmd);
      assert.equal(r.ok, false);
      assert.match(r.error, /externalId|faceId/);
    }
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

test('enroll: com externalId segue o fluxo normal (remove, insere usuário) usando o id informado', async () => {
  const ap = await aparelhoRpc2(() => ({ texto: 'OK' }));
  try {
    const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'Fulano', externalId: 'morador_42' });
    assert.deepEqual(r, { ok: true, faceId: 'morador_42' });
    const insert = ap.chamadas.find((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.equal(insert.corpo.UserList[0].UserID, 'morador_42');
  } finally {
    await ap.fechar();
  }
});

// ---------- escutar: pausa antes de reabrir ----------

test('pausaAntesDeReabrir(): erro → 5 s; fim limpo → só o que FALTA para 5 s desde a abertura (no máximo uma abertura a cada 5 s)', () => {
  const p = dahua.pausaAntesDeReabrir;
  assert.equal(p({ erro: true, recebeuDados: false, duracaoMs: 0 }), 5000);
  assert.equal(p({ erro: true, recebeuDados: true, duracaoMs: 600000 }), 5000);
  // Stream que durou mais que a pausa (o fechamento periódico normal): reabre na hora.
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 600000 }), 0);
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 5000 }), 0);
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 5001 }), 0);
  // Firmware que aceita o attach e fecha limpo logo depois: antes a pausa era
  // 0 e o agente reabria uma vez por segundo, para sempre. Agora espera o resto.
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 1000 }), 4000);
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 1500 }), 3500);
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 4999 }), 1);
  // Fim "limpo" sem nunca ter recebido nada, ou que durou quase nada, não é
  // a reabertura periódica normal: mantém a pausa (senão vira laço apertado
  // martelando o aparelho).
  assert.equal(p({ erro: false, recebeuDados: false, duracaoMs: 600000 }), 5000);
  assert.equal(p({ erro: false, recebeuDados: true, duracaoMs: 999 }), 5000);
});

/** Aparelho falso do stream de eventos: Digest + multipart. `modo.atual`
 *  decide o que cada conexão de stream faz. */
async function aparelhoStream(modo) {
  const streams = { abertos: 0 };
  const srv = await comServidor((req, res) => {
    if (!req.url.startsWith('/cgi-bin/eventManager.cgi')) {
      res.statusCode = 200;
      return res.end('OK'); // configManager (LED) etc.
    }
    if (modo.atual === 'erro') {
      res.statusCode = 500;
      return res.end();
    }
    if (!/^Digest /.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="r", nonce="n", qop="auth"' });
      return res.end();
    }
    streams.abertos++;
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=myboundary' });
    res.write('--myboundary\r\nContent-Type: text/plain\r\n\r\nHeartbeat\r\n');
    if (modo.atual === 'fecha-limpo') setTimeout(() => res.end(), 15);
    // 'aberto': mantém a conexão (fechada no fim do teste).
  });
  return {
    ...srv,
    streams,
    device: {
      id: 9100 + Math.floor(Math.random() * 800),
      nome: 'Falso Stream',
      fabricante: 'intelbras',
      ip: '127.0.0.1',
      porta: srv.port,
      api_user: 'admin',
      api_password: 'x',
    },
  };
}

function capturarConsole() {
  const original = { log: console.log, error: console.error };
  const linhas = { log: [], error: [] };
  console.log = (...a) => linhas.log.push(a.join(' '));
  console.error = (...a) => linhas.error.push(a.join(' '));
  return { linhas, restaurar: () => Object.assign(console, original) };
}

test('escutar(): stream que termina LIMPO depois de durar mais que a pausa reabre imediatamente e avisa aoConectar a cada reabertura', async () => {
  const modo = { atual: 'fecha-limpo' };
  const ap = await aparelhoStream(modo);
  const cap = capturarConsole();
  // O stream falso dura ~15 ms: com a pausa em 10 ms ele "durou mais que a
  // pausa" (em produção: durou mais de 5 s) e reabre na hora.
  dahua.configurar({ duracaoMinimaStreamMs: 0, pausaAposErroMs: 10 });
  let conexoes = 0;
  const parar = dahua.escutar(ap.device, () => {}, { aoConectar: () => conexoes++ });
  try {
    await espera(400);
    assert.ok(ap.streams.abertos >= 3, `esperava várias reaberturas em 400 ms, teve ${ap.streams.abertos}`);
    assert.ok(conexoes >= 3, `aoConectar a cada reabertura, teve ${conexoes}`);
    assert.deepEqual(cap.linhas.error.filter((l) => /stream de eventos caiu/.test(l)), []);
  } finally {
    parar();
    cap.restaurar();
    dahua.configurar({ duracaoMinimaStreamMs: 1000, pausaAposErroMs: 5000 });
    await ap.fechar();
  }
});

test('escutar() (I5): firmware que aceita o attach e fecha limpo LOGO DEPOIS não vira laço de reconexão — uma abertura por pausa', async () => {
  const modo = { atual: 'fecha-limpo' }; // fecha ~15 ms depois de abrir
  const ap = await aparelhoStream(modo);
  const cap = capturarConsole();
  dahua.configurar({ duracaoMinimaStreamMs: 0, pausaAposErroMs: 200 });
  const parar = dahua.escutar(ap.device, () => {}, {});
  try {
    await espera(500);
    // Sem limite seriam ~20 aberturas em 500 ms; com uma a cada 200 ms, no máximo 3.
    assert.ok(ap.streams.abertos >= 2, `tem de continuar reabrindo, teve ${ap.streams.abertos}`);
    assert.ok(ap.streams.abertos <= 3, `esperava no máximo 3 aberturas em 500 ms, teve ${ap.streams.abertos}`);
    assert.deepEqual(cap.linhas.error.filter((l) => /stream de eventos caiu/.test(l)), [], 'fim limpo não é queda');
  } finally {
    parar();
    cap.restaurar();
    dahua.configurar({ duracaoMinimaStreamMs: 1000, pausaAposErroMs: 5000 });
    await ap.fechar();
  }
});

test('escutar(): aparelho fora do ar — loga a queda UMA vez (não a cada tentativa) e a recuperação UMA vez', async () => {
  const modo = { atual: 'erro' };
  const ap = await aparelhoStream(modo);
  const cap = capturarConsole();
  dahua.configurar({ pausaAposErroMs: 20 });
  let conexoes = 0;
  const parar = dahua.escutar(ap.device, () => {}, { aoConectar: () => conexoes++ });
  const quedas = () => cap.linhas.error.filter((l) => /stream de eventos caiu/.test(l));
  const voltas = () => cap.linhas.log.filter((l) => /stream de eventos restabelecido/.test(l));
  try {
    await espera(250); // ~10 tentativas falhando
    assert.equal(quedas().length, 1, quedas().join('\n'));
    assert.match(quedas()[0], /Falso Stream/);
    assert.equal(voltas().length, 0);

    modo.atual = 'aberto';
    await espera(150);
    assert.equal(conexoes, 1);
    assert.equal(voltas().length, 1);
    assert.equal(quedas().length, 1);
  } finally {
    parar();
    cap.restaurar();
    dahua.configurar({ pausaAposErroMs: 5000 });
    await ap.fechar();
  }
});

test('escutar(): parar() FECHA a conexão do stream aberto e não reabre (trocar a senha no portal não deixa dois streams no aparelho)', async () => {
  let streamsAbertos = 0;
  let streamsFechados = 0;
  const srv = await comServidor((req, res) => {
    if (!req.url.startsWith('/cgi-bin/eventManager.cgi')) return res.end('OK');
    if (!/^Digest /.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="r", nonce="n", qop="auth"' });
      return res.end();
    }
    streamsAbertos++;
    res.on('close', () => streamsFechados++);
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=myboundary' });
    res.write('--myboundary\r\n');
  });
  const device = { id: 9990, nome: 'Falso Stream', fabricante: 'intelbras', ip: '127.0.0.1', porta: srv.port, api_user: 'admin', api_password: 'x' };
  const cap = capturarConsole();
  let conexoes = 0;
  const parar = dahua.escutar(device, () => {}, { aoConectar: () => conexoes++ });
  try {
    await espera(150);
    assert.equal(streamsAbertos, 1);
    assert.equal(conexoes, 1);
    assert.equal(streamsFechados, 0);
    parar();
    await espera(150);
    assert.equal(streamsFechados, 1, 'o stream antigo foi encerrado pelo agente');
    assert.equal(streamsAbertos, 1, 'e não reabriu depois de parado');
    assert.deepEqual(cap.linhas.error.filter((l) => /stream de eventos caiu/.test(l)), [], 'parar não é queda');
  } finally {
    parar();
    cap.restaurar();
    await srv.fechar();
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
    const device = { id: 9700, nome: 'Falso', fabricante: 'intelbras', ip: '127.0.0.1', porta: server.address().port };
    const r = await dahua.executar(device, { type: 'open_door', _prazoRestanteMs: () => 0 });
    assert.equal(r.ok, false);
    assert.match(r.error, /prazo/);
    assert.equal(chamadas, 0);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

// ---------- blindagem 11/12 ----------

test('A8 remove: removeMulti dá erro mas o usuário NÃO está mais no aparelho → conta como removido', async () => {
  const ap = await aparelhoRpc2((_c, req) =>
    /action=list/.test(req.url) ? { texto: JSON.stringify({ UserList: [] }) } : { texto: 'Error\r\nBad Request!\r\n' },
  );
  try {
    const r = await dahua.executar(ap.device, { type: 'remove', faceId: 'pessoa_9' });
    assert.equal(r.ok, true);
    assert.ok(ap.chamadas.some((c) => /action=list&UserIDList\[0\]=pessoa_9/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

test('A8 remove: removeMulti dá erro e o usuário AINDA está lá → ok:false', async () => {
  const ap = await aparelhoRpc2((_c, req) =>
    /action=list/.test(req.url)
      ? { texto: JSON.stringify({ UserList: [{ UserID: 'pessoa_9' }] }) }
      : { texto: 'Error\r\nBad Request!\r\n' },
  );
  try {
    const r = await dahua.executar(ap.device, { type: 'remove', faceId: 'pessoa_9' });
    assert.equal(r.ok, false);
  } finally {
    await ap.fechar();
  }
});

test('A10 enroll: leitura do usuário falha → comportamento antigo (remove + insere com o limite pedido)', async () => {
  const ap = await aparelhoRpc2((_c, req) => (/action=list/.test(req.url) ? { texto: 'lixo<html>' } : { texto: 'OK' }));
  try {
    for (let i = 0; i < 2; i++) {
      const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: 'visitante_77', userTimes: 3 });
      assert.equal(r.ok, true);
    }
    const inserts = ap.chamadas.filter((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.equal(inserts.length, 2, 'sem leitura confiável recria sempre, como antes');
    assert.equal(inserts[1].corpo.UserList[0].UseTime, 3);
  } finally {
    await ap.fechar();
  }
});

test('A10 enroll: UseTime restante em formato inesperado → grava o pedido', async () => {
  const ap = await aparelhoRpc2((_c, req) =>
    /action=list/.test(req.url)
      ? { texto: JSON.stringify({ UserList: [{ UserID: 'visitante_78', UseTime: 'abc', ValidFrom: '2000-01-01 00:00:00', ValidTo: '2037-12-31 23:59:59' }] }) }
      : { texto: 'OK' },
  );
  try {
    const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: 'visitante_78', userTimes: 4 });
    assert.equal(r.ok, true);
    const insert = ap.chamadas.find((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.equal(insert.corpo.UserList[0].UseTime, 4);
  } finally {
    await ap.fechar();
  }
});

test('N2 acertarRelogio: getCurrentTime em formato inesperado não quebra e ainda acerta o relógio', async () => {
  const ap = await aparelhoRpc2((_c, req) => (/getCurrentTime/.test(req.url) ? { texto: '<html>login</html>' } : { texto: 'OK' }));
  try {
    await dahua.acertarRelogio(ap.device, true);
    assert.ok(ap.chamadas.some((c) => /setCurrentTime/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

// ---------- PIN e QR do visitante (credencial) ----------

const PIN = '123456';
const QR = '987654321098';

/**
 * Aparelho falso COM ESTADO para o cadastro com credencial: usuários e cartões
 * mudam com insertMulti/removeMulti. `listaCartoes` troca a resposta da
 * consulta de cartões ('http500' | 'lixo' | 'cheia'); `cartaoNaoSai` faz o
 * removeMulti de cartão responder OK sem remover; `rostoRecusado`,
 * `cartaoRecusado` e `desfazerFalha` (removeMulti de usuário depois de um
 * insert) simulam recusas.
 */
function aparelhoCadastro({
  usuarios = [],
  cartoes = null,
  listaQuebrada = false,
  cartaoRecusado = false,
  rostoRecusado = false,
  listaCartoes = null,
  cartaoNaoSai = false,
  desfazerFalha = false,
  // Derrubam a conexão (lanRequest REJEITA, como em timeout/ECONNRESET).
  derrubarRosto = false,
  derrubarCartao = false,
  derrubarRemocaoCartao = false,
  // insertMulti do USUÁRIO é aplicado e a conexão cai antes da resposta (timeout do próprio insert).
  derrubarInsertUsuario = false,
  // insertMulti do USUÁRIO recusado (HTTP 400) sem criar nada.
  insertUsuarioRecusado = false,
  // A releitura de cartões (2ª consulta em diante) volta ilegível.
  releituraLixo = false,
} = {}) {
  const estado = { usuarios: [...usuarios], cartoes: cartoes ? [...cartoes] : [], inseriu: false, consultasCartao: 0 };
  const params = (url, nome) =>
    [...new URL(url, 'http://x').searchParams.entries()].filter(([k]) => k.startsWith(`${nome}[`)).map(([, v]) => v);
  const ERRO = 'Error\r\nBad Request!\r\n';
  const OK = 'OK\r\n';
  const p = aparelhoRpc2((corpo, req) => {
    if (req.url === '/RPC2' && corpo && corpo.method === 'UserInfo.removeMulti') {
      const ids = corpo.params.UserList.map((u) => u.UserID);
      estado.usuarios = estado.usuarios.filter((u) => !ids.includes(u.UserID));
      return { texto: '{"result":true}' };
    }
    if (/AccessUser\.cgi\?action=list/.test(req.url)) {
      return listaQuebrada ? { texto: 'lixo<html>' } : { texto: JSON.stringify({ UserList: estado.usuarios }) };
    }
    if (/AccessUser\.cgi\?action=removeMulti/.test(req.url)) {
      if (desfazerFalha && estado.inseriu) return { texto: ERRO };
      const ids = params(req.url, 'UserIDList');
      estado.usuarios = estado.usuarios.filter((u) => !ids.includes(u.UserID));
      return { texto: OK };
    }
    if (/AccessUser\.cgi\?action=insertMulti/.test(req.url)) {
      const novo = corpo.UserList[0];
      if (insertUsuarioRecusado) return { status: 400, texto: ERRO };
      if (estado.usuarios.some((u) => u.UserID === novo.UserID)) return { status: 400, texto: ERRO };
      estado.usuarios.push({ ...novo });
      estado.inseriu = true;
      if (derrubarInsertUsuario) return { derrubar: true };
      return { texto: OK };
    }
    if (/AccessFace\.cgi/.test(req.url) && derrubarRosto) return { derrubar: true };
    if (/AccessFace\.cgi/.test(req.url) && rostoRecusado) return { status: 400, texto: ERRO };
    if (/AccessCard\.cgi\?action=insertMulti/.test(req.url) && derrubarCartao) return { derrubar: true };
    if (/AccessCard\.cgi\?action=removeMulti/.test(req.url) && derrubarRemocaoCartao) return { derrubar: true };
    if (/recordFinder\.cgi\?action=find&name=AccessControlCard&/.test(req.url)) {
      estado.consultasCartao++;
      if (releituraLixo && estado.consultasCartao > 1) return { texto: '<html>login</html>' };
      if (listaCartoes === 'http500') return { status: 500, texto: '' };
      if (listaCartoes === 'http404') return { status: 404, texto: 'Error\r\nNot Found!\r\n' };
      if (listaCartoes === 'lixo') return { texto: '<html>login</html>' };
      if (listaCartoes === 'cheia') return { texto: 'found=1024\r\n' };
      return {
        texto:
          `found=${estado.cartoes.length}\r\n` +
          estado.cartoes.map((c, i) => `records[${i}].CardNo=${c.CardNo}\r\nrecords[${i}].UserID=${c.UserID}\r\n`).join(''),
      };
    }
    if (/AccessCard\.cgi\?action=removeMulti/.test(req.url)) {
      if (!cartaoNaoSai) {
        const nums = params(req.url, 'CardNoList');
        estado.cartoes = estado.cartoes.filter((c) => !nums.includes(c.CardNo));
      }
      return { texto: OK };
    }
    if (/AccessCard\.cgi\?action=insertMulti/.test(req.url)) {
      if (cartaoRecusado) return { status: 400, texto: `Error\r\nBad Request! card ${QR} user ${PIN}\r\n` };
      estado.cartoes.push({ ...corpo.CardList[0] });
      return { texto: OK };
    }
    return { texto: OK };
  });
  return p.then((ap) => ({ ...ap, estado }));
}

function capturarLogs() {
  const linhas = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(orig)) console[k] = (...a) => linhas.push(a.map(String).join(' '));
  return { linhas, restaurar: () => Object.assign(console, orig) };
}

test('PIN enroll: credencial manda Password no usuário e grava o cartão (QR) DEPOIS do usuário; sem foto não chama AccessFace', async () => {
  const ap = await aparelhoCadastro();
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll',
      nome: 'Visitante',
      externalId: PIN,
      userTimes: 2,
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha' },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const iUser = ap.chamadas.findIndex((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    const iCard = ap.chamadas.findIndex((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url));
    assert.ok(iUser >= 0 && iCard > iUser, 'cartão depois do usuário');
    assert.equal(ap.chamadas[iUser].corpo.UserList[0].Password, PIN);
    assert.equal(ap.chamadas[iUser].corpo.UserList[0].UserID, PIN);
    // Bancada 13/12: o SS 3530 lê o QR decimal como hexadecimal — vão as duas formas.
    assert.deepEqual(ap.chamadas[iCard].corpo, {
      CardList: [
        { CardNo: 'E5F4C8F3CA', UserID: PIN, CardType: 0, CardStatus: 0 },
        { CardNo: QR, UserID: PIN, CardType: 0, CardStatus: 0 },
      ],
    });
    assert.ok(!ap.chamadas.some((c) => /AccessFace/.test(c.url)), 'sem foto não sobe rosto');
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll: credencial sem cartão não chama AccessCard insertMulti; com foto sobe o rosto também', async () => {
  const ap = await aparelhoCadastro();
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: '223344', fotoBase64: 'Zm90bw==',
      credencial: { senha: '223344', modo: 'id_e_senha' },
    });
    assert.equal(r.ok, true);
    assert.ok(!ap.chamadas.some((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url)));
    assert.ok(ap.chamadas.some((c) => /AccessFace\.cgi\?action=insertMulti/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll: cadastro SEM credencial não ganha Password nem cartão (morador/rosto de sempre)', async () => {
  const ap = await aparelhoCadastro();
  try {
    await dahua.executar(ap.device, { type: 'enroll', nome: 'M', externalId: 'morador_5', fotoBase64: 'Zm90bw==' });
    const ins = ap.chamadas.find((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.equal('Password' in ins.corpo.UserList[0], false);
    assert.ok(!ap.chamadas.some((c) => /AccessCard|name=AccessControlCard&/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll (regra 4): nova=true e o ID JÁ existe no aparelho (usuário do instalador) → conflito, nada removido nem gravado', async () => {
  const ap = await aparelhoCadastro({ usuarios: [{ UserID: '345678', UserName: 'Zelador' }] });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: '345678',
      credencial: { senha: '345678', cartao: QR, modo: 'id_e_senha', nova: true },
    });
    assert.deepEqual(r, { ok: false, conflito: true, error: 'id ja existe no aparelho' });
    const escritas = ap.chamadas.filter((c) => !/action=list/.test(c.url));
    assert.deepEqual(escritas, [], 'só a leitura: nenhum removeMulti/insertMulti');
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll (regra 4): nova=true e o ID não existe → grava sem removeMulti do usuário', async () => {
  const ap = await aparelhoCadastro({ usuarios: [] });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: '456789',
      credencial: { senha: '456789', cartao: QR, modo: 'id_e_senha', nova: true },
    });
    assert.equal(r.ok, true);
    assert.ok(!ap.chamadas.some((c) => /AccessUser\.cgi\?action=removeMulti/.test(c.url)));
    assert.ok(ap.chamadas.some((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url)));
    assert.ok(ap.chamadas.some((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll (regra 4): nova=true e a leitura do aparelho falha → NUNCA remove; tenta só inserir (duplicado é recusado pelo aparelho)', async () => {
  const ap = await aparelhoCadastro({ listaQuebrada: true });
  try {
    await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: '567890',
      credencial: { senha: '567890', modo: 'id_e_senha', nova: true },
    });
    assert.ok(!ap.chamadas.some((c) => /removeMulti/.test(c.url)), 'nada removido');
    assert.ok(ap.chamadas.some((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll (regra 4): nova ausente/false (a nuvem já é dona do ID) mantém o replace (remove + insere) mesmo com o usuário lá', async () => {
  const ap = await aparelhoCadastro({ usuarios: [{ UserID: PIN, ValidFrom: 'x', ValidTo: 'y' }] });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'update', nome: 'V', externalId: PIN,
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha', nova: false },
    });
    assert.equal(r.ok, true);
    const iRem = ap.chamadas.findIndex((c) => /AccessUser\.cgi\?action=removeMulti/.test(c.url));
    const iIns = ap.chamadas.findIndex((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.ok(iRem >= 0 && iIns > iRem);
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll: cartão antigo do MESMO UserID (PIN reaproveitado em visita nova) sai antes do cartão novo; cartão de outro usuário fica', async () => {
  const ap = await aparelhoCadastro({
    cartoes: [
      { CardNo: '111111111111', UserID: PIN },
      { CardNo: '5550001', UserID: 'admin' },
    ],
  });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN,
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha' },
    });
    assert.equal(r.ok, true);
    const remCard = ap.chamadas.filter((c) => /AccessCard\.cgi\?action=removeMulti/.test(c.url));
    assert.equal(remCard.length, 1);
    assert.match(remCard[0].url, /CardNoList\[0\]=111111111111(&|$)/);
    assert.ok(!/5550001/.test(remCard[0].url), 'não toca no cartão de outro usuário');
    const iRem = ap.chamadas.indexOf(remCard[0]);
    const iIns = ap.chamadas.findIndex((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url));
    assert.ok(iIns > iRem, 'remove o velho antes de inserir o novo');
  } finally {
    await ap.fechar();
  }
});

test('C2 cartão recusado mantém PIN e rosto: ok:true com cartao "nao_gravado"; nada do PIN/QR no log', async () => {
  const ap = await aparelhoCadastro({ cartaoRecusado: true });
  const logs = capturarLogs();
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN, fotoBase64: 'Zm90bw==',
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha' },
    });
    assert.deepEqual(r, { ok: true, faceId: PIN, cartao: 'nao_gravado' });
    assert.equal(usuarioNoAparelho(ap, PIN), true, 'usuário (senha + rosto) fica');
    assert.ok(ap.chamadas.some((c) => /AccessFace\.cgi\?action=insertMulti/.test(c.url)), 'rosto subiu');
    const iIns = ap.chamadas.findIndex((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.ok(!ap.chamadas.slice(iIns).some((c) => /AccessUser\.cgi\?action=removeMulti/.test(c.url)), 'nada desfeito');
  } finally {
    logs.restaurar();
    await ap.fechar();
  }
  assert.ok(!logs.linhas.some((l) => l.includes(PIN) || l.includes(QR)), logs.linhas.join('\n'));
});

test('PIN enroll (A10): impressão inclui senha e cartão — mesmo cadastro não recria; cartão novo recria', async () => {
  const ap = await aparelhoCadastro({ usuarios: [{ UserID: '678901', ValidFrom: '2000-01-01 00:00:00', ValidTo: '2037-12-31 23:59:59' }] });
  try {
    const base = { type: 'update', nome: 'V', externalId: '678901', credencial: { senha: '678901', cartao: QR, modo: 'id_e_senha' } };
    assert.equal((await dahua.executar(ap.device, base)).ok, true);
    const r2 = await dahua.executar(ap.device, base);
    assert.equal(r2.semMudanca, true, 'mesma credencial: não recria');
    const r3 = await dahua.executar(ap.device, { ...base, credencial: { ...base.credencial, cartao: '123123123123' } });
    assert.equal(r3.ok, true);
    assert.notEqual(r3.semMudanca, true, 'cartão mudou: recria');
  } finally {
    await ap.fechar();
  }
});

test('PIN nos logs: enroll/remove de ID de credencial nunca imprimem o PIN', async () => {
  const ap = await aparelhoCadastro({ listaQuebrada: true });
  const logs = capturarLogs();
  try {
    await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, modo: 'id_e_senha' } });
  } finally {
    logs.restaurar();
    await ap.fechar();
  }
  const rm = await aparelhoRpc2((_c, req) =>
    /action=list/.test(req.url) ? { texto: JSON.stringify({ UserList: [] }) } : { texto: 'Error\r\nBad Request!\r\n' },
  );
  const logs2 = capturarLogs();
  try {
    await dahua.executar(rm.device, { type: 'remove', faceId: PIN });
  } finally {
    logs2.restaurar();
    await rm.fechar();
  }
  const todas = [...logs.linhas, ...logs2.linhas];
  assert.ok(todas.length > 0, 'os dois caminhos logam algo');
  assert.ok(!todas.some((l) => l.includes(PIN)), todas.join('\n'));
});

test('PIN remove: remover um ID de credencial também tira cartão que tenha sobrado com esse UserID', async () => {
  const ap = await aparelhoCadastro({ cartoes: [{ CardNo: '222222222222', UserID: PIN }, { CardNo: '9', UserID: '654321' }] });
  try {
    const r = await dahua.executar(ap.device, { type: 'remove', faceId: PIN });
    assert.equal(r.ok, true);
    const remCard = ap.chamadas.filter((c) => /AccessCard\.cgi\?action=removeMulti/.test(c.url));
    assert.equal(remCard.length, 1);
    assert.match(remCard[0].url, /CardNoList\[0\]=222222222222(&|$)/);
  } finally {
    await ap.fechar();
  }
});

test('capacidades do driver Dahua/Intelbras: { senha: "id_e_senha", qr: true }', () => {
  assert.deepEqual(dahua.capacidades, { senha: 'id_e_senha', qr: true });
});

// ---------- eventos ao vivo: AccessControl (senha/cartão/QR) ----------

function blocoAccessControl(dados) {
  return `--myboundary\r\nContent-Type: text/plain\r\n\r\nCode=AccessControl;action=Pulse;index=0;data=${JSON.stringify(dados)}\r\n`;
}
function blocoDoorFace(dados) {
  return `--myboundary\r\nContent-Type: text/plain\r\n\r\nCode=_DoorFace_;action=Pulse;index=0;data=${JSON.stringify(dados)}\r\n`;
}
function consumir(buf) {
  const eventos = [];
  const resto = dahua.consumeDahuaEvents(buf, (e) => eventos.push(e));
  return { eventos, resto };
}

test('AccessControl ao vivo: Method 21 → { UserID, metodo: "senha" }; 0 e 26 também são senha', () => {
  for (const Method of [21, 0, 26]) {
    const { eventos } = consumir(blocoAccessControl({ Status: 1, UserID: PIN, ErrorCode: 0, Method, CardNo: '' }));
    assert.deepEqual(eventos, [{ UserID: PIN, metodo: 'senha' }], `Method ${Method}`);
  }
});

test('AccessControl ao vivo: Method 14 e 43 → "qr"; 1 → "cartao" (o evento não carrega o número do cartão)', () => {
  const casos = { 14: 'qr', 43: 'qr', 1: 'cartao' };
  for (const [Method, metodo] of Object.entries(casos)) {
    const { eventos } = consumir(blocoAccessControl({ Status: 1, UserID: PIN, ErrorCode: 0, Method: Number(Method), CardNo: QR }));
    assert.deepEqual(eventos, [{ UserID: PIN, metodo }], `Method ${Method}`);
  }
});

test('AccessControl ao vivo: Method 15 (rosto) é ignorado — o _DoorFace_ já conta; rosto + AccessControl 15 = UM evento', () => {
  const face = { UserID: 'pessoa_3', Similarity: 91, CardNo: '' };
  const { eventos } = consumir(
    blocoDoorFace(face) + blocoAccessControl({ Status: 1, UserID: 'pessoa_3', ErrorCode: 0, Method: 15 }),
  );
  assert.deepEqual(eventos, [face]);
});

test('AccessControl ao vivo: negado (Status 0 / ErrorCode ≠ 0), sem UserID ou Method desconhecido → ignorado', () => {
  for (const dados of [
    { Status: 0, UserID: PIN, ErrorCode: 0, Method: 21 },
    { Status: 1, UserID: PIN, ErrorCode: 16, Method: 21 },
    { Status: 0, UserID: PIN, ErrorCode: 96, Method: 21 },
    { Status: 1, UserID: '', ErrorCode: 0, Method: 21 },
    { Status: 1, ErrorCode: 0, Method: 21 },
    { Status: 1, UserID: PIN, ErrorCode: 0, Method: 99 },
    { Status: 1, UserID: PIN, ErrorCode: 0, Method: 4 }, // 4 = abertura remota na tabela da Dahua
    { Status: 1, UserID: PIN, ErrorCode: 0 },
  ]) {
    assert.deepEqual(consumir(blocoAccessControl(dados)).eventos, [], JSON.stringify(dados));
  }
});

test('AccessControl ao vivo: ordem preservada entre rosto e senha; JSON pela metade espera o resto', () => {
  const a = blocoDoorFace({ UserID: 'pessoa_1', Similarity: 90 });
  const b = blocoAccessControl({ Status: 1, UserID: PIN, ErrorCode: 0, Method: 21 });
  const c = blocoDoorFace({ UserID: 'pessoa_2', Similarity: 88 });
  const tudo = a + b + c;
  const corte = tudo.indexOf('"Method"');
  const p1 = consumir(tudo.slice(0, corte));
  assert.deepEqual(p1.eventos.map((e) => e.UserID), ['pessoa_1']);
  const p2 = consumir(p1.resto + tudo.slice(corte));
  assert.deepEqual(p2.eventos.map((e) => e.metodo || 'face'), ['senha', 'face']);
  assert.deepEqual(p2.eventos.map((e) => e.UserID), [PIN, 'pessoa_2']);
});

test('AccessControl ao vivo: outro código com o mesmo prefixo (AccessControlXyz) não é lido como acesso', () => {
  const buf = `--myboundary\r\n\r\nCode=AccessControlXyz;action=Pulse;index=0;data=${JSON.stringify({ Status: 1, UserID: PIN, ErrorCode: 0, Method: 21 })}\r\n`;
  assert.deepEqual(consumir(buf).eventos, []);
});

// ---------- replay (AccessControlCardRec) ----------

test('replay: metodo pelo Method do registro (21 → senha, 14 → qr, 1 → cartao, 15/ausente → face)', () => {
  const dev = { id: 9100, nome: 'Falso' };
  const janela = [
    { RecNo: '10', UserID: PIN, CreateTime: '1765600000', ErrorCode: '0', Method: '21' },
    { RecNo: '11', UserID: PIN, CreateTime: '1765600010', ErrorCode: '0', Method: '14', CardNo: QR },
    { RecNo: '12', UserID: '765432', CreateTime: '1765600020', ErrorCode: '0', Method: '1' },
    { RecNo: '13', UserID: 'pessoa_4', CreateTime: '1765600030', ErrorCode: '0', Method: '15' },
    { RecNo: '14', UserID: 'pessoa_5', CreateTime: '1765600040', ErrorCode: '0' },
  ];
  const eventos = dahua.eventosDoReplay(dev, janela);
  assert.deepEqual(eventos.map((e) => e.metodo), ['senha', 'qr', 'cartao', 'face', 'face']);
  assert.deepEqual(eventos.map((e) => e._marca), [10, 11, 12, 13, 14]);
  assert.equal(eventos[0].UserID, PIN);
});

test('replay: registro negado/sem UserID é ignorado e o log NÃO mostra PIN, número do QR nem senha', () => {
  const dev = { id: 9101, nome: 'Falso' };
  const logs = capturarLogs();
  let eventos;
  try {
    eventos = dahua.eventosDoReplay(dev, [
      { RecNo: '20', UserID: PIN, CreateTime: '1765600000', ErrorCode: '16', Method: '21', Password: PIN },
      { RecNo: '21', UserID: '', CreateTime: '1765600001', ErrorCode: '0', Method: '14', CardNo: QR },
    ]);
  } finally {
    logs.restaurar();
  }
  assert.deepEqual(eventos, []);
  assert.equal(logs.linhas.length, 2);
  assert.ok(!logs.linhas.some((l) => l.includes(PIN) || l.includes(QR)), logs.linhas.join('\n'));
});

test('PIN enroll (regra 4): nova=true reenviado depois de ESTE agente já ter gravado o usuário (resultado perdido) não vira conflito', async () => {
  const usuarios = [];
  const ap = await aparelhoRpc2((_c, req) => {
    if (/AccessUser\.cgi\?action=list/.test(req.url)) return { texto: JSON.stringify({ UserList: usuarios }) };
    if (/AccessUser\.cgi\?action=insertMulti/.test(req.url)) usuarios.splice(0, usuarios.length, { UserID: '789012', ValidFrom: '2000-01-01 00:00:00', ValidTo: '2037-12-31 23:59:59' });
    return { texto: 'OK\r\n' };
  });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '789012', credencial: { senha: '789012', modo: 'id_e_senha', nova: true } };
    assert.equal((await dahua.executar(ap.device, cmd)).ok, true);
    const r2 = await dahua.executar(ap.device, cmd);
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.notEqual(r2.conflito, true);
  } finally {
    await ap.fechar();
  }
});

test('PIN enroll: credencial sem senha é recusada SEM falar com o aparelho', async () => {
  const ap = await aparelhoCadastro();
  try {
    for (const credencial of [{}, { senha: '' }, { senha: '   ', cartao: QR }, { senha: 123456 }]) {
      const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: PIN, credencial });
      assert.equal(r.ok, false, JSON.stringify(credencial));
      assert.match(r.error, /credencial/);
    }
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

// ---------- revisão 1: credencial meio gravada e cartão antigo fail-closed ----------

const usuarioNoAparelho = (ap, id) => ap.estado.usuarios.some((u) => u.UserID === id);
const iUlt = (ap, re) => ap.chamadas.map((c) => re.test(c.url)).lastIndexOf(true);

test('rev1 rollback: rosto recusado com credencial → o usuário (que já abriria pelo PIN) é desfeito; ok:false', async () => {
  const ap = await aparelhoCadastro({ rostoRecusado: true });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN, fotoBase64: 'Zm90bw==',
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha', nova: true },
    });
    assert.equal(r.ok, false);
    assert.notEqual(r.conflito, true);
    assert.equal(usuarioNoAparelho(ap, PIN), false, 'usuário desfeito');
    assert.ok(iUlt(ap, /AccessUser\.cgi\?action=removeMulti/) > iUlt(ap, /AccessUser\.cgi\?action=insertMulti/));
    assert.ok(!ap.chamadas.some((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url)), 'cartão não gravado');
  } finally {
    await ap.fechar();
  }
});

test('C2 cartão recusado (nova=true) → usuário fica (nao_gravado); reenvio nova=true não é conflito', async () => {
  const ap = await aparelhoCadastro({ cartaoRecusado: true });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '135790', credencial: { senha: '135790', cartao: QR, modo: 'id_e_senha', nova: true } };
    const r = await dahua.executar(ap.device, cmd);
    assert.deepEqual(r, { ok: true, faceId: '135790', cartao: 'nao_gravado' });
    assert.equal(usuarioNoAparelho(ap, '135790'), true, 'usuário fica com o PIN');
    // Reenvio sem cartão (aparelho que deixou de ler QR): grava, sem conflito.
    const r2 = await dahua.executar(ap.device, { ...cmd, credencial: { senha: '135790', modo: 'id_e_senha', nova: true } });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(usuarioNoAparelho(ap, '135790'), true);
  } finally {
    await ap.fechar();
  }
});

test('rev1 rollback: rosto recusado e reenvio nova=true SEM foto → grava, sem conflito', async () => {
  const ap = await aparelhoCadastro({ rostoRecusado: true });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '246801', fotoBase64: 'Zm90bw==', credencial: { senha: '246801', modo: 'id_e_senha', nova: true } };
    assert.equal((await dahua.executar(ap.device, cmd)).ok, false);
    const r2 = await dahua.executar(ap.device, { ...cmd, fotoBase64: undefined });
    assert.equal(r2.ok, true, JSON.stringify(r2));
  } finally {
    await ap.fechar();
  }
});

test('rev1 rollback: desfazer falha → usuário fica marcado como nosso; reenvio nova=true não vira conflito', async () => {
  const ap = await aparelhoCadastro({ rostoRecusado: true, desfazerFalha: true });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '357913', fotoBase64: 'Zm90bw==', credencial: { senha: '357913', modo: 'id_e_senha', nova: true } };
    assert.equal((await dahua.executar(ap.device, cmd)).ok, false);
    assert.equal(usuarioNoAparelho(ap, '357913'), true, 'o fake recusou o desfazer');
    const r2 = await dahua.executar(ap.device, { ...cmd, fotoBase64: undefined });
    assert.notEqual(r2.conflito, true, JSON.stringify(r2));
  } finally {
    await ap.fechar();
  }
});

test('rev1 regra 4: nova=true e a memória A10 diz que o usuário é nosso → replace (remove + insere), não conflito', async () => {
  const ap = await aparelhoCadastro();
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '468024', userTimes: 2, credencial: { senha: '468024', modo: 'id_e_senha', nova: true } };
    assert.equal((await dahua.executar(ap.device, cmd)).ok, true);
    const antes = ap.chamadas.length;
    const r2 = await dahua.executar(ap.device, { ...cmd, nome: 'Outro nome' });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const depois = ap.chamadas.slice(antes);
    const iRem = depois.findIndex((c) => /AccessUser\.cgi\?action=removeMulti/.test(c.url));
    const iIns = depois.findIndex((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url));
    assert.ok(iRem >= 0 && iIns > iRem, 'replace');
    assert.equal(ap.estado.usuarios.find((u) => u.UserID === '468024').UserName, 'Outro nome');
  } finally {
    await ap.fechar();
  }
});

for (const [rotulo, opcoes] of [
  ['consulta de cartões HTTP 404 (firmware sem a consulta)', { listaCartoes: 'http404' }],
  ['consulta de cartões HTTP 500', { listaCartoes: 'http500' }],
  ['consulta de cartões não interpretável', { listaCartoes: 'lixo' }],
  ['consulta de cartões cheia (1024, inconclusiva)', { listaCartoes: 'cheia' }],
]) {
  test(`rev2 conferência que não roda: ${rotulo} → fica o PIN (Password) e o rosto, sem cartão novo, cartao:'nao_gravado'`, async () => {
    const ap = await aparelhoCadastro(opcoes);
    try {
      const r = await dahua.executar(ap.device, {
        type: 'enroll', nome: 'V', externalId: PIN, fotoBase64: 'Zm90bw==',
        credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha' },
      });
      assert.deepEqual(r, { ok: true, faceId: PIN, cartao: 'nao_gravado' });
      const u = ap.estado.usuarios.find((x) => x.UserID === PIN);
      assert.ok(u, 'usuário mantido');
      assert.equal(u.Password, PIN);
      assert.ok(ap.chamadas.some((c) => /AccessFace\.cgi\?action=insertMulti/.test(c.url)), 'rosto gravado');
      assert.ok(!ap.chamadas.some((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url)), 'cartão novo não gravado');
    } finally {
      await ap.fechar();
    }
  });
}

test('rev2 fail-closed: cartão antigo CONFIRMADO no usuário depois de remover → usuário desfeito, ok:false, erro sem números', async () => {
  const ap = await aparelhoCadastro({ cartoes: [{ CardNo: '111111111111', UserID: PIN }], cartaoNaoSai: true });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN,
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha', cartoesAntigos: ['111111111111'] },
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /cart/);
    assert.ok(!/\d{6}/.test(r.error), r.error);
    assert.ok(!ap.chamadas.some((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url)));
    assert.equal(usuarioNoAparelho(ap, PIN), false, 'usuário desfeito');
  } finally {
    await ap.fechar();
  }
});

test('rev2 fail-closed também SEM cartão novo: cartão antigo confirmado que não sai → usuário desfeito', async () => {
  const ap = await aparelhoCadastro({ cartoes: [{ CardNo: '111111111111', UserID: PIN }], cartaoNaoSai: true });
  try {
    const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, modo: 'id_e_senha' } });
    assert.equal(r.ok, false);
    assert.equal(usuarioNoAparelho(ap, PIN), false);
  } finally {
    await ap.fechar();
  }
});

test('rev2 cartoesAntigos: saem por número (um por chamada) ANTES do cartão novo; cartão gravado → cartao:"gravado"; números fora do log', async () => {
  const ap = await aparelhoCadastro({ cartoes: [{ CardNo: '222222222222', UserID: 'outro' }] });
  const logs = capturarLogs();
  let r;
  try {
    r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN,
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha', cartoesAntigos: ['444444444444', '555555555555', ''] },
    });
  } finally {
    logs.restaurar();
    await ap.fechar();
  }
  assert.deepEqual(r, { ok: true, faceId: PIN, cartao: 'gravado' });
  const rem = ap.chamadas.filter((c) => /AccessCard\.cgi\?action=removeMulti/.test(c.url));
  // Cada número antigo sai nas duas formas (hexadecimal do SS 3530 e decimal).
  assert.deepEqual(rem.map((c) => c.url.split('CardNoList[0]=')[1]), ['677AF4071C', '444444444444', '8159B108E3', '555555555555']);
  const iIns = ap.chamadas.findIndex((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url));
  assert.ok(ap.chamadas.indexOf(rem[3]) < iIns);
  assert.ok(!logs.linhas.some((l) => /444444444444|555555555555|987654321098|677AF4071C|8159B108E3|E5F4C8F3CA|123456/.test(l)), logs.linhas.join('\n'));
});

test('rev2 cartoesAntigos: removidos mesmo quando o firmware não tem a consulta de cartões (404)', async () => {
  const ap = await aparelhoCadastro({ listaCartoes: 'http404', cartoes: [{ CardNo: '666666666666', UserID: PIN }] });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN,
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha', cartoesAntigos: ['666666666666'] },
    });
    assert.equal(r.ok, true);
    assert.equal(r.cartao, 'nao_gravado');
    assert.deepEqual(ap.estado.cartoes, [], 'o cartão antigo saiu pelo número');
  } finally {
    await ap.fechar();
  }
});

test('rev2: sem cartão pedido, o resultado não traz o campo cartao', async () => {
  const ap = await aparelhoCadastro();
  try {
    const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, modo: 'id_e_senha' } });
    assert.deepEqual(r, { ok: true, faceId: PIN });
  } finally {
    await ap.fechar();
  }
});

test('rev1: SEM cartão novo, consulta de cartões falhar não bloqueia (melhor esforço)', async () => {
  const ap = await aparelhoCadastro({ listaCartoes: 'http500' });
  try {
    const r = await dahua.executar(ap.device, { type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, modo: 'id_e_senha' } });
    assert.equal(r.ok, true);
    assert.equal(usuarioNoAparelho(ap, PIN), true);
  } finally {
    await ap.fechar();
  }
});

test('rev1 remove_users (varredura): ID de credencial sai com o cartão; ID não numérico não consulta cartão', async () => {
  const ap = await aparelhoCadastro({
    usuarios: [{ UserID: PIN }, { UserID: 'pessoa_1' }],
    cartoes: [{ CardNo: '333333333333', UserID: PIN }, { CardNo: '44', UserID: 'pessoa_1' }],
  });
  try {
    const r = await dahua.executar(ap.device, { type: 'remove_users', faceIds: [PIN, 'pessoa_1'] });
    assert.equal(r.ok, true);
    assert.deepEqual(ap.estado.cartoes.map((c) => c.CardNo), ['44']);
    const consultas = ap.chamadas.filter((c) => /name=AccessControlCard&/.test(c.url));
    assert.ok(consultas.length > 0 && consultas.every((c) => /condition\.UserID=123456&/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

// ---------- revisão 3: exceção depois do insert, restante fail-closed, nao_gravado marca ----------

test('rev3: conexão cai na subida do ROSTO (lanRequest rejeita) → usuário desfeito, ok:false (não lança)', async () => {
  const ap = await aparelhoCadastro({ derrubarRosto: true });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN, fotoBase64: 'Zm90bw==',
      credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha', nova: true },
    });
    assert.equal(r.ok, false);
    assert.ok(!r.error.includes(PIN) && !r.error.includes(QR), r.error);
    assert.equal(usuarioNoAparelho(ap, PIN), false, 'usuário desfeito');
    // Reenvio nova=true sem foto: sem conflito.
    const r2 = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, modo: 'id_e_senha', nova: true },
    });
    assert.equal(r2.ok, true, JSON.stringify(r2));
  } finally {
    await ap.fechar();
  }
});

test('rev3: conexão cai na gravação do CARTÃO → usuário desfeito, ok:false', async () => {
  const ap = await aparelhoCadastro({ derrubarCartao: true });
  try {
    const r = await dahua.executar(ap.device, {
      type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha' },
    });
    assert.equal(r.ok, false);
    assert.equal(usuarioNoAparelho(ap, PIN), false, 'usuário desfeito');
  } finally {
    await ap.fechar();
  }
});

test('rev3: morador (sem credencial) com conexão caindo no rosto continua lançando como antes', async () => {
  const ap = await aparelhoCadastro({ derrubarRosto: true });
  try {
    await assert.rejects(dahua.executar(ap.device, { type: 'enroll', nome: 'M', externalId: 'morador_9', fotoBase64: 'Zm90bw==' }));
  } finally {
    await ap.fechar();
  }
});

for (const [rotulo, opcoes] of [
  ['a remoção do cartão antigo derruba a conexão', { derrubarRemocaoCartao: true }],
  ['a releitura depois de remover vem ilegível', { releituraLixo: true }],
]) {
  test(`rev3 fail-closed: cartão antigo CONFIRMADO e ${rotulo} → restante, usuário desfeito, ok:false`, async () => {
    const ap = await aparelhoCadastro({ cartoes: [{ CardNo: '111111111111', UserID: PIN }], ...opcoes });
    try {
      const r = await dahua.executar(ap.device, {
        type: 'enroll', nome: 'V', externalId: PIN, credencial: { senha: PIN, cartao: QR, modo: 'id_e_senha' },
      });
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.ok(!ap.chamadas.some((c) => /AccessCard\.cgi\?action=insertMulti/.test(c.url)), 'cartão novo não gravado');
      assert.equal(usuarioNoAparelho(ap, PIN), false, 'usuário desfeito');
    } finally {
      await ap.fechar();
    }
  });
}

test('rev3 nao_gravado marca o usuário como nosso: reenvio nova=true não é conflito e nunca vira semMudanca (QR tentado de novo)', async () => {
  const ap = await aparelhoCadastro({ listaCartoes: 'http404' });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '112233', credencial: { senha: '112233', cartao: QR, modo: 'id_e_senha', nova: true } };
    const r1 = await dahua.executar(ap.device, cmd);
    assert.deepEqual(r1, { ok: true, faceId: '112233', cartao: 'nao_gravado' });
    // O ok:true se perdeu: a nuvem reenvia com nova=true.
    const antes = ap.chamadas.length;
    const r2 = await dahua.executar(ap.device, cmd);
    assert.notEqual(r2.conflito, true, JSON.stringify(r2));
    assert.notEqual(r2.semMudanca, true, 'nao_gravado nunca vira semMudanca');
    assert.equal(r2.ok, true);
    assert.ok(ap.chamadas.slice(antes).some((c) => /AccessUser\.cgi\?action=insertMulti/.test(c.url)), 'regravou (tentou o QR de novo)');
  } finally {
    await ap.fechar();
  }
});

// ---------- modo_verificacao ----------

/** Aparelho falso com o AccessControl[0].Method em memória (INI do configManager). */
async function aparelhoModo(inicial, { recusarSet = false } = {}) {
  let method = inicial;
  const ap = await aparelhoRpc2((corpo, req) => {
    if (req.url.includes('configManager.cgi?action=getConfig&name=AccessControl')) {
      return { texto: `table.AccessControl[0].Method=${method}\r\ntable.AccessControl[0].OpenDoorAudioPath=\r\n` };
    }
    const m = /action=setConfig&AccessControl\[0\]\.Method=(\d+)/.exec(req.url);
    if (m) {
      if (recusarSet) return { status: 400, texto: 'Error' };
      method = Number(m[1]);
      return { texto: 'OK' };
    }
    return { status: 404 };
  });
  return ap;
}

test('modo_verificacao ler: Method 35 aceita senha/cartão; 32 também; 1 (só rosto) não — e nunca grava', async () => {
  for (const [m, esperado] of [[35, true], [32, true], [1, false], [0, false], [4, false]]) {
    const ap = await aparelhoModo(m);
    try {
      const r = await dahua.executar(ap.device, { type: 'modo_verificacao', acao: 'ler' });
      assert.equal(r.ok, true);
      assert.equal(r.aceitaSenhaCartao, esperado, `Method ${m}`);
      assert.ok(!ap.chamadas.some((c) => /setConfig/.test(c.url)), 'ler nunca altera o aparelho');
    } finally {
      await ap.fechar();
    }
  }
});

test('modo_verificacao ajustar: grava Method=35, relê e devolve o estado novo', async () => {
  const ap = await aparelhoModo(1);
  try {
    const r = await dahua.executar(ap.device, { type: 'modo_verificacao', acao: 'ajustar' });
    assert.equal(r.ok, true);
    assert.equal(r.aceitaSenhaCartao, true);
    assert.ok(ap.chamadas.some((c) => /setConfig&AccessControl\[0\]\.Method=35/.test(c.url)));
  } finally {
    await ap.fechar();
  }
});

test('modo_verificacao ajustar: aparelho recusa → ok:false', async () => {
  const ap = await aparelhoModo(1, { recusarSet: true });
  try {
    const r = await dahua.executar(ap.device, { type: 'modo_verificacao', acao: 'ajustar' });
    assert.equal(r.ok, false);
  } finally {
    await ap.fechar();
  }
});

test('modo_verificacao ler: resposta sem Method (HTML/404) → ok:false, nunca aceitaSenhaCartao inventado', async () => {
  const ap = await aparelhoRpc2(() => ({ texto: '<html>login</html>' }));
  try {
    const r = await dahua.executar(ap.device, { type: 'modo_verificacao', acao: 'ler' });
    assert.equal(r.ok, false);
    assert.equal(r.aceitaSenhaCartao, undefined);
  } finally {
    await ap.fechar();
  }
});

test('modo_verificacao: ação desconhecida → ok:false sem falar com o aparelho', async () => {
  const ap = await aparelhoModo(35);
  try {
    const r = await dahua.executar(ap.device, { type: 'modo_verificacao', acao: 'apagar' });
    assert.equal(r.ok, false);
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

// ---------- onda final: I1 (timeout no próprio insert do usuário) ----------

test('I1 insert do usuário com ID confirmado livre dá timeout (aplicado no aparelho) → desfaz e devolve ok:false sem conflito; reenvio nova=true grava', async () => {
  const ap = await aparelhoCadastro({ usuarios: [], derrubarInsertUsuario: true });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '624680', fotoBase64: 'Zm90bw==', credencial: { senha: '624680', modo: 'id_e_senha', nova: true } };
    const r = await dahua.executar(ap.device, cmd);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.notEqual(r.conflito, true);
    assert.ok(!String(r.error).includes('624680'), r.error);
    assert.equal(usuarioNoAparelho(ap, '624680'), false, 'usuário criado pelo insert foi desfeito');
  } finally {
    await ap.fechar();
  }
});

test('I1 insert com timeout e o desfazer também falha → fica marcado como nosso: reenvio nova=true substitui (não é conflito)', async () => {
  const ap = await aparelhoCadastro({ usuarios: [], derrubarInsertUsuario: true, desfazerFalha: true });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '624682', credencial: { senha: '624682', modo: 'id_e_senha', nova: true } };
    const r = await dahua.executar(ap.device, cmd);
    assert.equal(r.ok, false);
    assert.notEqual(r.conflito, true);
    assert.equal(usuarioNoAparelho(ap, '624682'), true, 'desfazer falhou: usuário segue lá');
    const r2 = await dahua.executar(ap.device, cmd);
    assert.notEqual(r2.conflito, true, JSON.stringify(r2));
  } finally {
    await ap.fechar();
  }
});

test('I1 insert recusado (HTTP 400) com ID livre → ok:false e o ID NÃO fica marcado como nosso (usuário manual criado depois dá conflito)', async () => {
  const ap = await aparelhoCadastro({ usuarios: [], insertUsuarioRecusado: true });
  try {
    const cmd = { type: 'enroll', nome: 'V', externalId: '624684', credencial: { senha: '624684', modo: 'id_e_senha', nova: true } };
    const r = await dahua.executar(ap.device, cmd);
    assert.equal(r.ok, false);
    // O instalador cadastra o número à mão depois: o próximo envio nova=true tem de dar conflito.
    ap.estado.usuarios.push({ UserID: '624684', UserName: 'Zelador' });
    const r2 = await dahua.executar(ap.device, cmd);
    assert.deepEqual(r2, { ok: false, conflito: true, error: 'id ja existe no aparelho' });
  } finally {
    await ap.fechar();
  }
});
