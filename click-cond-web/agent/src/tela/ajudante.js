'use strict';

/**
 * agent/src/tela/ajudante.js — `click-agent-tela.exe --tela`, o ajudante da tela inteira (forma B) que roda
 * escondido na sessão do usuário (lançado pelo `prestare-tela.exe --lancador`).
 *
 * Ocioso, só mantém a conexão local com o agente (127.0.0.1, porta do `porta.txt`, relida a cada religação:
 * o agente reiniciado pode subir em outra porta), religando a cada 5 s.
 * Não fala com a API nem captura nada até o agente mandar `iniciar` — e o agente só manda depois de
 * conferir pelo sistema que este processo é o exe da pasta `tela\`.
 * A URL da API vem do `api.txt` da mesma pasta (só SYSTEM e Administradores escrevem nela), nunca do canal:
 * um processo que ocupe a porta antes do agente não desvia a tela para outro host — `iniciar` com URL
 * diferente da do `api.txt` (ou sem `api.txt`) é recusado.
 *   → agente: {t:'ola', pid, versao} | {t:'estado', livre, bloqueada, sid} | {t:'log', nivel, msg}
 *   ← agente: {t:'aceito', sessao, usuario} | {t:'iniciar', sid, token, url, operadora, controle}
 *             | {t:'sair', remover?}
 * Uma sessão por vez (tela/sessao-pc.js). A sessão não depende do canal local: se o agente reiniciar
 * (atualização), ela segue. `sair` só sai livre; com sessão, sai ao fim dela. Saída com o código 3 =
 * a Prestare desligou a tela inteira (o lançador para de religar).
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const { criarSessaoPc } = require('./sessao-pc');
const { abrirNativo } = require('./nativo');

const PORTA_PADRAO = 8789;
const RELIGAR_MS = 5000;
const MAX_LINHA = 64 * 1024;
const CODIGO_REMOVIDO = 3;

function criarAjudante({
  porta = PORTA_PADRAO,
  apiUrl = () => null,
  conectar = (p) => net.connect(p, '127.0.0.1'),
  criarSessao = criarSessaoPc,
  abrirNativo: abrir,
  io,
  versao = '',
  pid = process.pid,
  sair = (codigo) => process.exit(codigo),
  relogio = { setTimeout, clearTimeout },
  saidaDeErro = (m) => {
    try {
      process.stderr.write(`${m}\n`);
    } catch {
      /* sem stderr */
    }
  },
}) {
  let sock = null;
  let aceito = false;
  let buf = '';
  let sessao = null;
  let sidAtual = null;
  let bloqueada = false;
  let saidaPendente = null;
  let parado = false;
  let timerReligar = null;

  function mandar(msg) {
    if (!sock || sock.destroyed || !aceito) return false;
    try {
      sock.write(`${JSON.stringify(msg)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  function logar(nivel, msg) {
    const texto = String(msg).slice(0, 500);
    if (!mandar({ t: 'log', nivel, msg: texto })) saidaDeErro(`[tela] ${texto}`);
  }

  const logSessao = {
    log: (m) => logar('info', m),
    warn: (m) => logar('aviso', m),
    error: (m) => logar('erro', m),
  };

  function estadoAtual() {
    return sessao ? { t: 'estado', livre: false, bloqueada, sid: sidAtual } : { t: 'estado', livre: true, bloqueada: false };
  }

  function religar() {
    if (parado || timerReligar) return;
    timerReligar = relogio.setTimeout(() => {
      timerReligar = null;
      abrirCanal();
    }, RELIGAR_MS);
    // Sem unref: com o agente fora do ar este timer é o que mantém o ajudante vivo (o lançador
    // religaria em 5 s de qualquer jeito, mas sairia e voltaria sem parar).
  }

  function abrirCanal() {
    if (parado) return;
    aceito = false;
    buf = '';
    let s;
    try {
      s = conectar(typeof porta === 'function' ? porta() : porta);
    } catch {
      religar();
      return;
    }
    sock = s;
    if (typeof s.setEncoding === 'function') s.setEncoding('utf8');
    s.on('connect', () => {
      try {
        s.write(`${JSON.stringify({ t: 'ola', pid, versao })}\n`);
      } catch {
        /* o close religa */
      }
    });
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const linha = buf.slice(0, i);
        buf = buf.slice(i + 1);
        tratar(linha);
      }
      if (buf.length > MAX_LINHA) s.destroy();
    });
    s.on('error', () => {});
    s.on('close', () => {
      if (sock === s) {
        sock = null;
        aceito = false;
      }
      religar();
    });
  }

  function tratar(linha) {
    let m;
    try {
      m = JSON.parse(linha);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'aceito') {
      aceito = true;
      mandar(estadoAtual());
      return;
    }
    if (!aceito) return;
    if (m.t === 'iniciar') {
      iniciarSessao(m);
      return;
    }
    if (m.t === 'sair') {
      const codigo = m.remover === true ? CODIGO_REMOVIDO : 0;
      if (!sessao) terminar(codigo);
      else saidaPendente = codigo; // sai ao fim da sessão
    }
  }

  function inicioValido(m) {
    return (
      Number.isInteger(m.sid) &&
      m.sid > 0 &&
      typeof m.token === 'string' &&
      m.token.length >= 20 &&
      typeof m.url === 'string' &&
      /^https?:\/\/\S+$/i.test(m.url) &&
      typeof m.controle === 'boolean'
    );
  }

  function iniciarSessao(m) {
    if (!inicioValido(m)) {
      logar('aviso', 'pedido de início inválido ignorado');
      return;
    }
    let api = null;
    try {
      api = normalizarUrl(apiUrl());
    } catch {
      api = null;
    }
    if (!api) {
      logar('aviso', `sessão ${m.sid} recusada: sem a URL da API (api.txt) na pasta do ajudante`);
      return;
    }
    if (normalizarUrl(m.url) !== api) {
      logar('aviso', `sessão ${m.sid} recusada: URL diferente da gravada pelo agente (api.txt)`);
      return;
    }
    if (sessao) {
      logar('aviso', `sessão ${m.sid} recusada: já há a sessão ${sidAtual} aberta`);
      return;
    }
    sidAtual = m.sid;
    bloqueada = false;
    sessao = criarSessao({
      sid: m.sid,
      token: m.token,
      url: api,
      operadora: typeof m.operadora === 'string' ? m.operadora : '',
      controle: m.controle,
      abrirNativo: abrir,
      io,
      log: logSessao,
      aoEstado: (e) => {
        bloqueada = Boolean(e && e.bloqueada);
        mandar(estadoAtual());
      },
    });
    mandar(estadoAtual());
    let fim;
    try {
      fim = Promise.resolve(sessao.iniciar());
    } catch (e) {
      fim = Promise.resolve(`falhou: ${(e && e.message) || e}`);
    }
    fim
      .catch(() => {})
      .then(() => {
        sessao = null;
        sidAtual = null;
        bloqueada = false;
        mandar(estadoAtual());
        if (saidaPendente !== null) terminar(saidaPendente);
      });
  }

  function terminar(codigo) {
    parado = true;
    if (timerReligar) relogio.clearTimeout(timerReligar);
    try {
      if (sock) sock.end();
    } catch {
      /* já fechado */
    }
    sair(codigo);
  }

  return {
    iniciar: abrirCanal,
    parar: () => {
      parado = true;
      if (timerReligar) relogio.clearTimeout(timerReligar);
      if (sock) sock.destroy();
    },
    ocupado: () => Boolean(sessao),
  };
}

/** URL http(s) sem barra final; null se não for. */
function normalizarUrl(u) {
  if (typeof u !== 'string') return null;
  const t = u.trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(t) ? t : null;
}

/** Pasta dos programas: a do exe no SEA (`tela\`); rodando via node, a do agente (dist/ para o nativo). */
function pastas() {
  let sea = false;
  try {
    // eslint-disable-next-line global-require
    sea = require('node:sea').isSea();
  } catch {
    sea = false;
  }
  if (sea) {
    const dir = path.dirname(process.execPath);
    return { dir, nativo: path.join(dir, 'prestare-tela.exe') };
  }
  // eslint-disable-next-line global-require
  const { configDir } = require('../core/estado');
  const dir = configDir();
  return { dir, nativo: path.join(dir, 'dist', 'prestare-tela.exe') };
}

function lerPorta(dir) {
  try {
    const n = Number(fs.readFileSync(path.join(dir, 'porta.txt'), 'utf8').trim());
    if (Number.isInteger(n) && n > 0 && n < 65536) return n;
  } catch {
    /* sem porta.txt: a padrão */
  }
  return PORTA_PADRAO;
}

/** URL da API gravada pelo agente SYSTEM no `api.txt` (null = sem arquivo ou conteúdo inválido). */
function lerApi(dir) {
  try {
    return normalizarUrl(fs.readFileSync(path.join(dir, 'api.txt'), 'utf8'));
  } catch {
    return null;
  }
}

/** Entrada do modo `--tela` (src/entrada.js). */
function principal() {
  // eslint-disable-next-line global-require
  const { AGENT_VERSION } = require('../versao');
  const { dir, nativo } = pastas();
  process.on('unhandledRejection', (e) => {
    try {
      process.stderr.write(`[tela] rejeição solta: ${(e && e.message) || e}\n`);
    } catch {
      /* sem stderr */
    }
  });
  const ajudante = criarAjudante({
    porta: () => lerPorta(dir),
    apiUrl: () => lerApi(dir),
    abrirNativo: () => abrirNativo({ caminho: nativo }),
    // socket.io-client só carrega quando há sessão (o ajudante ocioso fica leve).
    // eslint-disable-next-line global-require
    io: (url, opcoes) => require('socket.io-client').io(url, opcoes),
    versao: AGENT_VERSION,
  });
  ajudante.iniciar();
  return ajudante;
}

module.exports = { criarAjudante, principal, lerPorta, lerApi, CODIGO_REMOVIDO };
