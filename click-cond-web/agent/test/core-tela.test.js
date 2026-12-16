'use strict';
/**
 * core/tela.js — o lado SYSTEM da tela inteira (forma B): pasta `tela\` com ACL própria, cópias por rename,
 * tarefa de logon por XML, canal local em 127.0.0.1 conferido pelo sistema (D2) e entrega do início ao
 * ajudante da sessão certa, com a URL do próprio agente. `executar` e `identificarProcesso` são de mentira.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { criarTela, xmlDaTarefa } = require('../src/core/tela');
const { capacidadesDoAgente, urlComCapacidades, CAPACIDADES } = require('../src/core/capacidades');
const telemetria = require('../src/core/telemetria');

const TOKEN = 'A'.repeat(20) + crypto.randomBytes(16).toString('base64url').slice(0, 23);

function logDeMentira() {
  const linhas = [];
  const f = (nivel) => (...a) => linhas.push(`${nivel} ${a.join(' ')}`);
  return { log: f('info'), warn: f('aviso'), error: f('erro'), linhas };
}

function montar(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tela-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const exeAgente = path.join(dir, 'click-agent.exe');
  fs.writeFileSync(exeAgente, 'exe do agente v1');
  const chamadas = [];
  let tarefaExiste = extra.tarefaExiste === true;
  const executar = async (cmd, args) => {
    chamadas.push([cmd, ...args]);
    if (cmd === 'schtasks' && args[0] === '/Query') return { codigo: tarefaExiste ? 0 : 1, stdout: '', stderr: '' };
    if (cmd === 'schtasks' && args[0] === '/Create') tarefaExiste = true;
    if (cmd === 'schtasks' && args[0] === '/Delete') tarefaExiste = false;
    return { codigo: 0, stdout: '', stderr: '' };
  };
  // porta de origem do cliente → o que o "sistema" diz dela
  const donos = new Map();
  const identificarProcesso = async (portaRemota) => donos.get(portaRemota) || null;
  const log = logDeMentira();
  const tela = criarTela({
    dirAgente: dir,
    apiUrl: () => 'https://api.exemplo.test',
    versao: '2026.12.16',
    lerAsset: () => Buffer.from('nativo v1'),
    executar,
    identificarProcesso,
    log,
    plataforma: 'win32',
    isSea: () => true,
    exeAgente,
    portas: [0],
    prazoOlaMs: 150,
    maquina: 'PORTARIA-01',
    ...extra.opcoes,
  });
  t.after(() => tela.parar());
  return { dir, tela, chamadas, donos, log, exeAgente, dirTela: path.join(dir, 'tela') };
}

/** Cliente local: conecta, devolve {sock, linhas, proxima(), fechou}. */
function cliente(porta) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(porta, '127.0.0.1');
    const linhas = [];
    const esperando = [];
    let buf = '';
    let fechou = false;
    const aoFechar = [];
    sock.setEncoding('utf8');
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        const w = esperando.shift();
        if (w) w(l);
        else linhas.push(l);
      }
    });
    sock.on('close', () => {
      fechou = true;
      aoFechar.splice(0).forEach((f) => f());
      esperando.splice(0).forEach((w) => w(null));
    });
    sock.on('error', () => {});
    sock.on('connect', () =>
      resolve({
        sock,
        enviar: (o) => sock.write(typeof o === 'string' ? o : `${JSON.stringify(o)}\n`),
        proxima: (ms = 2000) =>
          linhas.length
            ? Promise.resolve(linhas.shift())
            : fechou
            ? Promise.resolve(null)
            : new Promise((r) => {
                const t = setTimeout(() => r(undefined), ms);
                esperando.push((l) => {
                  clearTimeout(t);
                  r(l);
                });
              }),
        fechado: (ms = 2000) =>
          fechou
            ? Promise.resolve(true)
            : new Promise((r) => {
                const t = setTimeout(() => r(false), ms);
                aoFechar.push(() => {
                  clearTimeout(t);
                  r(true);
                });
              }),
      }),
    );
    sock.on('error', reject);
  });
}

async function instalado(ctx) {
  ctx.tela.aplicarPoll({ habilitada: true, iniciar: [] });
  await ctx.tela.aguardarOperacoes();
  return ctx.tela.porta();
}

