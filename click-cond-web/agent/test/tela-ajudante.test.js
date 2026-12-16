'use strict';
/**
 * tela/ajudante.js — o processo `--tela` na sessão do usuário: canal local com o agente (ola → aceito,
 * religa a cada 5 s), uma sessão por vez, estado ao agente e `sair` que espera o fim da sessão.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { criarAjudante, CODIGO_REMOVIDO } = require('../src/tela/ajudante');

/** "Agente" local de mentira: recebe as linhas do ajudante e deixa o teste responder. */
async function agenteDeMentira(t) {
  const conexoes = [];
  const esperando = [];
  const srv = net.createServer((s) => {
    const c = { s, linhas: [], esperas: [] };
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        const w = c.esperas.shift();
        if (w) w(l);
        else c.linhas.push(l);
      }
    });
    s.on('error', () => {});
    c.mandar = (o) => s.write(`${JSON.stringify(o)}\n`);
    c.proxima = (ms = 2000) =>
      c.linhas.length
        ? Promise.resolve(c.linhas.shift())
        : new Promise((r) => {
            const tm = setTimeout(() => r(undefined), ms);
            c.esperas.push((l) => {
              clearTimeout(tm);
              r(l);
            });
          });
    conexoes.push(c);
    const w = esperando.shift();
    if (w) w(c);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => {
    conexoes.forEach((c) => c.s.destroy());
    srv.close();
  });
  return {
    porta: srv.address().port,
    srv,
    conexoes,
    proximaConexao: (ms = 3000) =>
      conexoes.length > esperando.length && conexoes[conexoes.length - 1] && !conexoes[conexoes.length - 1].usada
        ? Promise.resolve(Object.assign(conexoes[conexoes.length - 1], { usada: true }))
        : new Promise((r) => {
            const tm = setTimeout(() => r(undefined), ms);
            esperando.push((c) => {
              clearTimeout(tm);
              c.usada = true;
              r(c);
            });
          }),
  };
}

function sessaoDeMentira() {
  const criadas = [];
  const criar = (opts) => {
    let resolver;
    const s = {
      opts,
      iniciada: false,
      fim: new Promise((r) => (resolver = r)),
      terminar: (m = 'fim') => resolver(m),
      iniciar() {
        s.iniciada = true;
        return s.fim;
      },
    };
    criadas.push(s);
    return s;
  };
  return { criar, criadas };
}

const INICIAR = { t: 'iniciar', sid: 12, token: 't'.repeat(43), url: 'https://api.exemplo.test', operadora: 'Ana', controle: false };

async function montar(t, extra = {}) {
  const agente = await agenteDeMentira(t);
  const sessoes = sessaoDeMentira();
  const saidas = [];
  const erros = [];
  const aj = criarAjudante({
    porta: agente.porta,
    criarSessao: sessoes.criar,
    abrirNativo: () => ({}),
    io: () => ({}),
    versao: '2026.12.16',
    pid: 4321,
    apiUrl: () => 'https://api.exemplo.test',
    sair: (c) => saidas.push(c),
    saidaDeErro: (m) => erros.push(m),
    ...extra,
  });
  t.after(() => aj.parar());
  aj.iniciar();
  const c = await agente.proximaConexao();
  return { agente, sessoes, saidas, erros, aj, c };
}

test('conecta no agente e manda ola com o PID; depois do aceito manda o estado livre', async (t) => {
  const { c } = await montar(t);
  assert.deepEqual(await c.proxima(), { t: 'ola', pid: 4321, versao: '2026.12.16' });
  c.mandar({ t: 'aceito', sessao: 2, usuario: 'porteiro' });
  assert.deepEqual(await c.proxima(), { t: 'estado', livre: true, bloqueada: false });
});

test('nada é aceito antes do aceito (iniciar ignorado)', async (t) => {
  const { c, sessoes } = await montar(t);
  await c.proxima();
  c.mandar(INICIAR);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sessoes.criadas.length, 0);
});

