'use strict';

/**
 * agent/src/tela/nativo.js — o processo `prestare-tela.exe --captura` visto pelo ajudante Node.
 *
 * stdin: uma linha JSON por mensagem ({faixa}, {quadro}, {entrada}, {destacar}, {sair}).
 * stdout: registros [u32 LE n][cabeçalho JSON UTF-8][u32 LE m][m bytes de JPEG] (m = 0 nos eventos).
 * Registro torto (tamanho absurdo, cabeçalho que não é JSON) derruba o fluxo: quem chama mata o processo.
 */

const { Transform } = require('stream');
const { EventEmitter } = require('events');
const childProcess = require('child_process');

const MAX_CABECALHO = 64 * 1024;
const MAX_JPEG = 2 * 1024 * 1024;

/** Transform (objectMode na saída) que emite { cabecalho, jpeg } por registro, aguentando pedaços partidos. */
function decodificador({ maxCabecalho = MAX_CABECALHO, maxJpeg = MAX_JPEG } = {}) {
  let buf = Buffer.alloc(0);
  return new Transform({
    readableObjectMode: true,
    transform(pedaco, _enc, feito) {
      buf = buf.length ? Buffer.concat([buf, pedaco]) : pedaco;
      try {
        for (;;) {
          if (buf.length < 4) break;
          const n = buf.readUInt32LE(0);
          if (n < 2 || n > maxCabecalho) throw new Error(`cabeçalho de ${n} bytes`);
          if (buf.length < 8 + n) break;
          const m = buf.readUInt32LE(4 + n);
          if (m > maxJpeg) throw new Error(`quadro de ${m} bytes`);
          if (buf.length < 8 + n + m) break;
          const cabecalho = JSON.parse(buf.subarray(4, 4 + n).toString('utf8'));
          if (!cabecalho || typeof cabecalho !== 'object' || typeof cabecalho.t !== 'string') throw new Error('cabeçalho sem tipo');
          const jpeg = Buffer.from(buf.subarray(8 + n, 8 + n + m));
          buf = buf.subarray(8 + n + m);
          this.push({ cabecalho, jpeg });
        }
      } catch (e) {
        feito(e);
        return;
      }
      feito();
    },
  });
}

/** Monta um registro (para os testes e o harness). */
function codificar(cabecalho, jpeg = Buffer.alloc(0)) {
  const c = Buffer.from(JSON.stringify(cabecalho), 'utf8');
  const n = Buffer.alloc(4);
  n.writeUInt32LE(c.length);
  const m = Buffer.alloc(4);
  m.writeUInt32LE(jpeg.length);
  return Buffer.concat([n, c, m, jpeg]);
}

/**
 * Sobe o `--captura`. Devolve um EventEmitter com `enviar(msg)`, `matar()` e `pid`; eventos
 * 'registro' ({cabecalho, jpeg}) e 'saiu' (código; uma vez só, também se o processo nem subir).
 */
function abrirNativo({ caminho, spawn = childProcess.spawn } = {}) {
  const ev = new EventEmitter();
  let saiu = false;
  const terminou = (codigo) => {
    if (saiu) return;
    saiu = true;
    ev.emit('saiu', codigo);
  };
  const proc = spawn(caminho, ['--captura'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  ev.pid = proc.pid;
  proc.on('exit', (codigo) => terminou(codigo));
  proc.on('error', () => terminou(-1));
  proc.stdin.on('error', () => {});
  const dec = decodificador();
  dec.on('data', (r) => ev.emit('registro', r));
  dec.on('error', () => {
    // Protocolo quebrado: não dá para confiar em mais nada desse processo.
    try {
      proc.kill();
    } catch {
      /* já saiu */
    }
  });
  proc.stdout.on('error', () => {});
  proc.stdout.pipe(dec);
  ev.enviar = (msg) => {
    if (saiu || !proc.stdin || proc.stdin.destroyed) return false;
    try {
      return proc.stdin.write(`${JSON.stringify(msg)}\n`);
    } catch {
      return false;
    }
  };
  ev.matar = () => {
    try {
      proc.kill();
    } catch {
      /* já saiu */
    }
  };
  return ev;
}

module.exports = { decodificador, codificar, abrirNativo, MAX_CABECALHO, MAX_JPEG };
