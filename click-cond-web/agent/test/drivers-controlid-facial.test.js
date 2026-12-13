'use strict';

/**
 * agent/src/drivers/controlid-facial.js — só o DEFENSIVO, contra um aparelho
 * FALSO (servidor HTTP local em 127.0.0.1): o driver confere o status HTTP
 * de create_objects / modify_objects / user_set_image e recusa faceId não
 * numérico sem falar com o aparelho. O protocolo em si (campos, upsert por
 * registration) não é exercitado aqui — fica para a bancada. A validade
 * (begin_time/end_time, A2) é conferida só no corpo enviado.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const controlid = require('../src/drivers/controlid-facial');

/** Aparelho falso: `respostas` mapeia o caminho (.fcgi) para { status, json }. */
function aparelho(respostas = {}) {
  return new Promise((resolve) => {
    const chamadas = [];
    const server = http.createServer((req, res) => {
      const caminho = req.url.split('?')[0];
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let corpo = null;
        try {
          corpo = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          /* binário (foto) */
        }
        chamadas.push({ caminho, url: req.url, corpo });
        const padrao = {
          '/login.fcgi': { status: 200, json: { session: 'sess1' } },
          '/create_objects.fcgi': { status: 200, json: { ids: [77] } },
          '/modify_objects.fcgi': { status: 200, json: { changes: 1 } },
          '/destroy_objects.fcgi': { status: 200, json: { changes: 1 } },
          '/user_set_image.fcgi': { status: 200, json: { success: true } },
        };
        const r0 = respostas[caminho]; const r = (typeof r0 === 'function' ? r0(corpo) : r0) || padrao[caminho] || { status: 404, json: {} };
        // Aplica e derruba a conexão sem responder (timeout/ECONNRESET do lado do agente).
        if (r.derrubar) return req.socket.destroy();
        if (r.texto !== undefined) {
          res.writeHead(r.status, { 'Content-Type': 'text/plain' });
          return res.end(r.texto);
        }
        res.writeHead(r.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(r.json ?? {}));
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        chamadas,
        device: { id: 9500, nome: 'Falso Control iD', fabricante: 'control_id', ip: '127.0.0.1', porta: port },
        fechar: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

const FOTO = Buffer.from('jpeg-falso').toString('base64');

test('enroll: caminho feliz devolve o id interno como faceId', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: 'morador_42', nome: 'Fulano', fotoBase64: FOTO });
    assert.deepEqual(r, { ok: true, faceId: '77' });
    assert.deepEqual(ap.chamadas.map((c) => c.caminho), ['/login.fcgi', '/create_objects.fcgi', '/user_set_image.fcgi']);
  } finally {
    await ap.fechar();
  }
});

test('enroll: create_objects recusado (HTTP 4xx/5xx) → ok:false com o status, sem tentar subir a foto', async () => {
  const ap = await aparelho({ '/create_objects.fcgi': { status: 500, json: { error: 'disk full' } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: 'morador_42', nome: 'Fulano', fotoBase64: FOTO });
    assert.equal(r.ok, false);
    assert.equal(r.statusCode, 500);
    assert.match(r.error, /create_objects.*HTTP 500/);
    assert.ok(!ap.chamadas.some((c) => c.caminho === '/user_set_image.fcgi'));
  } finally {
    await ap.fechar();
  }
});

test('enroll: user_set_image recusado (HTTP 400) → ok:false com erro claro, não ok:true cego', async () => {
  const ap = await aparelho({ '/user_set_image.fcgi': { status: 400, json: { error: 'Face not detected' } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: 'morador_42', nome: 'Fulano', fotoBase64: FOTO });
    assert.equal(r.ok, false);
    assert.equal(r.statusCode, 400);
    assert.match(r.error, /user_set_image.*HTTP 400/);
    assert.equal(r.faceId, '77', 'o usuário foi criado: o id volta junto para a nuvem saber');
  } finally {
    await ap.fechar();
  }
});

test('enroll: user_set_image HTTP 200 com success:false → ok:false (o aparelho disse que não gravou o rosto)', async () => {
  const ap = await aparelho({ '/user_set_image.fcgi': { status: 200, json: { success: false, errors: [{ code: 2, message: 'Face not detected' }] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: 'morador_42', nome: 'Fulano', fotoBase64: FOTO });
    assert.equal(r.ok, false);
    assert.match(r.error, /user_set_image/);
    assert.match(r.error, /Face not detected/);
  } finally {
    await ap.fechar();
  }
});

test('enroll: sem externalId e sem faceId é recusado sem falar com o aparelho (não cria a matrícula "undefined")', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', nome: 'Fulano' });
    assert.equal(r.ok, false);
    assert.match(r.error, /externalId|faceId/);
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

test('update: modify_objects recusado → ok:false; não segue para a foto', async () => {
  const ap = await aparelho({ '/modify_objects.fcgi': { status: 500, json: {} } });
  try {
    const r = await controlid.executar(ap.device, { type: 'update', faceId: '77', nome: 'Novo Nome', fotoBase64: FOTO });
    assert.equal(r.ok, false);
    assert.equal(r.statusCode, 500);
    assert.match(r.error, /modify_objects.*HTTP 500/);
    assert.ok(!ap.chamadas.some((c) => c.caminho === '/user_set_image.fcgi'));
  } finally {
    await ap.fechar();
  }
});

test('update: user_set_image recusado → ok:false', async () => {
  const ap = await aparelho({ '/user_set_image.fcgi': { status: 413, json: {} } });
  try {
    const r = await controlid.executar(ap.device, { type: 'update', faceId: '77', fotoBase64: FOTO });
    assert.equal(r.ok, false);
    assert.equal(r.statusCode, 413);
    assert.match(r.error, /user_set_image.*HTTP 413/);
  } finally {
    await ap.fechar();
  }
});

test('update: caminho feliz continua ok:true com o mesmo faceId e o filtro where numérico', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, { type: 'update', faceId: '77', nome: 'Novo Nome', fotoBase64: FOTO });
    assert.deepEqual(r, { ok: true, faceId: '77' });
    const modify = ap.chamadas.find((c) => c.caminho === '/modify_objects.fcgi');
    assert.deepEqual(modify.corpo.where, { users: { id: 77 } });
  } finally {
    await ap.fechar();
  }
});

