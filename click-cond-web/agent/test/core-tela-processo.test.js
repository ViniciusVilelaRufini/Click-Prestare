'use strict';
/**
 * core/tela-processo.js — quem está do outro lado da conexão local (D2): o PID dono da porta pelo netstat e
 * caminho/sessão/usuário pelo sistema (CIM), com prazo de 5 s. Nunca lança: dúvida vira null.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { pidDaPorta, identificarProcesso, lerRespostaCim } = require('../src/core/tela-processo');

const NETSTAT = [
  '',
  'Conexões ativas',
  '',
  '  Proto  Endereço local          Endereço externo       Estado           PID',
  '  TCP    0.0.0.0:135            0.0.0.0:0              ESCUTANDO        1104',
  '  TCP    127.0.0.1:8789         0.0.0.0:0              ESCUTANDO        4000',
  '  TCP    127.0.0.1:8789         127.0.0.1:53211        ESTABELECIDA     4000',
  '  TCP    127.0.0.1:53211        127.0.0.1:8789         ESTABELECIDA     8910',
  '  TCP    192.168.0.10:53212     20.1.2.3:443           ESTABELECIDA     777',
  '  TCP    [::1]:53300            [::1]:8789             ESTABLISHED      9001',
  '  TCP    [::]:445               [::]:0                 LISTENING        4',
  '',
].join('\r\n');

test('pidDaPorta: acha o dono da porta local em IPv4 (loopback) e confere a porta do servidor', () => {
  assert.equal(pidDaPorta(NETSTAT, 53211, 8789), 8910);
  assert.equal(pidDaPorta(NETSTAT, 53211), 8910);
  // a linha do próprio agente (porta local 8789) não confunde
  assert.equal(pidDaPorta(NETSTAT, 53211, 9999), null);
});

test('pidDaPorta: IPv6 ([::1]) também', () => {
  assert.equal(pidDaPorta(NETSTAT, 53300, 8789), 9001);
});

test('pidDaPorta: porta que não é loopback, inexistente ou lixo → null', () => {
  assert.equal(pidDaPorta(NETSTAT, 53212, 443), null);
  assert.equal(pidDaPorta(NETSTAT, 1, 8789), null);
  assert.equal(pidDaPorta('', 53211), null);
  assert.equal(pidDaPorta(null, 53211), null);
  assert.equal(pidDaPorta(NETSTAT, 'x'), null);
});

test('pidDaPorta: duas linhas com PIDs diferentes para a mesma porta → null (ambíguo)', () => {
  const t = `${NETSTAT}\r\n  TCP    127.0.0.1:53211        127.0.0.1:8789         ESTABELECIDA     1234\r\n`;
  assert.equal(pidDaPorta(t, 53211, 8789), null);
});

test('lerRespostaCim: JSON do PowerShell (com BOM e CRLF) vira {caminho, sessao, usuario}', () => {
  const r = lerRespostaCim('\ufeff{"caminho":"C:\\\\Agente\\\\tela\\\\click-agent-tela.exe","sessao":2,"usuario":"porteiro","dominio":"PC"}\r\n');
  assert.deepEqual(r, { caminho: 'C:\\Agente\\tela\\click-agent-tela.exe', sessao: 2, usuario: 'porteiro' });
  assert.equal(lerRespostaCim(''), null);
  assert.equal(lerRespostaCim('lixo'), null);
  assert.equal(lerRespostaCim('{"caminho":null,"sessao":2}'), null);
  assert.equal(lerRespostaCim('{"caminho":"C:\\\\x.exe","sessao":"2"}'), null);
  // usuário ausente (processo sem dono legível) vira vazio
  assert.deepEqual(lerRespostaCim('{"caminho":"C:\\\\x.exe","sessao":0,"usuario":null}'), { caminho: 'C:\\x.exe', sessao: 0, usuario: '' });
});

test('identificarProcesso: netstat + CIM → {pid, caminho, sessao, usuario}; o PID vai só como número', async () => {
  const chamadas = [];
  const executar = async (cmd, args) => {
    chamadas.push([cmd, args]);
    if (cmd === 'netstat') return { codigo: 0, stdout: NETSTAT, stderr: '' };
    return { codigo: 0, stdout: '{"caminho":"C:\\\\A\\\\tela\\\\click-agent-tela.exe","sessao":3,"usuario":"ana"}', stderr: '' };
  };
  const r = await identificarProcesso(53211, 8789, { executar });
  assert.deepEqual(r, { pid: 8910, caminho: 'C:\\A\\tela\\click-agent-tela.exe', sessao: 3, usuario: 'ana' });
  assert.deepEqual(chamadas[0], ['netstat', ['-ano', '-p', 'TCP']]);
  assert.equal(chamadas[1][0], 'powershell');
  assert.ok(chamadas[1][1].includes('-NoProfile'));
  assert.match(chamadas[1][1].join(' '), /ProcessId=8910/);
});

test('identificarProcesso: falha, lixo ou demora (> 5 s) → null, nunca lança', async () => {
  assert.equal(await identificarProcesso(53211, 8789, { executar: async () => { throw new Error('x'); } }), null);
  assert.equal(await identificarProcesso(53211, 8789, { executar: async () => ({ codigo: 1, stdout: '', stderr: '' }) }), null);
  const lento = () => new Promise(() => {});
  const t0 = Date.now();
  assert.equal(await identificarProcesso(53211, 8789, { executar: lento, prazoMs: 50 }), null);
  assert.ok(Date.now() - t0 < 2000);
});
