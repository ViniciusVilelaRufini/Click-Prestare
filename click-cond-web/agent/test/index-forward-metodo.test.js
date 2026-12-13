'use strict';

/**
 * PIN/QR no facial — o evento de acesso que sobe para a nuvem leva `metodo`
 * ('face'|'senha'|'cartao'|'qr') quando o driver informou. O corpo é montado
 * em src/core/evento-acesso.js (index.js não pode ser carregado em teste);
 * a ligação em index.js é conferida estaticamente.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { corpoDoEventoDeAcesso } = require('../src/core/evento-acesso');
const { mascararId, mascararTexto } = require('../src/lib/mascara-credencial');

const device = { id: 7, nome: 'Portão' };
const ts = '2026-12-13T12:00:00.000Z';

test('forward: evento com metodo "senha" sobe com metodo; external_id é o UserID', () => {
  const corpo = corpoDoEventoDeAcesso(device, { UserID: '123456', metodo: 'senha' }, ts, {});
  assert.deepEqual(corpo, {
    deviceId: 7,
    external_id: '123456',
    person_id: '123456',
    event: 'recognized',
    confidence: undefined,
    timestamp: ts,
    metodo: 'senha',
  });
});

test('forward: sem metodo o corpo fica EXATAMENTE como antes (rosto de sempre)', () => {
  const corpo = corpoDoEventoDeAcesso(device, { UserID: 'pessoa_3', Similarity: 86 }, ts, { backlog: true });
  assert.deepEqual(corpo, {
    deviceId: 7,
    external_id: 'pessoa_3',
    person_id: 'pessoa_3',
    event: 'recognized',
    confidence: 0.86,
    timestamp: ts,
    backlog: true,
  });
});

test('forward: metodo fora da lista não sobe; os quatro válidos sobem', () => {
  for (const m of ['face', 'senha', 'cartao', 'qr']) {
    assert.equal(corpoDoEventoDeAcesso(device, { UserID: '1', metodo: m }, ts, {}).metodo, m);
  }
  for (const m of ['PIN', '', null, 21, 'qrcode']) {
    assert.equal('metodo' in corpoDoEventoDeAcesso(device, { UserID: '1', metodo: m }, ts, {}), false, String(m));
  }
});

test('forward: o corpo nunca carrega o número do cartão/QR nem a senha', () => {
  const corpo = corpoDoEventoDeAcesso(device, { UserID: '123456', metodo: 'qr', CardNo: '987654321098', Password: '123456' }, ts, {});
  assert.ok(!JSON.stringify(corpo).includes('987654321098'));
  assert.equal('Password' in corpo, false);
});

test('mascararId: PIN de 6 dígitos vira cred:****NN; os outros IDs ficam como estão', () => {
  assert.equal(mascararId('123456'), 'cred:****56');
  assert.equal(mascararId(123456), 'cred:****56');
  assert.equal(mascararId('pessoa_3'), 'pessoa_3');
  assert.equal(mascararId('012345'), '012345');
  assert.equal(mascararId(undefined), 'undefined');
});

test('mascararTexto: some com PIN e número do QR dentro de mensagens', () => {
  assert.equal(mascararTexto('Error card 987654321098 user 123456'), 'Error card ****** user ******');
  assert.equal(mascararTexto('Bad Request'), 'Bad Request');
});

test('index.js: forwardAccessEvent monta o corpo por corpoDoEventoDeAcesso e loga o UserID mascarado', () => {
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  const fn = fonte.slice(fonte.indexOf('async function forwardAccessEvent'), fonte.indexOf("process.on('SIGINT'"));
  assert.match(fn, /const body = corpoDoEventoDeAcesso\(device, data, eventTimestamp, opts\);/);
  // Nenhum log do forward imprime o UserID cru (cada console.* com o texto
  // até o fechamento da chamada).
  const logs = fn.match(/console\.(log|warn|error)\([\s\S]*?\);/g) || [];
  assert.ok(logs.length >= 3, 'esperava os logs do forward');
  for (const l of logs) assert.ok(!/\$\{userId\}/.test(l), `log com userId cru: ${l}`);
  assert.ok(logs.some((l) => /mascararId\(userId\)/.test(l)));
  const replay = fonte.slice(fonte.indexOf('async function syncDeviceOfflineLogs'));
  assert.ok(!/UserID \$\{ev\.UserID\}/.test(replay), 'replay loga o UserID cru');
});