test('update/remove: faceId NÃO numérico é recusado com ok:false SEM chamar o aparelho (NaN viraria `id: null` no where)', async () => {
  const ap = await aparelho();
  try {
    for (const faceId of ['abc', '', '  ', undefined, null, '12abc', '1.5', '-3', NaN, {}]) {
      for (const type of ['update', 'remove']) {
        const r = await controlid.executar(ap.device, { type, faceId, nome: 'X', fotoBase64: FOTO });
        assert.equal(r.ok, false, `${type} faceId=${String(faceId)}`);
        assert.match(r.error, /faceId/, `${type} faceId=${String(faceId)}`);
      }
    }
    assert.equal(ap.chamadas.length, 0, 'nem login');
  } finally {
    await ap.fechar();
  }
});

test('remove: faceId numérico (string ou número) segue normal', async () => {
  const ap = await aparelho();
  try {
    assert.deepEqual(await controlid.executar(ap.device, { type: 'remove', faceId: '77' }), { ok: true, statusCode: 200 });
    assert.deepEqual(await controlid.executar(ap.device, { type: 'remove', faceId: 78 }), { ok: true, statusCode: 200 });
    const destroys = ap.chamadas.filter((c) => c.caminho === '/destroy_objects.fcgi' && c.corpo.object === 'users');
    assert.deepEqual(destroys.map((c) => c.corpo.where.users.id), [77, 78]);
  } finally {
    await ap.fechar();
  }
});

test('remove_users: id não numérico no lote conta como falha daquele item, sem derrubar os outros nem chamar o aparelho por ele', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, { type: 'remove_users', faceIds: ['77', 'morador_9'] });
    assert.equal(r.ok, false);
    assert.match(r.error, /1\/2/);
    const destroys = ap.chamadas.filter((c) => c.caminho === '/destroy_objects.fcgi' && c.corpo.object === 'users');
    assert.deepEqual(destroys.map((c) => c.corpo.where.users.id), [77]);
  } finally {
    await ap.fechar();
  }
});

// ---------- Q4: com 2+ Control iD, o face_id salvo é o id interno de UM aparelho ----------

/** Usuários do aparelho falso: 77 é OUTRA pessoa (o id que o 1º aparelho deu ao morador_42). */
const USUARIOS = {
  '/load_objects.fcgi': {
    status: 200,
    json: {
      users: [
        { id: 5, name: 'Fulano', registration: 'morador_42' },
        { id: 77, name: 'Outra pessoa', registration: 'morador_9' },
      ],
    },
  },
};

