'use strict';
/**
 * Ajudante nativo da tela inteira (prestare-tela.exe, C# 5): compila com o csc.exe do Windows, o --autoteste
 * captura em memória, o --captura só fala depois da faixa e sai no {"sair":true}, e o build em modo seco
 * gera o sea-config com o asset. Pulados fora do Windows, sem csc.exe ou com PULAR_TELA_NATIVA=1. O teste
 * visual da faixa, os ganchos de entrada local e o atalho Ctrl+Shift+F12 são conferidos na bancada; aqui só o
 * que dá para ver na fonte.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const EXE = path.join(RAIZ, 'dist', 'prestare-tela.exe');
const NO_WINDOWS = process.platform === 'win32';
const CSC = NO_WINDOWS
  ? ['Framework64', 'Framework']
      .map((fw) => path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe'))
      .find((c) => fs.existsSync(c))
  : null;
// PULAR_TELA_NATIVA=1 pula os testes que compilam e rodam o nativo de verdade (máquina sem área de trabalho,
// CI lento); os testes de fonte continuam.
const pular =
  process.env.PULAR_TELA_NATIVA === '1'
    ? 'PULAR_TELA_NATIVA=1'
    : !NO_WINDOWS
    ? 'só no Windows'
    : !CSC
    ? 'sem csc.exe'
    : false;

/** Lê os registros [u32 n][json][u32 m][jpeg] de um buffer acumulado. */
function registros(buf) {
  const lista = [];
  let i = 0;
  while (buf.length - i >= 4) {
    const n = buf.readUInt32LE(i);
    if (buf.length - i < 4 + n + 4) break;
    const cab = JSON.parse(buf.subarray(i + 4, i + 4 + n).toString('utf8'));
    const m = buf.readUInt32LE(i + 4 + n);
    if (buf.length - i < 8 + n + m) break;
    lista.push({ cab, jpeg: buf.subarray(i + 8 + n, i + 8 + n + m) });
    i += 8 + n + m;
  }
  return lista;
}

function esperarSaida(proc, ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    proc.on('exit', (codigo) => {
      clearTimeout(t);
      resolve(codigo);
    });
  });
}

test('compila sem erro em C# 5 (build-exe.mjs --seco) e gera o sea-config com o asset', { skip: pular }, () => {
  execFileSync(process.execPath, ['build-exe.mjs', '--seco'], { cwd: RAIZ, stdio: 'pipe', timeout: 120000 });
  assert.ok(fs.existsSync(EXE), 'dist/prestare-tela.exe não foi gerado');
  assert.ok(fs.statSync(EXE).size > 10 * 1024, 'exe pequeno demais');
  const cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'sea-config.gerado.json'), 'utf8'));
  assert.deepEqual(cfg.assets, { 'prestare-tela.exe': 'dist/prestare-tela.exe' });
  // A base continua sem o asset (é a que vale fora do Windows).
  const base = JSON.parse(fs.readFileSync(path.join(RAIZ, 'sea-config.json'), 'utf8'));
  assert.equal(base.main, cfg.main);
  assert.equal(base.assets, undefined);
});