/** Ajudante legítimo da sessão `sessao`: conecta, o "sistema" confirma o exe da tela\, recebe aceito. */
async function ajudante(ctx, porta, { sessao = 2, usuario = 'porteiro', pid = 5000 + sessao, caminho } = {}) {
  const c = await cliente(porta);
  ctx.donos.set(c.sock.localPort, { pid, caminho: caminho || path.join(ctx.dirTela, 'click-agent-tela.exe'), sessao, usuario });
  c.enviar({ t: 'ola', pid, versao: '2026.12.16' });
  const aceito = await c.proxima();
  return { ...c, aceito };
}

// ------------------------------------------------------------ capacidade

test('capacidade tela só com telaDisponivel (win32 + SEA de verdade + asset do nativo)', (t) => {
  assert.deepEqual(capacidadesDoAgente({ tela: false }), [...CAPACIDADES]);
  assert.ok(capacidadesDoAgente({ tela: true }).includes('tela'));
  assert.ok(!CAPACIDADES.includes('tela'), 'tela não pode ser fixa');
  const url = urlComCapacidades('/api/facial/agent/condo/T/poll', capacidadesDoAgente({ tela: true }));
  assert.ok(new URL(url, 'http://x').searchParams.get('capacidades').split(',').includes('tela'));
  // sem o 2º argumento continua como antes
  assert.ok(!urlComCapacidades('/p').includes('tela'));

  assert.equal(montar(t).tela.telaDisponivel(), true);
  assert.equal(montar(t, { opcoes: { plataforma: 'linux' } }).tela.telaDisponivel(), false);
  assert.equal(montar(t, { opcoes: { isSea: () => false } }).tela.telaDisponivel(), false);
  assert.equal(montar(t, { opcoes: { lerAsset: () => { throw new Error('sem asset'); } } }).tela.telaDisponivel(), false);
});

test('telemetria: campo tela com os ajudantes e capacidades declaradas', () => {
  const p = telemetria.montarPayload({
    supervisor: { saudeTodos: () => [] },
    pendentes: () => 0,
    iniciadoEm: 'x',
    capacidades: capacidadesDoAgente({ tela: true }),
    tela: () => ({ ajudantes: [{ sessao: 2, usuario: 'p', maquina: 'M', livre: true, bloqueada: false, desde: null, versao: 'v' }] }),
  });
  assert.ok(p.capacidades.includes('tela'));
  assert.equal(p.tela.ajudantes[0].sessao, 2);
  // sem o getter (ou getter que lança) o campo não vai e o resto segue
  const sem = telemetria.montarPayload({ supervisor: { saudeTodos: () => [] }, pendentes: () => 0, iniciadoEm: 'x', tela: () => { throw new Error('x'); } });
  assert.equal(sem.tela, undefined);
  assert.ok(!sem.capacidades.includes('tela'));
});

// ------------------------------------------------------------ aplicarPoll

test('aplicarPoll é síncrono, não lança com lixo e não espera nada', (t) => {
  const { tela } = montar(t);
  for (const lixo of [undefined, null, 1, 'x', [], { habilitada: 'sim' }, { habilitada: true, iniciar: 'x' }, { habilitada: true, iniciar: [null, 1, { sid: 'a' }] }]) {
    const r = tela.aplicarPoll(lixo);
    assert.equal(r, undefined);
  }
  // indisponível: nem instala
  const ind = montar(t, { opcoes: { plataforma: 'linux' } });
  ind.tela.aplicarPoll({ habilitada: true });
  assert.equal(ind.chamadas.length, 0);
});