test('iniciar cria UMA sessão com os dados do agente; ocupado até ela acabar; segunda é recusada', async (t) => {
  const { c, sessoes } = await montar(t);
  await c.proxima();
  c.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  await c.proxima();
  c.mandar(INICIAR);
  assert.deepEqual(await c.proxima(), { t: 'estado', livre: false, bloqueada: false, sid: 12 });
  assert.equal(sessoes.criadas.length, 1);
  const o = sessoes.criadas[0].opts;
  assert.equal(o.sid, 12);
  assert.equal(o.url, 'https://api.exemplo.test');
  assert.equal(o.token, INICIAR.token);
  assert.equal(o.controle, false);
  assert.ok(sessoes.criadas[0].iniciada);
  c.mandar({ ...INICIAR, sid: 13 });
  const log = await c.proxima();
  assert.equal(log.t, 'log');
  assert.ok(!log.msg.includes(INICIAR.token), 'token no log');
  assert.equal(sessoes.criadas.length, 1);
  // bloqueada vai ao agente
  o.aoEstado({ bloqueada: true });
  assert.deepEqual(await c.proxima(), { t: 'estado', livre: false, bloqueada: true, sid: 12 });
  sessoes.criadas[0].terminar('encerrada');
  assert.deepEqual(await c.proxima(), { t: 'estado', livre: true, bloqueada: false });
});

