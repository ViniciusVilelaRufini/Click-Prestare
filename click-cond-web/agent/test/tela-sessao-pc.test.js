'use strict';
/**
 * tela/sessao-pc.js — uma sessão de tela inteira no ajudante: faixa primeiro, socket depois, quadros sob
 * demanda (um em voo), comandos só com controle, e os vários jeitos de terminar. Nativo, io e relógio de mentira.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { criarSessaoPc } = require('../src/tela/sessao-pc');

const TOKEN = 'tok_' + 'x'.repeat(39);

function relogioDeMentira() {
  let t = 0;
  let id = 0;
  const tarefas = new Map();
  return {
    agora: () => t,
    setTimeout: (fn, ms) => {
      const h = { id: ++id, em: t + Math.max(0, ms), fn, unref() {} };
      tarefas.set(h.id, h);
      return h;
    },
    clearTimeout: (h) => h && tarefas.delete(h.id),
    async avancar(ms) {
      const alvo = t + ms;
      for (;;) {
        const prox = [...tarefas.values()].filter((h) => h.em <= alvo).sort((a, b) => a.em - b.em || a.id - b.id)[0];
        if (!prox) break;
        tarefas.delete(prox.id);
        t = prox.em;
        prox.fn();
        await esvaziar();
      }
      t = alvo;
      await esvaziar();
    },
  };
}

async function esvaziar() {
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
}

function nativoDeMentira() {
  const n = new EventEmitter();
  n.enviados = [];
  n.morto = false;
  n.enviar = (m) => {
    n.enviados.push(m);
    if (m.sair) setImmediate(() => n.emit('saiu', 0));
    return true;
  };
  n.matar = () => {
    n.morto = true;
    setImmediate(() => n.emit('saiu', null));
  };
  n.reg = (cabecalho, jpeg = Buffer.alloc(0)) => n.emit('registro', { cabecalho, jpeg });
  n.pedidos = () => n.enviados.filter((m) => m.quadro);
  return n;
}

function socketDeMentira({ ack = () => ({ ok: true }) } = {}) {
  const s = new EventEmitter();
  s.connected = false;
  s.emitidos = [];
  s.volateis = [];
  s.desconectado = false;
  s.ackPendentes = [];
  s.ackManual = false;
  const on = s.on.bind(s);
  s.on = (ev, cb) => on(ev, cb);
  s.servidor = (ev, ...a) => EventEmitter.prototype.emit.call(s, ev, ...a);
  s.emit = (ev, ...a) => {
    s.emitidos.push([ev, ...a]);
    return true;
  };
  s.volatile = { emit: (ev, ...a) => s.volateis.push([ev, ...a]) };
  s.timeout = (ms) => ({
    emitWithAck: (ev, ...a) => {
      s.emitidos.push([ev, ...a]);
      if (s.ackManual) return new Promise((res, rej) => s.ackPendentes.push({ res, rej, ms }));
      return Promise.resolve(ack(ev, ...a));
    },
  });
  s.disconnect = () => {
    s.desconectado = true;
    s.connected = false;
  };
  s.conectar = () => {
    s.connected = true;
    s.servidor('connect');
  };
  s.cair = (motivo = 'transport close') => {
    s.connected = false;
    s.servidor('disconnect', motivo);
  };
  return s;
}

function montar({ controle = false, socket } = {}) {
  const relogio = relogioDeMentira();
  const nativo = nativoDeMentira();
  const sock = socket || socketDeMentira();
  const chamadasIo = [];
  const logs = [];
  const estados = [];
  const s = criarSessaoPc({
    sid: 12,
    token: TOKEN,
    url: 'https://api.exemplo.test',
    operadora: 'Ana',
    controle,
    abrirNativo: () => nativo,
    io: (url, opts) => {
      chamadasIo.push([url, opts]);
      return sock;
    },
    log: { log: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
    agora: relogio.agora,
    relogio,
    aoEstado: (e) => estados.push(e),
  });
  const fim = s.iniciar();
  return { s, relogio, nativo, sock, chamadasIo, logs, estados, fim };
}

async function ativa(ctx) {
  ctx.nativo.reg({ t: 'faixa_visivel' });
  await esvaziar();
  ctx.sock.conectar();
  await esvaziar();
}

test('faixa primeiro: nenhum io() antes de faixa_visivel; depois conecta com o token no auth', async () => {
  const ctx = montar();
  await esvaziar();
  assert.deepEqual(ctx.nativo.enviados[0], { faixa: { operadora: 'Ana', controle: false, conectando: true } });
  assert.equal(ctx.s.estado(), 'faixa');
  await ctx.relogio.avancar(5000);
  assert.equal(ctx.chamadasIo.length, 0, 'io() antes da faixa');
  ctx.nativo.reg({ t: 'faixa_visivel' });
  await esvaziar();
  assert.equal(ctx.chamadasIo.length, 1);
  const [url, opts] = ctx.chamadasIo[0];
  assert.equal(url, 'https://api.exemplo.test');
  assert.deepEqual(opts, { path: '/api/socket.io', transports: ['websocket'], auth: { tela_pc: TOKEN }, reconnectionDelay: 1000 });
  assert.equal(ctx.s.estado(), 'conectando');
  assert.ok(!ctx.logs.join('\n').includes(TOKEN), 'token no log');
});

test('faixa que não aparece em 10 s: encerra sem conectar', async () => {
  const ctx = montar();
  await ctx.relogio.avancar(10001);
  assert.equal(ctx.chamadasIo.length, 0);
  assert.equal(ctx.s.estado(), 'encerrada');
  assert.ok(ctx.nativo.enviados.some((m) => m.sair));
  assert.match(await ctx.fim, /faixa/);
});

test('nenhum quadro antes do connect; no connect a faixa deixa de "conectando" e pede um completo', async () => {
  const ctx = montar();
  ctx.nativo.reg({ t: 'faixa_visivel' });
  await ctx.relogio.avancar(3000);
  assert.equal(ctx.nativo.pedidos().length, 0);
  ctx.sock.conectar();
  await esvaziar();
  assert.equal(ctx.s.estado(), 'ativa');
  assert.ok(ctx.nativo.enviados.some((m) => m.faixa && m.faixa.conectando === false));
  await ctx.relogio.avancar(0);
  assert.deepEqual(ctx.nativo.pedidos()[0], { quadro: { completo: true } });
});

test('um quadro em voo: não pede outro antes da resposta do nativo e do ack da API; igual não vai à rede', async () => {
  const sock = socketDeMentira();
  sock.ackManual = true;
  const ctx = montar({ socket: sock });
  await ativa(ctx);
  await ctx.relogio.avancar(0);
  assert.equal(ctx.nativo.pedidos().length, 1);
  await ctx.relogio.avancar(3000);
  assert.equal(ctx.nativo.pedidos().length, 1, 'pediu outro sem resposta');
  ctx.nativo.reg({ t: 'quadro', seq: 1, x: 0, y: 0, w: 4, h: 4, larg: 4, alt: 4, completo: true }, Buffer.from([0xff, 0xd8]));
  await esvaziar();
  const q = sock.emitidos.filter((e) => e[0] === 'tela:quadro');
  assert.equal(q.length, 1);
  assert.deepEqual(q[0][1], { sid: 12, seq: 1, x: 0, y: 0, w: 4, h: 4, larg: 4, alt: 4, completo: true });
  assert.ok(Buffer.isBuffer(q[0][2]));
  assert.equal(sock.ackPendentes[0].ms, 5000);
  await ctx.relogio.avancar(2000);
  assert.equal(ctx.nativo.pedidos().length, 1, 'pediu outro antes do ack');
  sock.ackPendentes[0].res({ ok: true });
  await esvaziar();
  await ctx.relogio.avancar(500);
  assert.equal(ctx.nativo.pedidos().length, 2);
  assert.deepEqual(ctx.nativo.pedidos()[1], { quadro: { completo: false } });
  ctx.nativo.reg({ t: 'igual' });
  await esvaziar();
  assert.equal(sock.emitidos.filter((e) => e[0] === 'tela:quadro').length, 1, 'igual foi à rede');
  await ctx.relogio.avancar(500);
  assert.equal(ctx.nativo.pedidos().length, 3);
});

test('ack que falha libera o voo e o próximo pedido é completo; tela:quadro-pedido também pede completo', async () => {
  const ctx = montar({ socket: socketDeMentira({ ack: () => { throw new Error('timeout'); } }) });
  await ativa(ctx);
  await ctx.relogio.avancar(0);
  ctx.nativo.reg({ t: 'quadro', seq: 1, x: 0, y: 0, w: 4, h: 4, larg: 4, alt: 4, completo: true }, Buffer.from([1]));
  await esvaziar();
  await ctx.relogio.avancar(500);
  assert.deepEqual(ctx.nativo.pedidos()[1], { quadro: { completo: true } });
  ctx.nativo.reg({ t: 'igual' });
  await esvaziar();
  ctx.sock.servidor('tela:quadro-pedido', { sid: 12 });
  await ctx.relogio.avancar(500);
  assert.deepEqual(ctx.nativo.pedidos()[2], { quadro: { completo: true } });
});

test('ritmo: 500 ms parado, 200 ms com comando nos últimos 3 s', async () => {
  const ctx = montar({ controle: true });
  await ativa(ctx);
  await ctx.relogio.avancar(0);
  ctx.nativo.reg({ t: 'igual' });
  await esvaziar();
  await ctx.relogio.avancar(300);
  assert.equal(ctx.nativo.pedidos().length, 1);
  await ctx.relogio.avancar(200);
  assert.equal(ctx.nativo.pedidos().length, 2);
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'mover', x: 0.1, y: 0.2 });
  ctx.nativo.reg({ t: 'igual' });
  await esvaziar();
  await ctx.relogio.avancar(200);
  assert.equal(ctx.nativo.pedidos().length, 3);
});

test('comando com controle desligado é ignorado; destacar passa; com controle vira entrada', async () => {
  const ctx = montar({ controle: false });
  await ativa(ctx);
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'clicar', x: 0.5, y: 0.5, botao: 'esquerdo', duplo: false });
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'destacar', x: 0.4, y: 0.6 });
  ctx.sock.servidor('tela:comando-pc', { sid: 99, tipo: 'destacar', x: 0.1, y: 0.1 });
  await esvaziar();
  assert.ok(!ctx.nativo.enviados.some((m) => m.entrada), 'entrada com controle desligado');
  assert.deepEqual(ctx.nativo.enviados.filter((m) => m.destacar), [{ destacar: { x: 0.4, y: 0.6 } }]);
  // a API liga o controle: vale o último tela:estado
  ctx.sock.servidor('tela:estado', { sid: 12, status: 'ativa', controle: true, operadora: 'Ana' });
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'texto', texto: 'oi' });
  await esvaziar();
  assert.deepEqual(ctx.nativo.enviados.filter((m) => m.entrada), [{ entrada: { sid: 12, tipo: 'texto', texto: 'oi' } }]);
  assert.ok(ctx.nativo.enviados.some((m) => m.faixa && m.faixa.controle === true && m.faixa.conectando === false));
  // desliga de novo
  ctx.sock.servidor('tela:estado', { sid: 12, status: 'ativa', controle: false, operadora: 'Ana' });
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'tecla', tecla: 'Enter' });
  await esvaziar();
  assert.equal(ctx.nativo.enviados.filter((m) => m.entrada).length, 1);
});

test('cursor vai volatile; bloqueada vai como tela:pc-estado e avisa o ajudante', async () => {
  const ctx = montar();
  await ativa(ctx);
  ctx.nativo.reg({ t: 'cursor', x: 0.1, y: 0.2, processo: 'chrome.exe', titulo: 'Console' });
  ctx.nativo.reg({ t: 'bloqueada', valor: true });
  await esvaziar();
  assert.deepEqual(ctx.sock.volateis, [['tela:cursor', { sid: 12, x: 0.1, y: 0.2, processo: 'chrome.exe', titulo: 'Console' }]]);
  assert.ok(ctx.sock.emitidos.some((e) => e[0] === 'tela:pc-estado' && e[1].bloqueada === true && e[1].sid === 12));
  assert.deepEqual(ctx.estados.at(-1), { bloqueada: true });
});

test('Encerrar na faixa: tela:encerrar-pc com ack de 3 s e para tudo', async () => {
  const ctx = montar();
  await ativa(ctx);
  await ctx.relogio.avancar(0);
  ctx.nativo.reg({ t: 'encerrar' });
  await esvaziar();
  await ctx.relogio.avancar(2100);
  assert.ok(ctx.sock.emitidos.some((e) => e[0] === 'tela:encerrar-pc' && e[1].sid === 12));
  assert.equal(ctx.s.estado(), 'encerrada');
  assert.ok(ctx.sock.desconectado);
  assert.match(await ctx.fim, /computador/);
  const pedidos = ctx.nativo.pedidos().length;
  await ctx.relogio.avancar(5000);
  assert.equal(ctx.nativo.pedidos().length, pedidos, 'pediu quadro depois de encerrar');
});

test('nativo morto sem pedido encerra a sessão avisando a API ("faixa fechada")', async () => {
  const ctx = montar();
  await ativa(ctx);
  ctx.nativo.emit('saiu', 1);
  await esvaziar();
  await ctx.relogio.avancar(100);
  assert.ok(ctx.sock.emitidos.some((e) => e[0] === 'tela:encerrar-pc'));
  assert.equal(ctx.s.estado(), 'encerrada');
  assert.match(await ctx.fim, /faixa fechada/);
});

test('tela:estado encerrada mata o nativo ({sair}, kill em 2 s se não sair)', async () => {
  const ctx = montar();
  await ativa(ctx);
  ctx.nativo.enviar = (m) => {
    ctx.nativo.enviados.push(m); // não sai sozinho
    return true;
  };
  ctx.sock.servidor('tela:estado', { sid: 12, status: 'encerrada', controle: false, operadora: 'Ana', motivo: 'a operadora encerrou' });
  await esvaziar();
  assert.ok(ctx.nativo.enviados.some((m) => m.sair));
  assert.equal(ctx.nativo.morto, false);
  await ctx.relogio.avancar(2000);
  assert.equal(ctx.nativo.morto, true);
  assert.equal(ctx.s.estado(), 'encerrada');
  assert.ok(!ctx.sock.emitidos.some((e) => e[0] === 'tela:encerrar-pc'), 'a API já encerrou: não avisa de volta');
  assert.match(await ctx.fim, /operadora encerrou/);
});

test('socket caído: reconexão automática dentro de 25 s segue; 25 s sem socket encerra', async () => {
  const ctx = montar();
  await ativa(ctx);
  ctx.sock.cair();
  await ctx.relogio.avancar(20000);
  assert.equal(ctx.s.estado(), 'conectando');
  assert.ok(ctx.nativo.enviados.at(-1).faixa?.conectando === true || ctx.nativo.enviados.some((m) => m.faixa && m.faixa.conectando === true));
  ctx.sock.conectar();
  await esvaziar();
  assert.equal(ctx.s.estado(), 'ativa');
  ctx.sock.cair();
  await ctx.relogio.avancar(25001);
  assert.equal(ctx.s.estado(), 'encerrada');
  assert.ok(ctx.sock.desconectado);
});

test('nunca conectou em 25 s depois da faixa: encerra', async () => {
  const ctx = montar();
  ctx.nativo.reg({ t: 'faixa_visivel' });
  await ctx.relogio.avancar(25001);
  assert.equal(ctx.s.estado(), 'encerrada');
});

test('encerrar(motivo) é idempotente', async () => {
  const ctx = montar();
  await ativa(ctx);
  const a = ctx.s.encerrar('x');
  const b = ctx.s.encerrar('y');
  await ctx.relogio.avancar(2000);
  await Promise.all([a, b]);
  assert.equal(ctx.nativo.enviados.filter((m) => m.sair).length, 1);
  assert.equal(await ctx.fim, 'x');
});

test('Encerrar e a faixa saindo antes do ack: um tela:encerrar-pc só', async () => {
  const sock = socketDeMentira();
  sock.ackManual = true;
  const ctx = montar({ socket: sock });
  await ativa(ctx);
  ctx.nativo.reg({ t: 'encerrar' });
  await esvaziar();
  ctx.nativo.emit('saiu', 0);
  await esvaziar();
  sock.ackPendentes.forEach((p) => p.res({ ok: true }));
  await ctx.relogio.avancar(3000);
  assert.equal(sock.emitidos.filter((e) => e[0] === 'tela:encerrar-pc').length, 1);
  assert.equal(await ctx.fim, 'encerrada no computador');
});

// ------------------------------------------------------------ onda de correção (revisão T4-6)

test('Encerrar na faixa: na hora para de repassar entrada e de pedir quadros (antes do ack da API)', async () => {
  const sock = socketDeMentira();
  sock.ackManual = true;
  const ctx = montar({ controle: true, socket: sock });
  await ativa(ctx);
  await ctx.relogio.avancar(0);
  ctx.nativo.reg({ t: 'igual' });
  await esvaziar();
  const pedidos = ctx.nativo.pedidos().length;
  ctx.nativo.reg({ t: 'encerrar' });
  await esvaziar();
  // o ack do tela:encerrar-pc ainda não veio: nada de entrada nem de quadro
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'clicar', x: 0.5, y: 0.5, botao: 'esquerdo', duplo: false });
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'destacar', x: 0.5, y: 0.5 });
  ctx.sock.servidor('tela:quadro-pedido', { sid: 12 });
  await ctx.relogio.avancar(1000);
  assert.ok(!ctx.nativo.enviados.some((m) => m.entrada || m.destacar), 'repassou comando depois do Encerrar');
  assert.equal(ctx.nativo.pedidos().length, pedidos, 'pediu quadro depois do Encerrar');
  // um quadro que já estava a caminho não vai à rede
  ctx.nativo.reg({ t: 'quadro', seq: 9, x: 0, y: 0, w: 4, h: 4, larg: 4, alt: 4, completo: true }, Buffer.from([1]));
  await esvaziar();
  assert.equal(sock.emitidos.filter((e) => e[0] === 'tela:quadro').length, 0);
});

test('connect_error com o socket inativo (a API recusou o handshake): encerra na hora, sem esperar 25 s', async () => {
  const ctx = montar();
  ctx.nativo.reg({ t: 'faixa_visivel' });
  await esvaziar();
  ctx.sock.active = false;
  ctx.sock.servidor('connect_error', new Error('recusado'));
  await ctx.relogio.avancar(2000);
  assert.equal(ctx.s.estado(), 'encerrada');
  assert.match(await ctx.fim, /recus/);
});

test('connect_error com o socket ainda ativo (vai tentar de novo): segue esperando', async () => {
  const ctx = montar();
  ctx.nativo.reg({ t: 'faixa_visivel' });
  await esvaziar();
  ctx.sock.active = true;
  ctx.sock.servidor('connect_error', new Error('rede'));
  await ctx.relogio.avancar(2000);
  assert.equal(ctx.s.estado(), 'conectando');
});

test('comando recusado pelo controle desligado não acelera o ritmo dos quadros', async () => {
  const ctx = montar({ controle: false });
  await ativa(ctx);
  await ctx.relogio.avancar(0);
  ctx.sock.servidor('tela:comando-pc', { sid: 12, tipo: 'clicar', x: 0.5, y: 0.5, botao: 'esquerdo', duplo: false });
  ctx.nativo.reg({ t: 'igual' });
  await esvaziar();
  await ctx.relogio.avancar(200);
  assert.equal(ctx.nativo.pedidos().length, 1, 'ritmo ativo com comando recusado');
  await ctx.relogio.avancar(300);
  assert.equal(ctx.nativo.pedidos().length, 2);
});

test('evento local do nativo (porteiro usando mouse/teclado): no log, no máximo um aviso a cada 10 s', async () => {
  const ctx = montar({ controle: true });
  await ativa(ctx);
  ctx.nativo.reg({ t: 'local', mouse: true, teclado: false });
  ctx.nativo.reg({ t: 'local', mouse: false, teclado: true });
  await esvaziar();
  const avisos = () => ctx.logs.filter((l) => /porteiro está usando/.test(l));
  assert.equal(avisos().length, 1);
  assert.match(avisos()[0], /mouse/);
  await ctx.relogio.avancar(10001);
  ctx.nativo.reg({ t: 'local', mouse: false, teclado: true });
  await esvaziar();
  assert.equal(avisos().length, 2);
  assert.match(avisos()[1], /teclado/);
  assert.equal(ctx.s.estado(), 'ativa');
});

test('evento local do nativo vai à operadora como tela:pc-estado local (volatile), no máximo um por segundo', async () => {
  const ctx = montar({ controle: true });
  await ativa(ctx);
  ctx.nativo.reg({ t: 'local', mouse: true, teclado: false });
  ctx.nativo.reg({ t: 'local', mouse: false, teclado: true });
  await esvaziar();
  const locais = () => ctx.sock.volateis.filter((e) => e[0] === 'tela:pc-estado');
  assert.deepEqual(locais(), [['tela:pc-estado', { sid: 12, local: true, mouse: true, teclado: false }]]);
  await ctx.relogio.avancar(1000);
  ctx.nativo.reg({ t: 'local', mouse: false, teclado: true });
  await esvaziar();
  assert.deepEqual(locais().at(-1), ['tela:pc-estado', { sid: 12, local: true, mouse: false, teclado: true }]);
  assert.equal(locais().length, 2);
  assert.ok(!ctx.sock.emitidos.some((e) => e[0] === 'tela:pc-estado'), 'nunca como bloqueada');
});