test('habilitada:true instala uma vez só: pasta, ACL, cópias, porta.txt, tarefa.xml UTF-16 e /Run na 1ª criação', async (t) => {
  const ctx = montar(t);
  ctx.tela.aplicarPoll({ habilitada: true });
  ctx.tela.aplicarPoll({ habilitada: true });
  await ctx.tela.aguardarOperacoes();
  ctx.tela.aplicarPoll({ habilitada: true });
  await ctx.tela.aguardarOperacoes();

  const icacls = ctx.chamadas.filter((c) => c[0] === 'icacls');
  assert.equal(icacls.length, 1);
  assert.deepEqual(icacls[0], [
    'icacls',
    ctx.dirTela,
    '/inheritance:r',
    '/grant:r',
    '*S-1-5-18:(OI)(CI)F',
    '*S-1-5-32-544:(OI)(CI)F',
    '*S-1-5-32-545:(OI)(CI)RX',
  ]);
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'click-agent-tela.exe'), 'utf8'), 'exe do agente v1');
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'prestare-tela.exe'), 'utf8'), 'nativo v1');
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'porta.txt'), 'utf8').trim(), String(ctx.tela.porta()));
  assert.ok(ctx.tela.porta() > 0);
  const xml = fs.readFileSync(path.join(ctx.dirTela, 'tarefa.xml'));
  assert.deepEqual([...xml.subarray(0, 2)], [0xff, 0xfe], 'UTF-16 LE com BOM');
  const texto = xml.subarray(2).toString('utf16le');
  assert.match(texto, /<LogonTrigger>/);
  assert.match(texto, /<GroupId>S-1-5-32-545<\/GroupId>/);
  assert.match(texto, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(texto, /<MultipleInstancesPolicy>Parallel<\/MultipleInstancesPolicy>/);
  assert.match(texto, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(texto, /<DisallowStartIfOnBatteries>false/);
  assert.ok(texto.includes(`<Command>"${path.join(ctx.dirTela, 'prestare-tela.exe')}"</Command>`));
  assert.match(texto, /<Arguments>--lancador<\/Arguments>/);

  const sch = ctx.chamadas.filter((c) => c[0] === 'schtasks');
  assert.deepEqual(sch.map((c) => c[1]), ['/Query', '/Create', '/Run']);
  assert.deepEqual(sch[1], ['schtasks', '/Create', '/TN', 'PrestareTela', '/XML', path.join(ctx.dirTela, 'tarefa.xml'), '/F']);
});

test('tarefa que já existia: recria (/F) mas não roda /Run de novo', async (t) => {
  const ctx = montar(t, { tarefaExiste: true });
  await instalado(ctx);
  assert.deepEqual(ctx.chamadas.filter((c) => c[0] === 'schtasks').map((c) => c[1]), ['/Query', '/Create']);
});

test('cópia muda por rename quando o sha256 muda; .old.exe livres são apagados', async (t) => {
  const ctx = montar(t);
  await instalado(ctx);
  // novo processo do agente (atualizado) com exe diferente: a cópia antiga vira .old e some se não estiver em uso
  fs.writeFileSync(ctx.exeAgente, 'exe do agente v2');
  const ctx2 = { ...ctx };
  const tela2 = criarTela({
    dirAgente: ctx.dir,
    apiUrl: () => 'https://api.exemplo.test',
    versao: 'v2',
    lerAsset: () => Buffer.from('nativo v1'),
    executar: async () => ({ codigo: 0, stdout: '', stderr: '' }),
    identificarProcesso: async () => null,
    log: logDeMentira(),
    plataforma: 'win32',
    isSea: () => true,
    exeAgente: ctx.exeAgente,
    portas: [0],
  });
  t.after(() => tela2.parar());
  ctx2.tela = tela2;
  await instalado(ctx2);
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'click-agent-tela.exe'), 'utf8'), 'exe do agente v2');
  assert.deepEqual(fs.readdirSync(ctx.dirTela).filter((f) => /\.old\.exe$/i.test(f)), []);
});