test('iniciar torto (sem token, URL que não é http) é ignorado', async (t) => {
  const { c, sessoes } = await montar(t);
  await c.proxima();
  c.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  await c.proxima();
  c.mandar({ ...INICIAR, token: undefined });
  c.mandar({ ...INICIAR, url: 'file:///c:/x' });
  c.mandar({ ...INICIAR, controle: 'sim' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sessoes.criadas.length, 0);
});

test('sair livre sai na hora (remover → código 3); com sessão espera o fim', async (t) => {
  const a = await montar(t);
  await a.c.proxima();
  a.c.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  await a.c.proxima();
  a.c.mandar({ t: 'sair', remover: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(a.saidas, [CODIGO_REMOVIDO]);

  const b = await montar(t);
  await b.c.proxima();
  b.c.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  await b.c.proxima();
  b.c.mandar(INICIAR);
  await b.c.proxima();
  b.c.mandar({ t: 'sair' });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(b.saidas, [], 'saiu no meio da sessão');
  b.sessoes.criadas[0].terminar();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(b.saidas, [0]);
});

test('agente caiu: religa (5 s) e a sessão em curso não é cortada', async (t) => {
  const timers = [];
  const relogio = {
    setTimeout: (fn, ms) => {
      const h = { fn, ms, unref() {} };
      timers.push(h);
      return h;
    },
    clearTimeout: () => {},
  };
  const { c, sessoes, agente } = await montar(t, { relogio });
  await c.proxima();
  c.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  await c.proxima();
  c.mandar(INICIAR);
  await c.proxima();
  c.s.destroy();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(timers.at(-1).ms, 5000);
  timers.at(-1).fn();
  const c2 = await agente.proximaConexao();
  assert.ok(c2, 'não religou');
  assert.equal((await c2.proxima()).t, 'ola');
  c2.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  // reconectado no meio da sessão: avisa que está ocupado
  assert.deepEqual(await c2.proxima(), { t: 'estado', livre: false, bloqueada: false, sid: 12 });
  assert.equal(sessoes.criadas.length, 1);
});

test('node dist/click-agent.cjs --tela sem agente não derruba nada (fica religando)', async (t) => {
  const { bundle } = await import('../build-bundle.mjs');
  const arq = bundle();
  assert.ok(fs.existsSync(arq));
  const p = spawn(process.execPath, [arq, '--tela'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    // porta sem ninguém (o porta.txt do dev não existe: a padrão 8789 pode estar em uso por um agente de dev)
    cwd: path.join(__dirname, '..'),
  });
  t.after(() => p.exitCode === null && p.kill());
  let saida = '';
  p.stdout.on('data', (d) => (saida += d));
  p.stderr.on('data', (d) => (saida += d));
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(p.exitCode, null, `o ajudante saiu: ${saida}`);
  assert.ok(!/Error|at .*\.cjs/.test(saida), saida);
  assert.ok(!/\[agente\]/.test(saida), 'carregou o index.js do agente');
});

// ------------------------------------------------------------ canal local conferido (revisão T4-6)

async function aceitoCom(t, extra) {
  const m = await montar(t, extra);
  await m.c.proxima();
  m.c.mandar({ t: 'aceito', sessao: 2, usuario: 'p' });
  await m.c.proxima();
  return m;
}

test('a sessão usa a URL do api.txt (gravado pelo agente SYSTEM); iniciar com URL diferente é recusado', async (t) => {
  const { c, sessoes } = await aceitoCom(t, { apiUrl: () => 'https://api.exemplo.test/' });
  c.mandar({ ...INICIAR, url: 'https://malicioso.test' });
  const log = await c.proxima();
  assert.equal(log.t, 'log');
  assert.match(log.msg, /URL/);
  assert.equal(sessoes.criadas.length, 0);
  // mesma URL (a barra final não conta): vale, e a sessão recebe a do api.txt
  c.mandar(INICIAR);
  assert.deepEqual(await c.proxima(), { t: 'estado', livre: false, bloqueada: false, sid: 12 });
  assert.equal(sessoes.criadas.length, 1);
  assert.equal(sessoes.criadas[0].opts.url, 'https://api.exemplo.test');
});

test('sem api.txt (instalação antiga ou arquivo apagado): nenhum iniciar é aceito', async (t) => {
  const { c, sessoes } = await aceitoCom(t, { apiUrl: () => null });
  c.mandar(INICIAR);
  const log = await c.proxima();
  assert.equal(log.t, 'log');
  assert.equal(sessoes.criadas.length, 0);
});

test('relê o porta.txt a cada religação (o agente reiniciado pode ter subido em outra porta)', async (t) => {
  const timers = [];
  const relogio = {
    setTimeout: (fn, ms) => {
      const h = { fn, ms, unref() {} };
      timers.push(h);
      return h;
    },
    clearTimeout: () => {},
  };
  const primeiro = await agenteDeMentira(t);
  const segundo = await agenteDeMentira(t);
  let porta = primeiro.porta;
  let lidas = 0;
  const aj = criarAjudante({
    porta: () => {
      lidas += 1;
      return porta;
    },
    criarSessao: sessaoDeMentira().criar,
    abrirNativo: () => ({}),
    io: () => ({}),
    apiUrl: () => 'https://api.exemplo.test',
    pid: 4321,
    sair: () => {},
    relogio,
  });
  t.after(() => aj.parar());
  aj.iniciar();
  const c1 = await primeiro.proximaConexao();
  assert.ok(c1);
  porta = segundo.porta;
  c1.s.destroy();
  await new Promise((r) => setTimeout(r, 50));
  timers.at(-1).fn();
  const c2 = await segundo.proximaConexao();
  assert.ok(c2, 'não religou na porta nova');
  assert.equal((await c2.proxima()).t, 'ola');
  assert.equal(lidas, 2, 'não releu a porta');
});

test('lerApi: lê a URL do api.txt (http/https), ignora lixo', () => {
  const { lerApi } = require('../src/tela/ajudante');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'aj-'));
  try {
    assert.equal(lerApi(dir), null);
    fs.writeFileSync(path.join(dir, 'api.txt'), 'https://api.exemplo.test/\r\n');
    assert.equal(lerApi(dir), 'https://api.exemplo.test');
    fs.writeFileSync(path.join(dir, 'api.txt'), 'file:///c:/x');
    assert.equal(lerApi(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
