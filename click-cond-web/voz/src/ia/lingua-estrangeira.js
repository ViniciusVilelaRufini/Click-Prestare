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

// Marcadores fortes: palavras/expressões que não existem em português.
const FORTES = [
  /\bmy name is\b/, /\bi am\b/, /\bi m\b/, /\bhere to\b/, /\bvisit\b/, /\bfriend\b/, /\bplease\b/,
  /\bhello\b/, /\bhi\b/, /\bgood (evening|morning|afternoon)\b/, /\bapartment\b/, /\bthank you\b/, /\byes\b/,
  /\bme llamo\b/, /\bsoy\b/, /\bvengo\b/, /\bbuenas\b/, /\bbuenos\b/, /\bhola\b/, /\bgracias\b/,
  /\bdepartamento\b/, /\bvisitar a\b/, /\bsi\b/,
];
// Ambíguos (existem em português): só contam junto de um marcador forte na mesma fala.
const FRACOS = [/\bblock\b/, /\bno\b/, /\bamigo\b/, /\bamiga\b/, /\bpor favor\b/, /\bvisitar\b/];
// Português claro (sem ambiguidade): cancela a marca.
const PORTUGUES = /\b(sou|vim|meu|minha|nome e|bloco|apartamento|bom dia|boa tarde|boa noite|obrigad[oa]|sim|nao|tenho|entrega|moro|quero|falar|com o|do|da)\b/;

function marcadores(fala) {
  const forte = FORTES.filter((r) => r.test(fala)).length;
  if (forte === 0) return 0;
  return forte + FRACOS.filter((r) => r.test(fala)).length;
}

/**
 * Falas do visitante → true se parecem inglês/espanhol: ≥2 falas com marcador (ou 1 fala com ≥2
 * marcadores) e nenhum português claro em nenhuma fala.
 */
export function pareceLinguaEstrangeira(falas) {
  if (!Array.isArray(falas)) return false;
  const ts = falas.filter((f) => typeof f === 'string').map(simples).filter(Boolean);
  if (!ts.length) return false;
  const comMarca = ts.map(marcadores);
  if (!comMarca.some((n) => n > 0)) return false;
  // Português claro só vale nas falas sem marca estrangeira, ou seja, uma fala toda em português.
  if (ts.some((t, i) => PORTUGUES.test(t) && !/\b(my|i am|here to|hello|hola|me llamo|soy|vengo|buenas|buenos|gracias|thank you|apartment)\b/.test(t) && comMarca[i] === 0)) return false;
  if (ts.some((t, i) => PORTUGUES.test(t) && comMarca[i] > 0 && /\b(sou|vim|meu|minha|bloco|obrigad[oa]|nao|tenho|entrega|moro|quero)\b/.test(t))) return false;
  return comMarca.filter((n) => n > 0).length >= 2 || comMarca.some((n) => n >= 2);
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