test('Q4 update: com externalId, resolve o usuário pela matrícula NESTE aparelho (nunca pelo id do outro aparelho)', async () => {
  const ap = await aparelho(USUARIOS);
  try {
    const r = await controlid.executar(ap.device, {
      type: 'update', faceId: '77', externalId: 'morador_42', nome: 'Fulano Novo', fotoBase64: FOTO,
    });
    assert.deepEqual(r, { ok: true, faceId: '5' });
    const load = ap.chamadas.find((c) => c.caminho === '/load_objects.fcgi');
    assert.deepEqual(load.corpo.where, { users: { registration: 'morador_42' } });
    const modify = ap.chamadas.find((c) => c.caminho === '/modify_objects.fcgi');
    assert.deepEqual(modify.corpo.where, { users: { id: 5 } });
    const foto = ap.chamadas.find((c) => c.caminho === '/user_set_image.fcgi');
    assert.match(foto.url, /user_id=5&/);
    assert.ok(!ap.chamadas.some((c) => JSON.stringify(c.corpo ?? '').includes('"id":77') || /user_id=77/.test(c.url)), 'o 77 (outra pessoa) não é tocado');
  } finally {
    await ap.fechar();
  }
});

test('Q4 update: pessoa ainda não está NESTE aparelho → é criada aqui com a matrícula (não modifica o id de outro)', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [{ id: 77, registration: 'morador_9' }] } } });
  try {
    const r = await controlid.executar(ap.device, {
      type: 'update', faceId: '77', externalId: 'morador_42', nome: 'Fulano', fotoBase64: FOTO,
    });
    assert.deepEqual(r, { ok: true, faceId: '77' }, 'o create do aparelho falso devolve o id 77');
    assert.ok(!ap.chamadas.some((c) => c.caminho === '/modify_objects.fcgi'));
    const create = ap.chamadas.find((c) => c.caminho === '/create_objects.fcgi');
    assert.deepEqual(create.corpo.values, [{ name: 'Fulano', registration: 'morador_42', begin_time: 0, end_time: 0 }]);
  } finally {
    await ap.fechar();
  }
});

test('Q4 update/remove: faceId no nosso formato (gravado por um Dahua do mesmo condomínio) também resolve pela matrícula', async () => {
  const ap = await aparelho(USUARIOS);
  try {
    assert.deepEqual(await controlid.executar(ap.device, { type: 'update', faceId: 'morador_42', nome: 'F' }), { ok: true, faceId: '5' });
    assert.deepEqual(await controlid.executar(ap.device, { type: 'remove', faceId: 'morador_42' }), { ok: true, statusCode: 200 });
    const destroys = ap.chamadas.filter((c) => c.caminho === '/destroy_objects.fcgi' && c.corpo.object === 'users');
    assert.deepEqual(destroys.map((c) => c.corpo.where), [{ users: { id: 5 } }]);
  } finally {
    await ap.fechar();
  }
});

test('Q4 remove: com externalId, apaga só quem tem a matrícula NESTE aparelho; ninguém com ela → ok sem apagar nada', async () => {
  const ap = await aparelho(USUARIOS);
  try {
    assert.deepEqual(
      await controlid.executar(ap.device, { type: 'remove', faceId: '77', externalId: 'morador_42' }),
      { ok: true, statusCode: 200 },
    );
    assert.deepEqual(
      await controlid.executar(ap.device, { type: 'remove', faceId: '5', externalId: 'visitante_3' }),
      { ok: true },
    );
    const destroys = ap.chamadas.filter((c) => c.caminho === '/destroy_objects.fcgi' && c.corpo.object === 'users');
    assert.deepEqual(destroys.map((c) => c.corpo.where), [{ users: { id: 5 } }], 'nem o 77 nem o 5 da 2ª chamada');
  } finally {
    await ap.fechar();
  }
});

test('Q4: leitura dos usuários recusada → falha sem modificar nem apagar ninguém', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 500, json: {} } });
  try {
    for (const type of ['update', 'remove']) {
      await assert.rejects(
        controlid.executar(ap.device, { type, faceId: '77', externalId: 'morador_42', nome: 'X' }),
        /load_objects.*HTTP 500/,
      );
    }
    assert.ok(!ap.chamadas.some((c) => ['/modify_objects.fcgi', '/destroy_objects.fcgi', '/create_objects.fcgi'].includes(c.caminho)));
  } finally {
    await ap.fechar();
  }
});

// ---------- Q6: abrir porta não sai depois do prazo do comando ----------

