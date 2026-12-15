'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { instalarBuffer, lerFimDoLog, sanear, montarRegistros } = require('../src/core/registros');

function consoleFalso() {
  const saidas = [];
  return {
    saidas,
    log: (...a) => saidas.push(['log', ...a]),
    warn: (...a) => saidas.push(['warn', ...a]),
    error: (...a) => saidas.push(['error', ...a]),
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'));
const linhasN = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i + 1}`).join('\n') + '\n';

test('buffer guarda no máximo max linhas, em ordem, e mantém a saída original', () => {
  const c = consoleFalso();
  const b = instalarBuffer(c, 3);
  for (let i = 1; i <= 5; i++) c.log(`msg${i}`);
  const l = b.linhas();
  assert.strictEqual(l.length, 3);
  assert.match(l[0], /msg3$/);
  assert.match(l[2], /msg5$/);
  assert.match(l[0], /^\[\d{4}-\d\d-\d\dT[^\]]+\] \[info\] /);
  assert.deepStrictEqual(c.saidas[0], ['log', 'msg1']);
});

test('buffer mapeia warn/error e formata argumentos', () => {
  const c = consoleFalso();
  const b = instalarBuffer(c, 10);
  c.warn('a', 1);
  c.error('b', { x: 2 }, new Error('boom'));
  const l = b.linhas();
  assert.match(l[0], /\[aviso\] a 1$/);
  assert.match(l[1], /\[erro\] b \{"x":2\} .*boom/);
});

test('lerFimDoLog completa com o .1.log; null se nenhum existe', () => {
  const d = tmp();
  assert.strictEqual(lerFimDoLog(d, 10), null);
  fs.writeFileSync(path.join(d, 'agent-service.log'), linhasN('novo', 300));
  fs.writeFileSync(path.join(d, 'agent-service.1.log'), linhasN('velho', 400));
  const r = lerFimDoLog(d, 500);
  assert.strictEqual(r.length, 500);
  assert.strictEqual(r[0], 'velho201');
  assert.strictEqual(r[199], 'velho400');
  assert.strictEqual(r[200], 'novo1');
  assert.strictEqual(r[499], 'novo300');
  assert.strictEqual(lerFimDoLog(d, 2).join(','), 'novo299,novo300');
});

test('sanear mascara token, api_password, Authorization, base64 e CPF', () => {
  const [a, b, c, d, e, f, g, h] = sanear(
    [
      'GET /api/facial/agent/condo/abc123token/poll',
      'corpo {"api_password":"s3nha"} fim',
      'api_password=s3nha&x=1',
      'Authorization: Digest username="admin", response="ff.."',
      'img ' + 'A'.repeat(300) + ' fim',
      'cpf 123.456.789-09 e 12345678909 ok',
      'protocolo 123456789012345 intacto',
      'velho oldtoken99 curto abc',
    ],
    ['abc123token', 's3nha', 'oldtoken99', 'abc', '', undefined],
  );
  assert.strictEqual(a, 'GET /api/facial/agent/condo/***/poll');
  assert.strictEqual(b, 'corpo {"api_password":"***"} fim');
  assert.strictEqual(c, 'api_password=***&x=1');
  assert.strictEqual(d, 'Authorization: ***');
  assert.strictEqual(e, 'img [base64 omitido] fim');
  assert.strictEqual(f, 'cpf *** e *** ok');
  assert.strictEqual(g, 'protocolo 123456789012345 intacto');
  assert.strictEqual(h, 'velho *** curto abc');
});

test('montarRegistros filtra por nível (memória) e por texto', () => {
  const c = consoleFalso();
  const b = instalarBuffer(c, 50);
  c.log('tudo certo');
  c.warn('atenção');
  c.error('quebrou');
  const base = { dir: tmp(), buffer: b, n: 100, segredos: [] };
  const erro = montarRegistros({ ...base, nivel: 'erro' });
  assert.strictEqual(erro.fonte, 'memoria');
  assert.strictEqual(erro.linhas.length, 1);
  assert.match(erro.linhas[0], /quebrou/);
  assert.strictEqual(montarRegistros({ ...base, nivel: 'aviso' }).linhas.length, 2);
  assert.strictEqual(montarRegistros({ ...base, nivel: 'tudo' }).linhas.length, 3);
  assert.strictEqual(montarRegistros({ ...base, nivel: 'tudo', texto: 'ATENÇ' }).linhas.length, 1);
  assert.strictEqual(montarRegistros({ ...base, nivel: 'tudo', n: 2 }).linhas.length, 2);
});

test('montarRegistros prefere o arquivo e filtra linhas de erro por heurística', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'agent-service.log'), 'ok 1\nFalha ao conectar\nok 2\n');
  const r = montarRegistros({ dir: d, buffer: null, n: 10, nivel: 'erro', segredos: [] });
  assert.strictEqual(r.fonte, 'arquivo');
  assert.deepStrictEqual(r.linhas, ['Falha ao conectar']);
});

test('montarRegistros corta as mais antigas acima de 512 KB e marca cortado', () => {
  const d = tmp();
  const linha = 'abc def '.repeat(125);
  const todas = Array.from({ length: 700 }, (_, i) => `${String(i).padStart(4, '0')} ${linha}`);
  fs.writeFileSync(path.join(d, 'agent-service.log'), todas.join('\n') + '\n');
  const r = montarRegistros({ dir: d, buffer: null, n: 700, nivel: 'tudo', segredos: [] });
  assert.strictEqual(r.cortado, true);
  assert.ok(Buffer.byteLength(r.linhas.join('\n'), 'utf8') <= 512 * 1024);
  assert.match(r.linhas[r.linhas.length - 1], /^0699 /);
  const pequeno = montarRegistros({ dir: d, buffer: null, n: 5, nivel: 'tudo', segredos: [] });
  assert.strictEqual(pequeno.cortado, false);
});

test('buffer corta cada linha capturada em 8 KB', () => {
  const c = consoleFalso();
  const b = instalarBuffer(c, 5);
  c.log('abc '.repeat(10000));
  const l = b.linhas()[0];
  assert.ok(l.length < 8300);
  assert.match(l, /…\[linha cortada\]$/);
  assert.strictEqual(c.saidas[0][1].length, 40000); // saída original intacta
});

test('uma linha gigante (1 MB, não base64) não passa de 512 KB', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'agent-service.log'), 'abc '.repeat(262144) + '\nfim\n');
  const r = montarRegistros({ dir: d, buffer: null, n: 10, nivel: 'tudo', segredos: [] });
  assert.ok(Buffer.byteLength(r.linhas.join('\n'), 'utf8') <= 512 * 1024);
  assert.ok(r.linhas[0].length <= 8300);
  assert.strictEqual(r.linhas[r.linhas.length - 1], 'fim');
});

test('o teto de 512 KB pode descartar todas as linhas', () => {
  const d = tmp();
  const l = ('abc def ').repeat(1000); // 8000 chars
  fs.writeFileSync(path.join(d, 'agent-service.log'), Array(100).fill(l).join('\n') + '\n');
  const r = montarRegistros({ dir: d, buffer: null, n: 100, nivel: 'tudo', segredos: [] });
  assert.ok(Buffer.byteLength(r.linhas.join('\n'), 'utf8') <= 512 * 1024);
  assert.strictEqual(r.cortado, true);
});

test('lerFimDoLog lê só o fim de arquivo grande e descarta linha pela metade', () => {
  const d = tmp();
  const linha = 'l'.repeat(99) + '\n';
  fs.writeFileSync(path.join(d, 'agent-service.log'), linha.repeat(20000)); // ~2 MB
  const r = lerFimDoLog(d, 100000);
  assert.ok(r.length < 11000 && r.length > 10000);
  assert.ok(r.every((x) => x.length === 99));
});

test('filtro de texto roda depois de sanear (não confirma segredo)', () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'agent-service.log'), 'token meusegredo123 aqui\noutra\n');
  const r = montarRegistros({ dir: d, buffer: null, n: 10, nivel: 'tudo', texto: 'meusegredo123', segredos: ['meusegredo123'] });
  assert.deepStrictEqual(r.linhas, []);
});

test('sanear: variantes de api_password/authorization, hex 64, Digest solto, data URI, telefone', () => {
  const hex = 'a1'.repeat(32);
  const out = sanear(
    [
      'x {\\"api_password\\":\\"s3nha\\"} y',
      "inspect { api_password: 'abc' }",
      "api_password='abc' fim",
      '{"authorization":"Bearer abc.def"}',
      "{ authorization: 'xyz' }",
      `hash ${hex} fim`,
      'Digest username="a", realm="b"',
      'foto data:image/png;base64,' + 'QUJD'.repeat(100) + ' fim',
      'tel 17996608148 ok',
    ],
    [],
  );
  assert.strictEqual(out[0], 'x {\\"api_password\\":\\"***\\"} y');
  assert.strictEqual(out[1], "inspect { api_password: '***' }");
  assert.strictEqual(out[2], "api_password='***' fim");
  assert.strictEqual(out[3], '{"authorization":***');
  assert.strictEqual(out[4], '{ authorization: ***');
  assert.strictEqual(out[5], 'hash *** fim');
  assert.strictEqual(out[6], 'Digest ***');
  assert.strictEqual(out[7], 'foto [base64 omitido] fim');
  assert.strictEqual(out[8], 'tel *** ok');
});

test('texto: pré-filtra o bruto e o buffer corta linha em 2048', () => {
  const c = consoleFalso();
  const b = instalarBuffer(c, 10);
  c.log('x'.repeat(5000));
  assert.ok(b.linhas()[0].length < 2048 + 60);
  assert.ok(b.linhas()[0].includes('…[linha cortada]'));
  const brutas = ['[t] [info] alfa', '[t] [info] BETA ok', '[t] [info] gama'];
  const r = montarRegistros({ dir: null, buffer: { linhas: () => brutas }, n: 10, texto: 'beta' });
  assert.deepStrictEqual(r.linhas, ['[t] [info] BETA ok']);
});