test('poll sem a chave tela não conta nem zera; 3× habilitada:false seguidos removem (sair + /Delete)', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const a = await ajudante(ctx, porta);
  assert.equal(a.aceito.t, 'aceito');

  ctx.tela.aplicarPoll({ habilitada: false });
  ctx.tela.aplicarPoll(undefined); // não conta nem zera
  ctx.tela.aplicarPoll({ habilitada: false });
  await ctx.tela.aguardarOperacoes();
  assert.ok(!ctx.chamadas.some((c) => c[1] === '/Delete'));
  ctx.tela.aplicarPoll({ habilitada: true }); // zera
  ctx.tela.aplicarPoll({ habilitada: false });
  ctx.tela.aplicarPoll({ habilitada: false });
  await ctx.tela.aguardarOperacoes();
  assert.ok(!ctx.chamadas.some((c) => c[1] === '/Delete'));
  ctx.tela.aplicarPoll({ habilitada: false });
  await ctx.tela.aguardarOperacoes();
  assert.deepEqual(
    ctx.chamadas.filter((c) => c[1] === '/Delete'),
    [['schtasks', '/Delete', '/TN', 'PrestareTela', '/F']],
  );
  assert.deepEqual(await a.proxima(), { t: 'sair', remover: true });
  // os arquivos ficam
  assert.ok(fs.existsSync(path.join(ctx.dirTela, 'prestare-tela.exe')));
  // um 4º false não remove de novo
  ctx.tela.aplicarPoll({ habilitada: false });
  await ctx.tela.aguardarOperacoes();
  assert.equal(ctx.chamadas.filter((c) => c[1] === '/Delete').length, 1);
});

// ------------------------------------------------------------ servidor local

test('ajudante conferido (caminho da tela\\ e PID do ola) recebe aceito com sessão e usuário do sistema', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const mudou = [];
  ctx.tela.aoMudar(() => mudou.push(1));
  const a = await ajudante(ctx, porta, { sessao: 2, usuario: 'porteiro' });
  assert.deepEqual(a.aceito, { t: 'aceito', sessao: 2, usuario: 'porteiro' });
  assert.ok(mudou.length >= 1);
  const lista = ctx.tela.ajudantes();
  assert.equal(lista.length, 1);
  assert.deepEqual(
    { ...lista[0], desde: typeof lista[0].desde },
    { sessao: 2, usuario: 'porteiro', maquina: 'PORTARIA-01', livre: true, bloqueada: false, desde: 'string', versao: '2026.12.16' },
  );
});

test('caminho fora da tela\\ é recusado, desconectado e nunca recebe iniciar', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const a = await ajudante(ctx, porta, { caminho: path.join(ctx.dir, 'click-agent.exe') });
  assert.equal(a.aceito, null);
  assert.ok(await a.fechado());
  const b = await ajudante(ctx, porta, { sessao: 3, caminho: 'C:\\Users\\x\\AppData\\click-agent-tela.exe' });
  assert.equal(b.aceito, null);
  ctx.tela.aplicarPoll({ habilitada: true, iniciar: [{ sid: 9, sessao: 2, operadora: 'Ana', controle: false, token: TOKEN }] });
  assert.equal(ctx.tela.ajudantes().length, 0);
  assert.ok(ctx.log.linhas.some((l) => /recusad/.test(l)));
});

test('.old.exe da troca dentro da tela\\ é aceito', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const a = await ajudante(ctx, porta, { caminho: path.join(ctx.dirTela, 'click-agent-tela.1765900000000.old.exe') });
  assert.equal(a.aceito.t, 'aceito');
});

test('PID divergente do ola é recusado', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const c = await cliente(porta);
  ctx.donos.set(c.sock.localPort, { pid: 111, caminho: path.join(ctx.dirTela, 'click-agent-tela.exe'), sessao: 2, usuario: 'p' });
  c.enviar({ t: 'ola', pid: 222, versao: 'v' });
  assert.equal(await c.proxima(), null);
  assert.ok(await c.fechado());
});

test('GET / HTTP/1.1 (navegador) fecha a conexão', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const c = await cliente(porta);
  c.enviar('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  assert.ok(await c.fechado());
});

test('sem ola dentro do prazo, fecha', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const c = await cliente(porta);
  assert.ok(await c.fechado(2000));
});

test('linha maior que 64 KB fecha; mais de 8 conexões são recusadas', async (t) => {
  const ctx = montar(t, { opcoes: { prazoOlaMs: 5000 } });
  const porta = await instalado(ctx);
  const c = await cliente(porta);
  c.enviar('x'.repeat(70 * 1024));
  assert.ok(await c.fechado());
  const abertas = [];
  for (let i = 0; i < 8; i++) abertas.push(await cliente(porta));
  const nona = await cliente(porta);
  assert.ok(await nona.fechado());
  abertas.forEach((a) => a.sock.destroy());
});