test('Q6 open_door: prazo acabou durante o login → não aciona a porta', async () => {
  const ap = await aparelho();
  try {
    let restante = 2000;
    const cmd = { type: 'open_door', _prazoRestanteMs: () => restante };
    // O login "leva" o resto do prazo.
    const original = ap.chamadas.push.bind(ap.chamadas);
    ap.chamadas.push = (c) => {
      if (c.caminho === '/login.fcgi') restante = 0;
      return original(c);
    };
    const r = await controlid.executar(ap.device, cmd);
    assert.equal(r.ok, false);
    assert.match(r.error, /prazo/);
    assert.deepEqual(ap.chamadas.map((c) => c.caminho), ['/login.fcgi']);
  } finally {
    await ap.fechar();
  }
});

test('Q6 open_door: com prazo sobrando (ou sem prazo conhecido) abre normalmente', async () => {
  const ap = await aparelho({ '/execute_actions.fcgi': { status: 200, json: {} } });
  try {
    assert.equal((await controlid.executar(ap.device, { type: 'open_door', _prazoRestanteMs: () => 5000 })).ok, true);
    assert.equal((await controlid.executar(ap.device, { type: 'open_door' })).ok, true);
    assert.equal(ap.chamadas.filter((c) => c.caminho === '/execute_actions.fcgi').length, 2);
  } finally {
    await ap.fechar();
  }
});

// ---------- A2: validade gravada no aparelho (begin_time/end_time) ----------

test('A2 enroll: visita com janela grava begin_time/end_time (Unix, horário de Brasília) no usuário', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, {
      type: 'enroll', externalId: 'pessoa_5', nome: 'Visita', fotoBase64: FOTO,
      validFrom: '2026-12-11 08:00:00', validTo: '2026-12-11 23:59:59',
    });
    assert.equal(r.ok, true);
    const create = ap.chamadas.find((c) => c.caminho === '/create_objects.fcgi');
    assert.equal(create.corpo.values[0].begin_time, Date.parse('2026-12-11T11:00:00Z') / 1000);
    assert.equal(create.corpo.values[0].end_time, Date.parse('2026-12-12T02:59:59Z') / 1000);
  } finally {
    await ap.fechar();
  }
});

test('A2 enroll: sem validade (morador) grava 0/0 = sem limite, como o 2037 dos outros drivers', async () => {
  const ap = await aparelho();
  try {
    await controlid.executar(ap.device, { type: 'enroll', externalId: 'morador_1', nome: 'M', fotoBase64: FOTO });
    const create = ap.chamadas.find((c) => c.caminho === '/create_objects.fcgi');
    assert.equal(create.corpo.values[0].begin_time, 0);
    assert.equal(create.corpo.values[0].end_time, 0);
  } finally {
    await ap.fechar();
  }
});

test('A2 enroll: validade ilegível é recusada sem falar com o aparelho (não vira permanente)', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, {
      type: 'enroll', externalId: 'pessoa_5', nome: 'V', fotoBase64: FOTO, validTo: 'amanhã',
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /validade ilegível/);
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

test('A2 update: validade no comando vai no modify_objects; sem validade, não mexe na gravada', async () => {
  const ap = await aparelho();
  try {
    await controlid.executar(ap.device, {
      type: 'update', faceId: '77', nome: 'V', validFrom: '2026-12-11 08:00', validTo: '2026-12-11 18:00:00',
    });
    const mod1 = ap.chamadas.filter((c) => c.caminho === '/modify_objects.fcgi').pop();
    assert.deepEqual(mod1.corpo.values, {
      begin_time: Date.parse('2026-12-11T11:00:00Z') / 1000,
      end_time: Date.parse('2026-12-11T21:00:00Z') / 1000,
      name: 'V',
    });
    await controlid.executar(ap.device, { type: 'update', faceId: '77', nome: 'Só nome' });
    const mod2 = ap.chamadas.filter((c) => c.caminho === '/modify_objects.fcgi').pop();
    assert.deepEqual(mod2.corpo.values, { name: 'Só nome' });
  } finally {
    await ap.fechar();
  }
});

// ---------- PIN / cartão / QR do visitante (credencial) ----------

const CRED = { senha: '483920', modo: 'so_pin' };
const corpos = (ap, caminho, objeto) =>
  ap.chamadas.filter((c) => c.caminho === caminho && (!objeto || c.corpo.object === objeto));

test('capacidades: senha só PIN e QR lido pelo facial', () => {
  assert.deepEqual(controlid.capacidades, { senha: 'so_pin', qr: true });
});

test('credencial enroll sem foto: cria o usuário (matrícula = PIN), recria pins e cards, não sobe imagem', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [] } } });
  try {
    const r = await controlid.executar(ap.device, {
      type: 'enroll', externalId: '483920', nome: 'Visita', credencial: { ...CRED, cartao: '12345678', nova: true },
    });
    assert.deepEqual(r, { ok: true, faceId: '77', cartao: 'gravado' });
    const create = corpos(ap, '/create_objects.fcgi', 'users')[0];
    assert.equal(create.corpo.values[0].registration, '483920');
    assert.equal(corpos(ap, '/user_set_image.fcgi').length, 0);
    const dPins = corpos(ap, '/destroy_objects.fcgi', 'pins');
    assert.deepEqual(dPins[0].corpo.where, { pins: { user_id: 77 } });
    assert.deepEqual(corpos(ap, '/destroy_objects.fcgi', 'cards')[0].corpo.where, { cards: { user_id: 77 } });
    assert.deepEqual(corpos(ap, '/create_objects.fcgi', 'pins')[0].corpo.values, [{ value: '483920', user_id: 77 }]);
    assert.deepEqual(corpos(ap, '/create_objects.fcgi', 'cards')[0].corpo.values, [{ value: 12345678, user_id: 77 }]);
    // destruir antes de criar
    const ordem = ap.chamadas.map((c) => `${c.caminho}:${c.corpo && c.corpo.object}`);
    assert.ok(ordem.indexOf('/destroy_objects.fcgi:pins') < ordem.indexOf('/create_objects.fcgi:pins'));
  } finally {
    await ap.fechar();
  }
});

