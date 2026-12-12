'use strict';

/**
 * agent/src/core/rotacao-token.js — rotação automática do AGENT_TOKEN (11/12).
 *
 * A API troca o token do condomínio a cada 30 dias e entrega o novo no poll
 * (`novo_token`) a quem declara a capacidade `rotacao_token`. O agente grava
 * o novo no `.env` da pasta do exe DE FORMA ATÔMICA (escreve `.env.tmp` e
 * renomeia por cima) e só então passa a usá-lo. Se não conseguir gravar,
 * continua com o antigo (que a API aceita por 24 h e reenvia o novo a cada
 * poll) — trocar só em memória perderia o token no próximo reinício.
 */
const fs = require('fs');
const path = require('path');

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/** `novo_token` do corpo do poll, se for um token plausível e diferente do atual. */
function novoTokenDoPoll(body, tokenAtual) {
  const t = body && typeof body.novo_token === 'string' ? body.novo_token.trim() : '';
  if (!t || !FORMATO_TOKEN.test(t) || t === tokenAtual) return null;
  return t;
}

/** Conteúdo do .env com AGENT_TOKEN trocado (ou acrescentado), preservando o resto. */
function envComToken(conteudo, novo) {
  const eol = /\r\n/.test(conteudo) ? '\r\n' : '\n';
  const linhas = conteudo === '' ? [] : conteudo.split(/\r?\n/);
  let trocou = false;
  const saida = linhas.map((l) => {
    if (/^\s*AGENT_TOKEN\s*=/.test(l)) {
      trocou = true;
      return `AGENT_TOKEN=${novo}`;
    }
    return l;
  });
  if (!trocou) {
    if (saida.length && saida[saida.length - 1] === '') saida.splice(saida.length - 1, 0, `AGENT_TOKEN=${novo}`);
    else saida.push(`AGENT_TOKEN=${novo}`, '');
  }
  return saida.join(eol);
}

/** Grava o novo token no `.env` de `dir` (tmp + rename). Devolve true se gravou. */
function gravarTokenNoEnv(dir, novo, { fsImpl = fs } = {}) {
  const envPath = path.join(dir, '.env');
  const tmp = `${envPath}.tmp`;
  try {
    let atual = '';
    try {
      atual = fsImpl.readFileSync(envPath, 'utf8');
    } catch (e) {
      if (!e || e.code !== 'ENOENT') throw e;
    }
    fsImpl.writeFileSync(tmp, envComToken(atual, novo), 'utf8');
    fsImpl.renameSync(tmp, envPath);
    return true;
  } catch (e) {
    console.error(`[agente] não deu para gravar o token novo em ${envPath} (${(e && e.message) || e}) — segue com o atual`);
    try {
      fsImpl.unlinkSync(tmp);
    } catch {
      /* nada a limpar */
    }
    return false;
  }
}

module.exports = { novoTokenDoPoll, envComToken, gravarTokenNoEnv, FORMATO_TOKEN };