test('porta ocupada: tenta a próxima e grava a escolhida no porta.txt', async (t) => {
  const ocupa = net.createServer();
  await new Promise((r) => ocupa.listen(0, '127.0.0.1', r));
  t.after(() => ocupa.close());
  const ocupada = ocupa.address().port;
  const ctx = montar(t, { opcoes: { portas: [ocupada, 0] } });
  const porta = await instalado(ctx);
  assert.notEqual(porta, ocupada);
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'porta.txt'), 'utf8').trim(), String(porta));
});

// ------------------------------------------------------------ entrega

test('iniciar vai ao ajudante livre da sessão certa, com a URL do agente (nunca do poll)', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const s2 = await ajudante(ctx, porta, { sessao: 2 });
  const s3 = await ajudante(ctx, porta, { sessao: 3 });
  ctx.tela.aplicarPoll({
    habilitada: true,
    iniciar: [{ sid: 12, sessao: 3, operadora: 'Ana', controle: false, token: TOKEN, url: 'https://malicioso.test' }],
  });
  const msg = await s3.proxima();
  assert.deepEqual(msg, { t: 'iniciar', sid: 12, token: TOKEN, url: 'https://api.exemplo.test', operadora: 'Ana', controle: false });
  assert.equal(await s2.proxima(200), undefined, 'a sessão 2 não recebe nada');
  // ocupado até o ajudante dizer que ficou livre
  assert.equal(ctx.tela.ajudantes().find((a) => a.sessao === 3).livre, false);
  s3.enviar({ t: 'estado', livre: false, bloqueada: true, sid: 12 });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(ctx.tela.ajudantes().find((a) => a.sessao === 3).bloqueada, true);
  s3.enviar({ t: 'estado', livre: true, bloqueada: false });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(ctx.tela.ajudantes().find((a) => a.sessao === 3).livre, true);
});

test('sem ajudante na sessão: só loga (a API encerra em 90 s); token nunca vai para o log', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const a = await ajudante(ctx, porta, { sessao: 2 });
  ctx.tela.aplicarPoll({ habilitada: true, iniciar: [{ sid: 7, sessao: 5, operadora: 'Ana', controle: true, token: TOKEN }] });
  ctx.tela.aplicarPoll({ habilitada: true, iniciar: [{ sid: 8, sessao: 2, operadora: 'Ana', controle: true, token: TOKEN }] });
  await a.proxima();
  // o ajudante tenta logar o token: o agente mascara
  a.enviar({ t: 'log', nivel: 'erro', msg: `falhou com ${TOKEN} \u0007` });
  await new Promise((r) => setTimeout(r, 50));
  const tudo = ctx.log.linhas.join('\n');
  assert.ok(/sessão 7/.test(tudo) && /nenhum ajudante/.test(tudo), tudo);
  assert.ok(/\[tela\]/.test(tudo));
  assert.ok(!tudo.includes(TOKEN), 'token apareceu no log');
  assert.ok(!tudo.includes('\u0007'));
});

test('xmlDaTarefa escapa o caminho', () => {
  const x = xmlDaTarefa('C:\\A&B\\tela');
  assert.ok(x.includes('C:\\A&amp;B\\tela\\prestare-tela.exe'));
});