test('credencial sem cartão: não cria card (mas limpa os antigos do usuário)', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [] } } });
  try {
    await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, nova: true } });
    assert.equal(corpos(ap, '/create_objects.fcgi', 'cards').length, 0);
    assert.equal(corpos(ap, '/destroy_objects.fcgi', 'cards').length, 1);
  } finally {
    await ap.fechar();
  }
});

test('credencial com foto: usuário, imagem e credenciais', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', fotoBase64: FOTO, credencial: CRED });
    assert.equal(r.ok, true);
    assert.equal(corpos(ap, '/user_set_image.fcgi').length, 1);
    assert.equal(corpos(ap, '/create_objects.fcgi', 'pins').length, 1);
  } finally {
    await ap.fechar();
  }
});

test('conflito: nova:true e já existe usuário com a matrícula → conflito:true, nada escrito', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [{ id: 9, registration: '483920' }] } } });
  try {
    for (const type of ['enroll', 'update']) {
      const r = await controlid.executar(ap.device, { type, externalId: '483920', faceId: '9', nome: 'V', credencial: { ...CRED, nova: true } });
      assert.deepEqual(r, { ok: false, conflito: true, error: 'id ja existe no aparelho' });
    }
    assert.ok(!ap.chamadas.some((c) => ['/create_objects.fcgi', '/modify_objects.fcgi', '/destroy_objects.fcgi'].includes(c.caminho)));
  } finally {
    await ap.fechar();
  }
});

test('update com credencial (sem nova): reaproveita o usuário e recria pin/card nele', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [{ id: 5, registration: '483920' }] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'update', externalId: '483920', nome: 'V', credencial: { ...CRED, cartao: '999' } });
    assert.deepEqual(r, { ok: true, faceId: '5', cartao: 'gravado' });
    assert.deepEqual(corpos(ap, '/create_objects.fcgi', 'pins')[0].corpo.values, [{ value: '483920', user_id: 5 }]);
    assert.deepEqual(corpos(ap, '/create_objects.fcgi', 'cards')[0].corpo.values, [{ value: 999, user_id: 5 }]);
    assert.equal(corpos(ap, '/create_objects.fcgi', 'users').length, 0);
  } finally {
    await ap.fechar();
  }
});

test('credencial: cartão inválido → ok:false sem vazar PIN/cartão na mensagem', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, cartao: 'abc', nova: true } });
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes('483920'));
    assert.ok(!JSON.stringify(r).includes('abc'));
  } finally {
    await ap.fechar();
  }
});

test('credencial: senha que não é PIN de 6 dígitos é recusada sem tocar no aparelho', async () => {
  const ap = await aparelho();
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { senha: '12', modo: 'so_pin' } });
    assert.equal(r.ok, false);
    assert.equal(ap.chamadas.length, 0);
  } finally {
    await ap.fechar();
  }
});

// ---------- eventos: método e só liberados ----------

const { deviceBaselines } = require('../src/core/estado');

