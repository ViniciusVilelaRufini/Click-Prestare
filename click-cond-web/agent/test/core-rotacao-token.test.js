'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { novoTokenDoPoll, envComToken, gravarTokenNoEnv } = require('../src/core/rotacao-token');
const { CAPACIDADES } = require('../src/core/capacidades');

const T1 = 'a'.repeat(64);
const T2 = 'b'.repeat(64);

test('declara a capacidade rotacao_token (sem ela a API nunca rotaciona)', () => {
  assert.ok(CAPACIDADES.includes('rotacao_token'));
  assert.ok(CAPACIDADES.includes('guarita'));
});

test('novoTokenDoPoll: só aceita token plausível e diferente do atual', () => {
  assert.equal(novoTokenDoPoll({ novo_token: T2 }, T1), T2);
  assert.equal(novoTokenDoPoll({ novo_token: T1 }, T1), null);
  assert.equal(novoTokenDoPoll({}, T1), null);
  assert.equal(novoTokenDoPoll({ novo_token: 'x y' }, T1), null);
  assert.equal(novoTokenDoPoll({ novo_token: 123 }, T1), null);
  assert.equal(novoTokenDoPoll(null, T1), null);
});

test('envComToken: troca a linha e preserva o resto (CRLF mantido)', () => {
  assert.equal(envComToken(`API_URL=x\r\nAGENT_TOKEN=${T1}\r\nLAN=1\r\n`, T2), `API_URL=x\r\nAGENT_TOKEN=${T2}\r\nLAN=1\r\n`);
  assert.equal(envComToken('API_URL=x\n', T2), `API_URL=x\nAGENT_TOKEN=${T2}\n`);
});

test('gravarTokenNoEnv: grava via .tmp + rename e não deixa o .tmp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rot-'));
  fs.writeFileSync(path.join(dir, '.env'), `API_URL=https://api\nAGENT_TOKEN=${T1}\n`);
  assert.equal(gravarTokenNoEnv(dir, T2), true);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), `API_URL=https://api\nAGENT_TOKEN=${T2}\n`);
  assert.equal(fs.existsSync(path.join(dir, '.env.tmp')), false);
});

test('gravarTokenNoEnv: falha ao renomear → false, .env intacto, sem exceção', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rot-'));
  fs.writeFileSync(path.join(dir, '.env'), `AGENT_TOKEN=${T1}\n`);
  const fsImpl = { ...fs, renameSync: () => { throw new Error('EPERM'); } };
  assert.equal(gravarTokenNoEnv(dir, T2, { fsImpl }), false);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), `AGENT_TOKEN=${T1}\n`);
  assert.equal(fs.existsSync(path.join(dir, '.env.tmp')), false);
});