test('index.js: poll declara as capacidades do processo e aplica tela só depois do 2xx; telemetria leva tela', () => {
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(fonte, /urlComCapacidades\(`\/api\/facial\/agent\/condo\/\$\{token\}\/poll`, capacidades\)/);
  assert.match(fonte, /capacidadesDoAgente\(\{ tela: tela\.telaDisponivel\(\) \}\)/);
  const iAval = fonte.indexOf('if (!avaliacao.ok) throw');
  const iTela = fonte.indexOf('tela.aplicarPoll(body.tela)');
  assert.ok(iAval > 0 && iTela > iAval, 'tela.aplicarPoll antes da avaliação do poll');
  assert.ok(!/await\s+tela\./.test(fonte), 'nada da tela é aguardado no laço');
  assert.match(fonte, /tela: \(\) => \(tela\.telaDisponivel\(\) \? \{ ajudantes: tela\.ajudantes\(\) \}/);
  assert.match(fonte, /tela\.aoMudar\(\(\) => telemetriaImediata\.pedir\(\)\)/);
});

test('install-windows.bat: o "Remover" também ensina a tirar a tarefa PrestareTela', () => {
  const bat = fs.readFileSync(path.join(__dirname, '..', 'install-windows.bat'), 'utf8');
  assert.match(bat, /schtasks \/Delete \/TN "PrestareTela" \/F/);
});

// ------------------------------------------------------------ onda de correção (revisão T4-6)

test('instalação grava api.txt com a URL do .env do agente (o ajudante só aceita essa); URL nova regrava na entrega', async (t) => {
  let url = 'https://api.exemplo.test';
  const ctx = montar(t, { opcoes: { apiUrl: () => url } });
  const porta = await instalado(ctx);
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'api.txt'), 'utf8').trim(), 'https://api.exemplo.test');
  const a = await ajudante(ctx, porta, { sessao: 2 });
  url = 'https://api2.exemplo.test';
  ctx.tela.aplicarPoll({ habilitada: true, iniciar: [{ sid: 3, sessao: 2, operadora: 'Ana', controle: false, token: TOKEN }] });
  const m = await a.proxima();
  assert.equal(m.url, 'https://api2.exemplo.test');
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'api.txt'), 'utf8').trim(), 'https://api2.exemplo.test');
});

test('ajudante de versão antiga: na aceitação recebe sair (e nunca o iniciar); da versão certa fica', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const velho = await cliente(porta);
  ctx.donos.set(velho.sock.localPort, { pid: 7001, caminho: path.join(ctx.dirTela, 'click-agent-tela.exe'), sessao: 2, usuario: 'p' });
  velho.enviar({ t: 'ola', pid: 7001, versao: '2026.01.01' });
  assert.equal((await velho.proxima()).t, 'aceito');
  assert.deepEqual(await velho.proxima(), { t: 'sair' });
  ctx.tela.aplicarPoll({ habilitada: true, iniciar: [{ sid: 4, sessao: 2, operadora: 'Ana', controle: false, token: TOKEN }] });
  assert.equal(await velho.proxima(200), undefined, 'ajudante velho recebeu iniciar');
  const novo = await ajudante(ctx, porta, { sessao: 3 });
  assert.equal(novo.aceito.t, 'aceito');
  assert.equal(await novo.proxima(200), undefined, 'mandou sair ao da versão certa');
});

test('ajudante de versão antiga ocupado: recebe sair quando fica livre', async (t) => {
  const ctx = montar(t);
  const porta = await instalado(ctx);
  const c = await cliente(porta);
  ctx.donos.set(c.sock.localPort, { pid: 7002, caminho: path.join(ctx.dirTela, 'click-agent-tela.exe'), sessao: 2, usuario: 'p' });
  // reconectou no meio de uma sessão (o agente foi atualizado): avisa ocupado antes de qualquer coisa
  c.enviar({ t: 'ola', pid: 7002, versao: '2026.01.01' });
  assert.equal((await c.proxima()).t, 'aceito');
  // a 1ª mensagem do sair na aceitação é ignorada pelo ajudante ocupado; ele segue e avisa ocupado
  await c.proxima(200);
  c.enviar({ t: 'estado', livre: false, bloqueada: false, sid: 9 });
  await new Promise((r) => setTimeout(r, 50));
  c.enviar({ t: 'estado', livre: true, bloqueada: false });
  assert.deepEqual(await c.proxima(), { t: 'sair' });
});

