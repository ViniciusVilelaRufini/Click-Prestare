'use strict';
/**
 * tela/nativo.js — codec do stdout do prestare-tela.exe ([u32 n][json][u32 m][jpeg]) e o processo --captura.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { decodificador, codificar, abrirNativo } = require('../src/tela/nativo');

function coletar(dec) {
  const saida = [];
  dec.on('data', (r) => saida.push(r));
  return saida;
}

test('codec: registro partido em vários pedaços (até byte a byte) sai inteiro', () => {
  const reg = codificar({ t: 'quadro', seq: 1, x: 0, y: 0, w: 2, h: 2, larg: 2, alt: 2, completo: true }, Buffer.from([0xff, 0xd8, 1, 2, 3]));
  const dec = decodificador();
  const saida = coletar(dec);
  for (let i = 0; i < reg.length; i++) dec.write(reg.subarray(i, i + 1));
  assert.equal(saida.length, 1);
  assert.equal(saida[0].cabecalho.t, 'quadro');
  assert.deepEqual([...saida[0].jpeg], [0xff, 0xd8, 1, 2, 3]);
});

test('codec: dois registros num pedaço só (e evento sem jpeg)', () => {
  const dec = decodificador();
  const saida = coletar(dec);
  dec.write(Buffer.concat([codificar({ t: 'faixa_visivel' }), codificar({ t: 'igual' }), codificar({ t: 'cursor', x: 0.5 }).subarray(0, 3)]));
  assert.deepEqual(saida.map((r) => r.cabecalho.t), ['faixa_visivel', 'igual']);
  assert.equal(saida[0].jpeg.length, 0);
});

test('codec: cabeçalho que não é JSON ou tamanhos absurdos derrubam o fluxo (o nativo é encerrado)', async () => {
  const dec = decodificador();
  let erro = null;
  dec.on('error', (e) => (erro = e));
  const ruim = Buffer.alloc(8);
  ruim.writeUInt32LE(0xffffffff, 0);
  dec.write(ruim);
  await new Promise(setImmediate);
  assert.ok(erro);
  const dec2 = decodificador();
  let erro2 = null;
  dec2.on('error', (e) => (erro2 = e));
  const lixo = Buffer.from('xxxx');
  const n = Buffer.alloc(4);
  n.writeUInt32LE(lixo.length);
  const m = Buffer.alloc(4);
  dec2.write(Buffer.concat([n, lixo, m]));
  await new Promise(setImmediate);
  assert.ok(erro2);
});

test('abrirNativo: --captura, JSON por linha no stdin, registros e saída uma vez só', async () => {
  const proc = new EventEmitter();
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.pid = 77;
  proc.exitCode = null;
  let args = null;
  proc.kill = () => {
    proc.killed = true;
  };
  const n = abrirNativo({ caminho: 'C:\\x\\prestare-tela.exe', spawn: (c, a, o) => ((args = [c, a, o]), proc) });
  assert.deepEqual(args[1], ['--captura']);
  assert.equal(args[2].windowsHide, true);
  const regs = [];
  const saidas = [];
  n.on('registro', (r) => regs.push(r.cabecalho.t));
  n.on('saiu', (c) => saidas.push(c));
  let escrito = '';
  proc.stdin.on('data', (d) => (escrito += d));
  n.enviar({ sair: true });
  await new Promise(setImmediate);
  assert.equal(escrito, '{"sair":true}\n');
  proc.stdout.write(codificar({ t: 'faixa_visivel' }));
  await new Promise(setImmediate);
  assert.deepEqual(regs, ['faixa_visivel']);
  proc.emit('exit', 0);
  proc.emit('error', new Error('x'));
  assert.deepEqual(saidas, [0]);
  n.matar();
  assert.equal(proc.killed, true);
});
