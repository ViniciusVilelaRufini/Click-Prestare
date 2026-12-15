'use strict';

/**
 * agent/src/core/registros.js — registros do agente para o suporte remoto (15/12).
 *
 * O suporte pede `agente.registros` e o agente devolve as últimas linhas do
 * próprio log. Duas fontes: o `agent-service.log` (stdout/stderr gravados pelo
 * laço de serviço, rotacionado em `agent-service.1.log`) e um buffer em
 * memória dos `console.*` (para quando o agente roda sem o laço, via `node`).
 *
 * Nada sai cru: antes de ir para a nuvem toda linha passa por `sanear`
 * (token do agente atual e anterior, senha dos aparelhos, cabeçalhos
 * Authorization/Digest, base64 grande e CPF) e o total é limitado a 512 KB —
 * cortando as linhas mais antigas.
 *
 * O buffer é um singleton do processo: `instalarBuffer()` guarda a instância
 * e `bufferInstalado()` a devolve para quem atende o pedido (Task 7).
 */
const fs = require('fs');
const path = require('path');

const LOG_ATUAL = 'agent-service.log';
const LOG_ANTERIOR = 'agent-service.1.log';
const LIMITE_BYTES = 512 * 1024;
const MAX_LINHAS = 5000;
const PADRAO_LINHAS = 500;
const MAX_LINHA = 8192; // por linha na saída
const MAX_LINHA_BUFFER = 2048; // por linha capturada no buffer em memória
const SUFIXO_CORTE = ' …[linha cortada]';
const LEITURA_FIM = 1024 * 1024; // só o último ~1 MB de cada arquivo
const MIN_SEGREDO = 6; // segredo curto mascararia pedaços comuns de texto
const NIVEIS = { log: 'info', warn: 'aviso', error: 'erro' };

let instalado = null;

function cortarLinha(l, max = MAX_LINHA) {
  return l.length > max ? l.slice(0, max) + SUFIXO_CORTE : l;
}

function formatarArg(a) {
  if (typeof a === 'string') return a;
  if (a instanceof Error) return a.stack || a.message || String(a);
  try {
    const s = JSON.stringify(a);
    return s === undefined ? String(a) : s;
  } catch {
    return String(a);
  }
}

/**
 * Envolve log/warn/error do `consoleAlvo`: a saída original segue igual e
 * cada chamada também entra num anel de `max` linhas `[ISO] [nível] texto`.
 */
function instalarBuffer(consoleAlvo = console, max = MAX_LINHAS) {
  const anel = [];
  for (const [metodo, nivel] of Object.entries(NIVEIS)) {
    const original = consoleAlvo[metodo];
    consoleAlvo[metodo] = function (...args) {
      try {
        // Corta na captura: 5000 linhas com foto em base64 estourariam a memória do processo.
        anel.push(cortarLinha(`[${new Date().toISOString()}] [${nivel}] ${args.map(formatarArg).join(' ')}`, MAX_LINHA_BUFFER));
        if (anel.length > max) anel.splice(0, anel.length - max);
      } catch {
        /* registrar nunca pode derrubar o agente */
      }
      return typeof original === 'function' ? original.apply(this, args) : undefined;
    };
  }
  const buffer = { linhas: () => anel.slice() };
  instalado = buffer;
  return buffer;
}

/** Buffer da última `instalarBuffer()` (ou null se ainda não instalado). */
function bufferInstalado() {
  return instalado;
}

function linhasDe(arquivo) {
  let fd = null;
  try {
    fd = fs.openSync(arquivo, 'r');
    const tam = fs.fstatSync(fd).size;
    const ini = Math.max(0, tam - LEITURA_FIM);
    const buf = Buffer.alloc(tam - ini);
    let lido = 0;
    while (lido < buf.length) {
      const r = fs.readSync(fd, buf, lido, buf.length - lido, ini + lido);
      if (r <= 0) break;
      lido += r;
    }
    const t = buf.toString('utf8', 0, lido).split(/\r?\n/);
    if (ini > 0) t.shift(); // a primeira linha da janela pode estar pela metade
    if (t.length && t[t.length - 1] === '') t.pop();
    return t;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignora */
      }
    }
  }
}

/**
 * Últimas `n` linhas do log do serviço, completando com o `.1.log` quando o
 * atual é curto (acabou de rotacionar). `null` se nenhum dos dois existe.
 */
