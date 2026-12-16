'use strict';

/**
 * agent/src/core/tela-processo.js — quem está do outro lado de uma conexão local (forma B, D2).
 *
 * O agente (SYSTEM) só entrega o token da tela a um processo conferido pelo SISTEMA, nunca pelo que ele diz:
 *   1. `netstat -ano -p TCP` dá o PID dono da porta de origem da conexão (o ajudante conecta de uma porta
 *      efêmera em 127.0.0.1 na porta do agente);
 *   2. `powershell -NoProfile` com `Get-CimInstance Win32_Process` + `GetOwner` dá o caminho do exe, a
 *      sessão do Windows e o usuário.
 * Prazo de 5 s no total. Nunca lança: qualquer dúvida (falha, lixo, ambiguidade, demora) vira null, e quem
 * chama recusa a conexão.
 */

const { execFile } = require('child_process');

const PRAZO_MS = 5000;

/** Porta de um endereço do netstat ("127.0.0.1:53211" ou "[::1]:53211"). */
function separar(endereco) {
  const i = endereco.lastIndexOf(':');
  if (i < 0) return null;
  const ip = endereco.slice(0, i).replace(/^\[|\]$/g, '');
  const porta = Number(endereco.slice(i + 1));
  if (!Number.isInteger(porta)) return null;
  return { ip, porta };
}

function loopback(ip) {
  return ip === '::1' || /^127\./.test(ip);
}

/**
 * PID dono da porta local `portaLocal` em loopback (e, se dada, falando com `portaServidor`). Duas linhas
 * com PIDs diferentes → null. Não depende do nome do estado (vem traduzido: ESTABELECIDA/ESTABLISHED).
 */
function pidDaPorta(texto, portaLocal, portaServidor) {
  if (typeof texto !== 'string' || !Number.isInteger(portaLocal)) return null;
  const pids = new Set();
  for (const linha of texto.split(/\r?\n/)) {
    const p = linha.trim().split(/\s+/);
    if (p.length < 4 || !/^TCP/i.test(p[0])) continue;
    const local = separar(p[1]);
    const remoto = separar(p[2]);
    const pid = Number(p[p.length - 1]);
    if (!local || !remoto || !Number.isInteger(pid) || pid <= 0) continue;
    if (local.porta !== portaLocal || !loopback(local.ip)) continue;
    if (portaServidor != null && remoto.porta !== portaServidor) continue;
    pids.add(pid);
  }
  return pids.size === 1 ? [...pids][0] : null;
}

/** JSON do PowerShell → {caminho, sessao, usuario}; null se faltar caminho ou sessão. */
function lerRespostaCim(texto) {
  if (typeof texto !== 'string') return null;
  const limpo = texto.replace(/^﻿/, '').trim();
  if (!limpo) return null;
  let o;
  try {
    o = JSON.parse(limpo);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object') return null;
  if (typeof o.caminho !== 'string' || !o.caminho) return null;
  if (!Number.isInteger(o.sessao) || o.sessao < 0) return null;
  return { caminho: o.caminho, sessao: o.sessao, usuario: typeof o.usuario === 'string' ? o.usuario : '' };
}

function scriptCim(pid) {
  // pid é inteiro conferido: nada de texto de fora entra no comando.
  return (
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' +
    `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}';` +
    'if($p){$o=Invoke-CimMethod -InputObject $p -MethodName GetOwner;' +
    '[pscustomobject]@{caminho=$p.ExecutablePath;sessao=[int]$p.SessionId;usuario=$o.User}|ConvertTo-Json -Compress}'
  );
}

/** execFile com prazo, sem janela. Resolve {codigo, stdout, stderr}; nunca rejeita. */
function executarPadrao(cmd, args, { timeout = PRAZO_MS } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ codigo: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

async function identificarSemPrazo(portaRemota, portaServidor, executar, prazoMs) {
  const ns = await executar('netstat', ['-ano', '-p', 'TCP'], { timeout: prazoMs });
  if (!ns || ns.codigo !== 0) return null;
  const pid = pidDaPorta(ns.stdout, portaRemota, portaServidor);
  if (!pid) return null;
  const ps = await executar('powershell', ['-NoProfile', '-NonInteractive', '-Command', scriptCim(pid)], { timeout: prazoMs });
  if (!ps || ps.codigo !== 0) return null;
  const info = lerRespostaCim(ps.stdout);
  return info ? { pid, ...info } : null;
}

/**
 * Quem conectou de `portaRemota` (porta de origem do cliente) na `portaServidor` do agente:
 * {pid, caminho, sessao, usuario} ou null. Prazo total `prazoMs` (5 s).
 */
async function identificarProcesso(portaRemota, portaServidor, { executar = executarPadrao, prazoMs = PRAZO_MS } = {}) {
  let timer;
  const prazo = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), prazoMs);
    timer.unref?.();
  });
  try {
    return await Promise.race([identificarSemPrazo(portaRemota, portaServidor, executar, prazoMs).catch(() => null), prazo]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { pidDaPorta, lerRespostaCim, identificarProcesso, executarPadrao, PRAZO_MS };