test('buscarDesde: só event 7; metodo vem do campo preenchido; negados ignorados', async () => {
  const logs = [
    { id: 11, user_id: 3, event: 7, time: 100, pin_value: '483920', qrcode_value: '', card_value: 0 },
    { id: 12, user_id: 3, event: 6, time: 101, pin_value: '483920' },
    { id: 13, user_id: 4, event: 7, time: 102, pin_value: '', qrcode_value: '123456789012', card_value: 0 },
    { id: 14, user_id: 5, event: 7, time: 103, pin_value: '', qrcode_value: '', card_value: 555 },
    { id: 15, user_id: 6, event: 7, time: 104, pin_value: '', qrcode_value: '', card_value: 0 },
  ];
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { access_logs: logs } } });
  try {
    const r = await controlid.buscarDesde(ap.device, 10);
    assert.deepEqual(r.eventos.map((e) => [e.UserID, e.metodo]), [['3', 'senha'], ['4', 'qr'], ['5', 'cartao'], ['6', 'face']]);
    assert.equal(r.novaMarca, 15);
    assert.ok(!JSON.stringify(r.eventos).includes('483920'), 'o PIN não vai no evento');
  } finally {
    await ap.fechar();
  }
});

// ---------- round 1: remoção, fail-closed e event como string ----------

test('remove: apaga pins e cards do usuário ANTES do usuário (melhor esforço)', async () => {
  const ap = await aparelho();
  try {
    await controlid.executar(ap.device, { type: 'remove', faceId: '77' });
    const ordem = ap.chamadas.filter((c) => c.caminho === '/destroy_objects.fcgi').map((c) => c.corpo.object);
    assert.deepEqual(ordem, ['pins', 'cards', 'users']);
    assert.deepEqual(corpos(ap, '/destroy_objects.fcgi', 'pins')[0].corpo.where, { pins: { user_id: 77 } });
  } finally {
    await ap.fechar();
  }
});

test('remove: destroy de pins/cards recusado não impede apagar o usuário', async () => {
  const ap = await aparelho({ '/destroy_objects.fcgi': { status: 500, json: {} } });
  try {
    await controlid.executar(ap.device, { type: 'remove', faceId: '77' });
    assert.equal(corpos(ap, '/destroy_objects.fcgi', 'users').length, 1);
  } finally {
    await ap.fechar();
  }
});

test('credencial: após destruir confere que pins/cards sumiram e só então cria', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [], pins: [], cards: [] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, cartao: '555', nova: true } });
    assert.equal(r.ok, true);
    const ordem = ap.chamadas.map((c) => c.caminho + ':' + (c.corpo && c.corpo.object));
    const ultimoLoad = Math.max(ordem.lastIndexOf('/load_objects.fcgi:pins'), ordem.lastIndexOf('/load_objects.fcgi:cards'));
    assert.ok(ultimoLoad > ordem.indexOf('/destroy_objects.fcgi:cards'));
    assert.ok(ultimoLoad < ordem.indexOf('/create_objects.fcgi:pins'));
    assert.deepEqual(corpos(ap, '/load_objects.fcgi', 'cards')[0].corpo.where, { cards: { user_id: 77 } });
  } finally {
    await ap.fechar();
  }
});

test('credencial: card antigo continua no aparelho → ok:false, nada criado, sem vazar valores', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [], pins: [], cards: [{ id: 1, value: 424242, user_id: 77 }] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, cartao: '555', nova: true } });
    assert.equal(r.ok, false);
    assert.ok(!/483920|424242|555/.test(JSON.stringify(r)));
    assert.equal(corpos(ap, '/create_objects.fcgi', 'pins').length, 0);
    assert.equal(corpos(ap, '/create_objects.fcgi', 'cards').length, 0);
  } finally {
    await ap.fechar();
  }
});

test('eventos: event como string "7" também conta', async () => {
  const logs = [{ id: 21, user_id: 3, event: '7', time: 100, pin_value: '', qrcode_value: '', card_value: 0 }];
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { access_logs: logs } } });
  try {
    const r = await controlid.buscarDesde(ap.device, 20);
    assert.equal(r.eventos.length, 1);
  } finally {
    await ap.fechar();
  }
});

// ---------- round 2: falha parcial desfaz o que esta chamada criou ----------

const VAZIO = { status: 200, json: { users: [], pins: [], cards: [] } };
const apagouUsuario = (ap, id) => corpos(ap, '/destroy_objects.fcgi', 'users').some((c) => c.corpo.where.users.id === id);
const criarUsuario = (c) => (c.object === 'pins' ? { status: 500, json: {} } : { status: 200, json: { ids: [77] } });