function lerFimDoLog(dir, n) {
  const atual = linhasDe(path.join(dir, LOG_ATUAL));
  const anterior = linhasDe(path.join(dir, LOG_ANTERIOR));
  if (atual === null && anterior === null) return null;
  const todas = (anterior || []).concat(atual || []);
  return n >= todas.length ? todas : todas.slice(todas.length - n);
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Mascara segredos, credenciais, base64 grande e CPF de cada linha. */
function sanear(linhas, segredos = []) {
  const validos = [...new Set((segredos || []).filter((s) => typeof s === 'string' && s.length >= MIN_SEGREDO))]
    .sort((a, b) => b.length - a.length);
  const reSegredos = validos.length ? new RegExp(validos.map(escapar).join('|'), 'g') : null;
  return linhas.map((l) => {
    let s = String(l);
    if (reSegredos) s = s.replace(reSegredos, '***');
    s = s
      // api_password em JSON, JSON escapado (\"), inspect ('x') e query string
      .replace(/(api_password\\?["']?\s*[:=]\s*\\?["']?)[^"'&\s\\,}]+/gi, '$1***')
      // authorization (cabeçalho ou chave JSON/inspect): vai até o fim da linha
      .replace(/(authorization\\?["']?\s*[:=]\s*).*$/gi, '$1***')
      // hash/segredo de 64 hex solto (token do agente), mesmo sem constar em `segredos`
      .replace(/\b[0-9a-fA-F]{64}\b/g, '***')
      .replace(/\bDigest\s+\w+=.*$/g, 'Digest ***')
      .replace(/(?:data:[^;,\s]+;base64,)?[A-Za-z0-9+/=]{201,}/g, '[base64 omitido]')
      .replace(/(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g, '***')
      .replace(/(?<!\d)\d{11}(?!\d)/g, '***');
    return s;
  });
}

const RE_NIVEL = /^\[[^\]]+\] \[(info|aviso|erro)\] /;
// Linhas do arquivo não têm prefixo de nível: heurística por palavra.
const RE_ERRO_ARQUIVO = /erro|falha|error|✖|exception|unhandled/i;
const RE_AVISO_ARQUIVO = /aviso|warn/i;

function passaNivel(linha, nivel) {
  if (nivel === 'tudo') return true;
  const m = RE_NIVEL.exec(linha);
  const lvl = m ? m[1] : RE_ERRO_ARQUIVO.test(linha) ? 'erro' : RE_AVISO_ARQUIVO.test(linha) ? 'aviso' : 'info';
  return nivel === 'erro' ? lvl === 'erro' : lvl === 'erro' || lvl === 'aviso';
}

/**
 * Monta a resposta do suporte: lê (arquivo, senão memória), filtra por nível e
 * texto, pega as últimas `n`, sanea e aplica o teto de 512 KB.
 */
function montarRegistros({ dir, buffer, n, nivel = 'tudo', texto, segredos = [] }) {
  const quantas = Math.min(Math.max(Math.floor(Number(n)) || PADRAO_LINHAS, 1), MAX_LINHAS);
  let fonte = 'arquivo';
  let bruto = dir ? lerFimDoLog(dir, MAX_LINHAS * 2) : null;
  if (bruto === null) {
    fonte = 'memoria';
    bruto = buffer ? buffer.linhas() : [];
  }
  const busca = typeof texto === 'string' && texto ? texto.toLowerCase() : '';
  let linhas = bruto.filter((l) => passaNivel(l, nivel));
  // O filtro de texto vem DEPOIS de sanear: não pode servir para confirmar um segredo.
  if (busca) {
    // Pré-filtro barato sobre o texto bruto (superset do filtro final): evita rodar os
    // regexes do saneamento em 10.000 linhas. O definitivo continua sobre o texto saneado.
    linhas = linhas.filter((l) => l.toLowerCase().includes(busca));
    linhas = sanear(linhas, segredos).map((l) => cortarLinha(l)).filter((l) => l.toLowerCase().includes(busca));
    linhas = linhas.slice(-quantas);
  } else {
    linhas = sanear(linhas.slice(-quantas), segredos).map((l) => cortarLinha(l));
  }

  // Teto de 512 KB: descarta as mais antigas (pode chegar a zero linhas).
  let cortado = false;
  let bytes = linhas.reduce((t, l) => t + Buffer.byteLength(l, 'utf8') + 1, 0) - 1;
  let inicio = 0;
  while (bytes > LIMITE_BYTES && inicio < linhas.length) {
    bytes -= Buffer.byteLength(linhas[inicio], 'utf8') + 1;
    inicio += 1;
    cortado = true;
  }
  return { linhas: linhas.slice(inicio), fonte, cortado };
}

module.exports = { instalarBuffer, bufferInstalado, lerFimDoLog, sanear, montarRegistros };