test('o build só aceita o nativo compilado como C# 5 (nada de recurso do C# 6+ nos fontes)', () => {
  const pasta = path.join(RAIZ, 'tela-nativa');
  for (const f of fs.readdirSync(pasta).filter((x) => x.endsWith('.cs'))) {
    const texto = fs.readFileSync(path.join(pasta, f), 'utf8').replace(/\/\/[^\n]*/g, '');
    assert.ok(!/\$"/.test(texto), `${f}: interpolação $"" é C# 6`);
    assert.ok(!/\?\.[A-Za-z]/.test(texto), `${f}: ?. é C# 6`);
    assert.ok(!/\bnameof\s*\(/.test(texto), `${f}: nameof é C# 6`);
  }
  const src = fs.readFileSync(path.join(RAIZ, 'build-exe.mjs'), 'utf8');
  assert.match(src, /-langversion:5/);
});

test('a tabela de teclas do nativo cobre os 71 códigos que a API manda (TECLAS_PC)', () => {
  const api = fs.readFileSync(path.join(RAIZ, '..', 'apps', 'api', 'src', 'app', 'suporte-tela', 'tela-pc.ts'), 'utf8');
  const bloco = api.slice(api.indexOf('export const TECLAS_PC'), api.indexOf('export const MODS_PC'));
  const nomes = [...bloco.matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]).filter((n) => n !== 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  assert.ok(nomes.length >= 20, 'não achei as teclas nomeadas da API');
  const cs = fs.readFileSync(path.join(RAIZ, 'tela-nativa', 'Entrada.cs'), 'utf8');
  for (const n of nomes) assert.ok(cs.includes(`t["${n}"]`), `tecla ${n} fora da tabela do Entrada.cs`);
  // Letras, dígitos e F1–F12 entram por laço.
  assert.match(cs, /t\["Key" \+ c\]/);
  assert.match(cs, /t\["Digit" \+ c\]/);
  assert.match(cs, /t\["F" \+ i\]/);
});

test('--autoteste devolve uma linha JSON válida e sai com 0', { skip: pular }, () => {
  if (!fs.existsSync(EXE)) execFileSync(process.execPath, ['build-exe.mjs', '--seco'], { cwd: RAIZ, stdio: 'pipe' });
  const saida = execFileSync(EXE, ['--autoteste'], { encoding: 'utf8', timeout: 20000 });
  const r = JSON.parse(saida.trim());
  if (r.ok) {
    assert.ok(r.larg >= 1 && r.larg <= 1280, `larg ${r.larg}`);
    assert.ok(r.alt >= 1 && r.alt <= 1280, `alt ${r.alt}`);
    assert.ok(r.bytes > 0);
  } else {
    assert.equal(r.motivo, 'sem_area_de_trabalho');
  }
});

test('--captura: {"sair":true} sem faixa nem pedido sai sem escrever quadro', { skip: pular }, async () => {
  if (!fs.existsSync(EXE)) execFileSync(process.execPath, ['build-exe.mjs', '--seco'], { cwd: RAIZ, stdio: 'pipe' });
  const p = spawn(EXE, ['--captura'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let buf = Buffer.alloc(0);
  p.stdout.on('data', (d) => (buf = Buffer.concat([buf, d])));
  p.stdin.write('{"sair":true}\n');
  const codigo = await esperarSaida(p, 10000);
  if (codigo === null) p.kill();
  assert.equal(codigo, 0, 'o processo não saiu');
  assert.ok(!registros(buf).some((r) => r.cab.t === 'quadro'), 'escreveu quadro');
});

test('--captura: fim do stdin (Node morreu) encerra o processo', { skip: pular }, async () => {
  const p = spawn(EXE, ['--captura'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  p.stdout.resume();
  p.stdin.end();
  const codigo = await esperarSaida(p, 10000);
  if (codigo === null) p.kill();
  assert.equal(codigo, 0);
});

test('--captura: quadro só depois de faixa_visivel; completo, depois igual ou retângulo sujo', { skip: pular }, async () => {
  const p = spawn(EXE, ['--captura'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let buf = Buffer.alloc(0);
  const chegou = [];
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    const rs = registros(buf);
    while (chegou.length < rs.length) chegou.push(rs[chegou.length]);
  });
  const esperar = async (pred, ms) => {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      const r = chegou.find(pred);
      if (r) return r;
      await new Promise((res) => setTimeout(res, 50));
    }
    return null;
  };
  try {
    const visivel = await esperar((r) => r.cab.t === 'faixa_visivel', 10000);
    assert.ok(visivel, 'faixa_visivel não chegou');
    assert.equal(chegou[0].cab.t, 'faixa_visivel', 'algo saiu antes da faixa');
    p.stdin.write('{"faixa":{"operadora":"Teste","controle":false,"conectando":false}}\n');
    p.stdin.write('{"quadro":{"completo":true}}\n');
    const q = await esperar((r) => r.cab.t === 'quadro' || r.cab.t === 'igual' || r.cab.t === 'erro', 10000);
    assert.ok(q, 'nenhuma resposta ao pedido de quadro');
    if (q.cab.t === 'quadro') {
      assert.equal(q.cab.completo, true);
      assert.equal(q.cab.x, 0);
      assert.equal(q.cab.y, 0);
      assert.equal(q.cab.w, q.cab.larg);
      assert.equal(q.cab.h, q.cab.alt);
      assert.ok(q.cab.larg <= 1280 && q.cab.alt <= 1280);
      assert.equal(q.jpeg[0], 0xff, 'não é JPEG');
      assert.equal(q.jpeg[1], 0xd8, 'não é JPEG');
      assert.ok(q.jpeg.length <= 1000 * 1024);
      const antes = chegou.length;
      p.stdin.write('{"quadro":{"completo":false}}\n');
      const q2 = await esperar((r) => chegou.indexOf(r) >= antes && ['quadro', 'igual', 'erro'].includes(r.cab.t), 10000);
      assert.ok(q2, 'o segundo pedido não teve resposta');
      if (q2.cab.t === 'quadro') {
        assert.equal(q2.cab.completo, false);
        assert.ok(q2.cab.x + q2.cab.w <= q2.cab.larg && q2.cab.y + q2.cab.h <= q2.cab.alt);
      }
    }
    p.stdin.write('{"sair":true}\n');
    assert.equal(await esperarSaida(p, 10000), 0);
  } finally {
    if (p.exitCode === null) p.kill();
  }
});

test('--captura: a faixa visível passa pelos tiques de 1 s (conferência e recentralização) sem encerrar', { skip: pular }, async () => {
  const p = spawn(EXE, ['--captura'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let buf = Buffer.alloc(0);
  p.stdout.on('data', (d) => (buf = Buffer.concat([buf, d])));
  const esperar = async (pred, ms) => {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      const r = registros(buf).find(pred);
      if (r) return r;
      await new Promise((res) => setTimeout(res, 50));
    }
    return null;
  };
  try {
    assert.ok(await esperar((r) => r.cab.t === 'faixa_visivel', 10000), 'faixa_visivel não chegou');
    await new Promise((res) => setTimeout(res, 2500));
    assert.ok(!registros(buf).some((r) => r.cab.t === 'encerrar'), 'a faixa visível foi tomada por escondida');
    assert.equal(p.exitCode, null);
    p.stdin.write('{"quadro":{"completo":true}}\n');
    assert.ok(await esperar((r) => ['quadro', 'igual', 'erro'].includes(r.cab.t), 10000), 'a captura parou');
    p.stdin.write('{"sair":true}\n');
    assert.equal(await esperarSaida(p, 10000), 0);
  } finally {
    if (p.exitCode === null) p.kill();
  }
});

// ------------------------------------------------------------ revisão T4-6 (o que dá para conferir sem bancada)

const fonte = (f) => fs.readFileSync(path.join(RAIZ, 'tela-nativa', f), 'utf8');
function metodo(texto, assinatura) {
  const i = texto.indexOf(assinatura);
  assert.ok(i >= 0, `não achei ${assinatura}`);
  let j = texto.indexOf('{', i);
  let nivel = 0;
  for (let k = j; k < texto.length; k++) {
    if (texto[k] === '{') nivel++;
    else if (texto[k] === '}' && --nivel === 0) return texto.slice(i, k + 1);
  }
  return texto.slice(i);
}

test('entrada local tem prioridade: ganchos LL olham o bit INJECTED e o Entrada descarta o comando', () => {
  const nativo = fonte('Nativo.cs');
  assert.match(nativo, /WH_MOUSE_LL = 14/);
  assert.match(nativo, /WH_KEYBOARD_LL = 13/);
  assert.match(nativo, /LLMHF_INJECTED = 0x01/);
  assert.match(nativo, /LLKHF_INJECTED = 0x10/);
  assert.match(nativo, /SetWindowsHookEx/);
  assert.match(nativo, /CallNextHookEx/);
  const programa = fonte('Programa.cs');
  // ganchos no thread da UI, antes do Application.Run (o laço de mensagens que já existe)
  const capturar = metodo(programa, 'private static int Capturar()');
  assert.ok(capturar.indexOf('LocalPrimeiro.Ligar') >= 0 && capturar.indexOf('LocalPrimeiro.Ligar') < capturar.indexOf('Application.Run'));
  const entrada = metodo(fonte('Entrada.cs'), 'public static void Executar(');
  assert.match(entrada, /LocalPrimeiro\.Descartar\(tipo\)/);
  const local = fonte('LocalPrimeiro.cs');
  // mover/clicar/rolar: mouse OU teclado recente; tecla/texto: teclado recente
  assert.match(local, /case "mover":/);
  assert.match(local, /case "tecla":/);
  assert.match(local, /case "texto":/);
  assert.match(local, /"local"/, 'o descarte avisa o Node com o evento local');
});

test('atalho Ctrl+Shift+F12 encerra como o botão, e a faixa diz isso', () => {
  const faixa = fonte('Faixa.cs');
  assert.match(faixa, /RegisterHotKey\(/);
  assert.match(faixa, /MOD_CONTROL \| Win\.MOD_SHIFT|MOD_CONTROL \| MOD_SHIFT/);
  assert.match(faixa, /VK_F12/);
  assert.match(faixa, /WM_HOTKEY/);
  assert.ok(faixa.includes('Ctrl+Shift+F12 encerra'));
  assert.match(fonte('Nativo.cs'), /VK_F12 = 0x7B/);
});

test('Encerrar não bloqueia: o relógio de saída de 2 s é armado antes de escrever "encerrar", e fora do thread da UI', () => {
  const enc = metodo(fonte('Faixa.cs'), 'private void Encerrar()');
  const iTimer = enc.indexOf('new System.Threading.Timer');
  const iEvento = enc.indexOf('Protocolo.Evento("encerrar")');
  assert.ok(iTimer >= 0 && iEvento > iTimer, 'timer depois da escrita');
  assert.match(enc, /ThreadPool\.QueueUserWorkItem/);
});

test('faixa invisível, minimizada ou transparente no tique de 1 s para a captura e encerra', () => {
  const programa = fonte('Programa.cs');
  const tique = metodo(programa, 'private static void TiqueDoCursor(');
  assert.match(tique, /FaixaEscondida\(h\)/);
  assert.match(tique, /PararCaptura\(\)/);
  assert.match(tique, /Protocolo\.Evento\("encerrar"\)/);
  const escondida = metodo(programa, 'private static bool FaixaEscondida(');
  assert.match(escondida, /IsWindowVisible/);
  assert.match(escondida, /IsIconic/);
  assert.match(escondida, /WS_EX_LAYERED/);
  assert.match(escondida, /GetLayeredWindowAttributes/);
  assert.match(escondida, /LWA_ALPHA/);
  const nativo = fonte('Nativo.cs');
  assert.match(nativo, /static extern bool IsIconic\(/);
  assert.match(nativo, /GWL_EXSTYLE = -20/);
  assert.match(nativo, /LWA_ALPHA = 0x2/);
  assert.match(nativo, /SWP_ASYNCWINDOWPOS = 0x4000/);
});

test('a faixa é recolocada no topo ao centro do monitor principal a cada 1 s (sem SWP_NOMOVE)', () => {
  const programa = fonte('Programa.cs');
  const tique = metodo(programa, 'private static void TiqueDoCursor(');
  // escondida é conferida antes de recolocar: SetWindowPos numa minimizada mexeria só na posição restaurada
  assert.ok(tique.indexOf('FaixaEscondida(h)') >= 0 && tique.indexOf('FaixaEscondida(h)') < tique.indexOf('Faixa.Recolocar('));
  assert.match(tique, /SWP_ASYNCWINDOWPOS/, 'outro thread: o tique não espera a UI');
  const faixa = fonte('Faixa.cs');
  const recolocar = metodo(faixa, 'public static void Recolocar(');
  assert.match(recolocar, /Screen\.PrimaryScreen\.Bounds/);
  assert.match(recolocar, /HWND_TOPMOST/);
  assert.ok(!/SWP_NOMOVE/.test(recolocar), 'reposiciona: sem SWP_NOMOVE');
  const noTopo = metodo(faixa, 'private void NoTopo()');
  assert.match(noTopo, /Recolocar\(/);
  assert.ok(!/SWP_NOMOVE/.test(noTopo));
});
