// Visitante que fala inglês ou espanhol: detector puro sobre as falas transcritas do VISITANTE.
// A regra "fora do português a IA só avisa o morador (motivo 'visitante estrangeiro'), sem rosto nem
// cadastro" estava só no prompt e o modelo nem sempre obedecia (sintético 41/42); o agente usa este
// detector para impor a regra no código.

function simples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Marcadores fortes: palavras/expressões que não existem em português (cada um conta UMA vez no total).
const FORTES = [
  /my name is/, /i am/, /i m/, /here to/, /visit/, /friend/, /please/,
  /hello/, /hi/, /good (evening|morning|afternoon)/, /apartment/, /thank you/, /yes/,
  /me llamo/, /llamo/, /soy/, /vengo/, /buenas/, /buenos/, /noches/, /tardes/, /dias/,
  /hola/, /gracias/, /departamento/, /visitar a/, /si/, /del/, /bloque/,
  /senor(a)?/, /usted/, /quiero/, /estoy/,
];
// Português claro: cada um conta UMA vez no total e disputa com os estrangeiros.
const PORTUGUES = [
  /sou/, /vim/, /meu/, /minha/, /nome e/, /bloco/, /apartamento/, /bom dia/, /boa (tarde|noite)/,
  /obrigad[oa]/, /sim/, /nao/, /tenho/, /entrega/, /moro/, /cento/, /ola/, /do/, /da/, /com o/,
];

// Palavras inteiras: os padrões acima são envolvidos em limites de palavra.
const LIMITE = String.fromCharCode(92) + 'b';
const inteira = (r) => new RegExp(`${LIMITE}(?:${r.source})${LIMITE}`);
const contar = (ts, lista) => lista.map(inteira).filter((r) => ts.some((t) => r.test(t))).length;

/**
 * Falas do visitante (e, opcional, da IA) → true se parecem inglês/espanhol: pelo menos 2 marcadores
 * estrangeiros distintos E mais marcadores estrangeiros que portugueses claros. A transcrição é pt-BR,
 * então o espanhol chega misturado ("olá buenas noches ... minha amiga del bloque a cento seis").
 * A fala da IA em inglês/espanhol é sinal extra (só soma quando o visitante já tem 1 marcador).
 */
export function pareceLinguaEstrangeira(falas, falasIa = []) {
  if (!Array.isArray(falas)) return false;
  const ts = falas.filter((f) => typeof f === 'string').map(simples).filter(Boolean);
  if (!ts.length) return false;
  const fortes = contar(ts, FORTES);
  if (fortes === 0) return false;
  let estrangeiro = fortes; // FRACOS (amigo, visitar...) existem em pt: não somam
  if (Array.isArray(falasIa) && fortes >= 1) {
    estrangeiro += Math.min(2, contar(falasIa.filter((f) => typeof f === 'string').map(simples), FORTES));
  }
  return estrangeiro >= 2 && estrangeiro > contar(ts, PORTUGUES);
}

/** O nome dito ("my name is X Y", "me llamo X Y", "soy X Y"), minúsculo e sem acento; null sem nome. */
export function nomeEstrangeiro(falas) {
  if (!Array.isArray(falas)) return null;
  for (const f of falas) {
    const m = /\b(?:my name is|me llamo|i am|soy)\s+([a-z]+(?: [a-z]+)?)/.exec(simples(f));
    if (m && !/^(here|a|the|from|an?)\b/.test(m[1])) return m[1].replace(/ (gracias|yes|please|and|from|here)$/, '');
  }
  return null;
}