test('conferências do sistema: no máximo 2 ao mesmo tempo', async (t) => {
  let simultaneas = 0;
  let pico = 0;
  const liberar = [];
  const donos = new Map();
  const ctx = montar(t, {
    opcoes: {
      prazoOlaMs: 5000,
      identificarProcesso: async (portaRemota) => {
        simultaneas += 1;
        pico = Math.max(pico, simultaneas);
        await new Promise((r) => liberar.push(r));
        simultaneas -= 1;
        return donos.get(portaRemota) || null;
      },
    },
  });
  const porta = await instalado(ctx);
  const cs = [];
  for (let i = 0; i < 5; i++) {
    const c = await cliente(porta);
    donos.set(c.sock.localPort, { pid: 8000 + i, caminho: path.join(ctx.dirTela, 'click-agent-tela.exe'), sessao: 10 + i, usuario: 'p' });
    c.enviar({ t: 'ola', pid: 8000 + i, versao: '2026.12.16' });
    cs.push(c);
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(pico, 2);
  // libera uma a uma: as da fila entram conforme as primeiras terminam
  for (let i = 0; i < 20 && liberar.length; i++) {
    liberar.shift()();
    await new Promise((r) => setTimeout(r, 30));
  }
  for (const c of cs) assert.equal((await c.proxima()).t, 'aceito');
  assert.equal(pico, 2);
});

test('3 recusas da mesma origem pausam a origem por 30 s (fecha sem conferir); log de recusa no máximo 1 por minuto', async (t) => {
  let agora = 1_000_000;
  let conferencias = 0;
  const ctx = montar(t, {
    opcoes: {
      agora: () => agora,
      identificarProcesso: async () => {
        conferencias += 1;
        return { pid: 1, caminho: 'C:\\outro\\x.exe', sessao: 2, usuario: 'p' };
      },
    },
  });
  const porta = await instalado(ctx);
  const tentar = async () => {
    const c = await cliente(porta);
    c.enviar({ t: 'ola', pid: 666, versao: 'v' });
    assert.ok(await c.fechado());
  };
  for (let i = 0; i < 3; i++) await tentar();
  assert.equal(conferencias, 3);
  await tentar();
  assert.equal(conferencias, 3, 'conferiu a origem pausada');
  assert.equal(ctx.log.linhas.filter((l) => /recusad/.test(l)).length, 1, 'mais de um log de recusa no minuto');
  agora += 30_001;
  await tentar();
  assert.equal(conferencias, 4);
  agora += 60_000;
  await tentar();
  assert.equal(ctx.log.linhas.filter((l) => /recusad/.test(l)).length, 2);
});

test('desligado com o agente reiniciado: sobe o servidor, manda sair+remover a quem conectar e só então remove a tarefa', async (t) => {
  const ctx = montar(t, { opcoes: { esperaRemoverMs: 400 } });
  // instalação de uma partida anterior: a pasta e o exe existem, o servidor desta partida não subiu
  fs.mkdirSync(ctx.dirTela, { recursive: true });
  fs.writeFileSync(path.join(ctx.dirTela, 'click-agent-tela.exe'), 'velho');
  for (let i = 0; i < 3; i++) ctx.tela.aplicarPoll({ habilitada: false });
  let porta = null;
  for (let i = 0; i < 50 && !porta; i++) {
    await new Promise((r) => setTimeout(r, 10));
    porta = ctx.tela.porta();
  }
  assert.ok(porta, 'não subiu o servidor para avisar os ajudantes');
  assert.equal(fs.readFileSync(path.join(ctx.dirTela, 'porta.txt'), 'utf8').trim(), String(porta));
  const a = await ajudante(ctx, porta, { sessao: 2 });
  assert.equal(a.aceito.t, 'aceito');
  assert.deepEqual(await a.proxima(), { t: 'sair', remover: true });
  assert.ok(!ctx.chamadas.some((c) => c[1] === '/Delete'), 'removeu a tarefa antes da janela');
  await ctx.tela.aguardarOperacoes();
  assert.deepEqual(ctx.chamadas.filter((c) => c[1] === '/Delete'), [['schtasks', '/Delete', '/TN', 'PrestareTela', '/F']]);
  assert.ok(await a.fechado(), 'o servidor ficou de pé depois da remoção');
});

test('desligado sem nada instalado (condomínio nunca liberado): não sobe servidor nem chama schtasks', async (t) => {
  const ctx = montar(t, { opcoes: { esperaRemoverMs: 50 } });
  for (let i = 0; i < 3; i++) ctx.tela.aplicarPoll({ habilitada: false });
  await ctx.tela.aguardarOperacoes();
  assert.equal(ctx.tela.porta(), null);
  assert.equal(ctx.chamadas.length, 0);
});