test('parcial: usuario novo + create de pins recusado -> usuario apagado, ok:false sem faceId', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': VAZIO, '/create_objects.fcgi': criarUsuario });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, nova: true } });
    assert.equal(r.ok, false);
    assert.ok(!('faceId' in r));
    assert.ok(apagouUsuario(ap, 77));
    assert.ok(!JSON.stringify(r).includes('483920'));
  } finally {
    await ap.fechar();
  }
});

test('parcial: usuario novo + imagem recusada -> usuario apagado', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': VAZIO, '/user_set_image.fcgi': { status: 400, json: {} } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', fotoBase64: FOTO, credencial: { ...CRED, nova: true } });
    assert.equal(r.ok, false);
    assert.ok(!('faceId' in r));
    assert.ok(apagouUsuario(ap, 77));
  } finally {
    await ap.fechar();
  }
});

test('parcial: usuario novo + verificacao acha card antigo -> usuario apagado', async () => {
  const ap = await aparelho({ '/load_objects.fcgi': { status: 200, json: { users: [], pins: [], cards: [{ user_id: 77 }] } } });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, nova: true } });
    assert.equal(r.ok, false);
    assert.ok(apagouUsuario(ap, 77));
  } finally {
    await ap.fechar();
  }
});

test('parcial: usuario que ja existia (update) + falha -> NAO e apagado', async () => {
  const ap = await aparelho({
    '/load_objects.fcgi': { status: 200, json: { users: [{ id: 5, registration: '483920' }], pins: [], cards: [] } },
    '/create_objects.fcgi': criarUsuario,
  });
  try {
    const r = await controlid.executar(ap.device, { type: 'update', externalId: '483920', nome: 'V', credencial: CRED });
    assert.equal(r.ok, false);
    assert.equal(corpos(ap, '/destroy_objects.fcgi', 'users').length, 0);
  } finally {
    await ap.fechar();
  }
});

test('modo_verificacao: modo é por usuário nesta marca — responde porUsuario sem tocar o aparelho', async () => {
  const drv = require('../src/drivers/controlid-facial');
  const device = { id: 9799, nome: 'Sem rede', fabricante: 'control_id', ip: '127.0.0.1', porta: 1 };
  for (const acao of ['ler', 'ajustar']) {
    const r = await drv.executar(device, { type: 'modo_verificacao', acao });
    assert.deepEqual(r, { ok: true, porUsuario: true, aceitaSenhaCartao: true });
  }
});

// ---------- evento: user_id interno -> matrícula (PIN / pessoa_N) ----------

test('buscarDesde: registration PIN vira o UserID do evento (senha); pessoa_N idem; falha de leitura para ANTES do evento (retenta)', async () => {
  const logs = [
    { id: 31, user_id: 7, event: 7, time: 100, pin_value: '483920' },
    { id: 32, user_id: 8, event: 7, time: 101, pin_value: '', qrcode_value: '', card_value: 0 },
    { id: 33, user_id: 9, event: 7, time: 102, pin_value: '', qrcode_value: '', card_value: 0 },
    { id: 34, user_id: 150000, event: 7, time: 103, pin_value: '', qrcode_value: '', card_value: 0 },
  ];
  const regs = { 7: '483920', 8: 'pessoa_12', 150000: 'instalador' };
  const ap = await aparelho({
    '/load_objects.fcgi': (c) => {
      if (c.object === 'access_logs') return { status: 200, json: { access_logs: logs } };
      const id = c.where.users.id;
      if (id === 9) return { status: 500, json: {} }; // leitura falha
      return { status: 200, json: { users: [{ id, registration: regs[id] }] } };
    },
  });
  try {
    const r = await controlid.buscarDesde(ap.device, 30);
    assert.deepEqual(r.eventos.map((e) => [e.UserID, e.metodo]), [['483920', 'senha'], ['pessoa_12', 'face']]);
    assert.equal(r.novaMarca, 32, 'a marca não passa do evento cuja matrícula não foi lida');
  } finally {
    await ap.fechar();
  }
});

test('buscarDesde: matrícula não lida no PRIMEIRO evento → sem eventos e marca intacta; id sem matrícula/não achado vale o id interno', async () => {
  const logs = [{ id: 41, user_id: 150000, event: 7, time: 1, pin_value: '' }];
  let modo = 'falha';
  const ap = await aparelho({
    '/load_objects.fcgi': (c) => {
      if (c.object === 'access_logs') return { status: 200, json: { access_logs: logs } };
      return modo === 'falha' ? { status: 500, json: {} } : { status: 200, json: { users: [] } };
    },
  });
  try {
    let r = await controlid.buscarDesde(ap.device, 40);
    assert.deepEqual(r.eventos, []);
    assert.equal(r.novaMarca, 40);
    modo = 'vazio';
    r = await controlid.buscarDesde(ap.device, 40);
    assert.deepEqual(r.eventos.map((e) => e.UserID), ['150000']);
  } finally {
    await ap.fechar();
  }
});

test('cache de matrícula: 2ª leitura não repete a consulta; enroll/remove no aparelho limpa o cache', async () => {
  const logs = [{ id: 51, user_id: 17, event: 7, time: 1, pin_value: '483920' }];
  const ap = await aparelho({
    '/load_objects.fcgi': (c) => (c.object === 'access_logs'
      ? { status: 200, json: { access_logs: logs } }
      : { status: 200, json: { users: [{ id: 17, registration: '483920' }] } }),
  });
  const consultas = () => ap.chamadas.filter((c) => c.caminho === '/load_objects.fcgi' && c.corpo && c.corpo.object === 'users' && c.corpo.where && c.corpo.where.users && c.corpo.where.users.id === 17).length;
  try {
    await controlid.buscarDesde(ap.device, 50);
    await controlid.buscarDesde(ap.device, 50);
    assert.equal(consultas(), 1);
    await controlid.executar(ap.device, { type: 'remove', faceId: '77' });
    await controlid.buscarDesde(ap.device, 50);
    assert.equal(consultas(), 2, 'escrita nossa limpou o cache');
  } finally {
    await ap.fechar();
  }
});

// ---------- onda final: C2 (cartão recusado), I1 (timeout no create), M6 (recusa mascarada) ----------

test('C2 cartão recusado mantém PIN e rosto: usuário, imagem e pin ficam; ok:true com cartao "nao_gravado"', async () => {
  const QR = '987654321098';
  const ap = await aparelho({
    '/load_objects.fcgi': VAZIO,
    '/create_objects.fcgi': (c) => (c.object === 'cards' ? { status: 400, json: { error: `card ${QR} recusado` } } : { status: 200, json: { ids: [77] } }),
  });
  try {
    const r = await controlid.executar(ap.device, {
      type: 'enroll', externalId: '483920', nome: 'V', fotoBase64: FOTO, credencial: { ...CRED, cartao: QR, nova: true },
    });
    assert.deepEqual(r, { ok: true, faceId: '77', cartao: 'nao_gravado' });
    assert.equal(apagouUsuario(ap, 77), false, 'usuário não é apagado');
    assert.equal(corpos(ap, '/user_set_image.fcgi').length, 1, 'rosto subiu');
    assert.equal(corpos(ap, '/create_objects.fcgi', 'pins').length, 1, 'pin criado');
    assert.ok(!JSON.stringify(r).includes(QR));
  } finally {
    await ap.fechar();
  }
});

test('I1 create_objects users com matrícula confirmada livre cai sem resposta → apaga quem ficou com a matrícula e devolve ok:false sem conflito', async () => {
  let criou = false;
  const ap = await aparelho({
    '/load_objects.fcgi': () => ({ status: 200, json: { users: criou ? [{ id: 88, registration: '483920' }] : [] } }),
    '/create_objects.fcgi': (c) => {
      if (c.object === 'users') {
        criou = true;
        return { derrubar: true };
      }
      return { status: 200, json: { ids: [1] } };
    },
  });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, nova: true } });
    assert.equal(r.ok, false);
    assert.notEqual(r.conflito, true);
    assert.ok(!('faceId' in r));
    assert.ok(!JSON.stringify(r).includes('483920'), JSON.stringify(r));
    assert.ok(apagouUsuario(ap, 88), 'o usuário criado pelo create sem resposta foi apagado');
  } finally {
    await ap.fechar();
  }
});

test('M6 recusa: o corpo cru do aparelho passa pela máscara (PIN e número do QR não vão para o erro)', async () => {
  const ap = await aparelho({
    '/load_objects.fcgi': VAZIO,
    '/create_objects.fcgi': (c) =>
      c.object === 'pins' ? { status: 400, texto: 'pin 483920 duplicado; card 987654321098' } : { status: 200, json: { ids: [77] } },
  });
  try {
    const r = await controlid.executar(ap.device, { type: 'enroll', externalId: '483920', nome: 'V', credencial: { ...CRED, nova: true } });
    assert.equal(r.ok, false);
    assert.match(r.error, /create_objects pins recusado/);
    assert.ok(!r.error.includes('483920') && !r.error.includes('987654321098'), r.error);
  } finally {
    await ap.fechar();
  }
});
