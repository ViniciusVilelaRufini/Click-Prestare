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
// Auditoria 01/12 M11: saíram "dias" e "del" (sobrenomes comuns no Brasil: Dias, Del Rey, Del Nero),
// "si" (existe em pt: "para si", "em si") e "visitar a" (pt puro: "vim visitar a minha tia").
const FORTES = [
  /my name is/, /i am/, /i m/, /here to/, /visit/, /friend/, /please/,
  /hello/, /hi/, /good (evening|morning|afternoon)/, /apartment/, /thank you/, /yes/,
  /me llamo/, /llamo/, /soy/, /vengo/, /buenas/, /buenos/, /noches/, /tardes/,
  /hola/, /gracias/, /departamento/, /bloque/,
  /senor(a)?/, /usted/, /quiero/, /estoy/,
];
// Português claro: cada um conta UMA vez no total e disputa com os estrangeiros. M11: entram as
// confirmações curtas que respondem ao "Fulano, certo?" da IA ("isso", "certo", "correto", "exato").
const PORTUGUES = [
  /sou/, /vim/, /meu/, /minha/, /nome e/, /bloco/, /apartamento/, /bom dia/, /boa (tarde|noite)/,
  /obrigad[oa]/, /sim/, /nao/, /tenho/, /entrega/, /moro/, /cento/, /ola/, /do/, /da/, /com o/,
  /isso/, /certo/, /correto/, /exato/,
];

// Palavras inteiras: os padrões acima são envolvidos em limites de palavra.
const LIMITE = String.fromCharCode(92) + 'b';
const inteira = (r) => new RegExp(`${LIMITE}(?:${r.source})${LIMITE}`);
const contar = (ts, lista) => lista.map(inteira).filter((r) => ts.some((t) => r.test(t))).length;

// Apresentação em pt: as palavras seguintes são o nome (até 3), não contam como marcador.
const APRESENTACAO = new RegExp(`${LIMITE}(?:meu nome e|me chamo|aqui e(?: o| a)?|sou (?:o|a)) ((?:[a-z]+ ?){1,3})`, 'g');

/**
 * Palavras de nome próprio (simplificadas) que não podem contar como marcador (M11): as que a IA
 * escreve com maiúscula no meio da frase ("Pedro Dias, certo?", "Rafael Del Nero") e que o visitante
 * também disse, e as que vêm depois de uma apresentação em pt ("meu nome é Vinicius Dias").
 */
function palavrasDeNome(falas, falasIa) {
  const ditas = new Set(falas.flatMap((t) => t.split(' ')));
  const nome = new Set();
  for (const f of falasIa) {
    for (const frase of String(f).split(/[.!?;:]+/)) {
      const palavras = frase.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      for (const p of palavras.slice(1)) {
        const w = simples(p);
        // 2+ letras: o "I" da IA em inglês ("Thank you, I will call") não é nome e apagaria o "i am"
        if (w.length >= 2 && /^\p{Lu}/u.test(p) && ditas.has(w)) nome.add(w);
      }
    }
  }
  for (const t of falas) for (const m of t.matchAll(APRESENTACAO)) for (const w of m[1].trim().split(' ')) nome.add(w);
  return nome;
}

const semNome = (ts, nome) => ts.map((t) => t.split(' ').filter((w) => !nome.has(w)).join(' ')).filter(Boolean);

/**
 * Falas do visitante (e, opcional, da IA) → true se parecem inglês/espanhol: pelo menos 2 marcadores
 * estrangeiros distintos DO VISITANTE E mais marcadores estrangeiros que portugueses claros. A
 * transcrição é pt-BR, então o espanhol chega misturado ("olá buenas noches ... minha amiga del
 * bloque a cento seis"). A fala da IA em inglês/espanhol só reforça a disputa com o português
 * (até +2); sozinha não leva 1 marcador do visitante a marcar (M11). Palavras do nome do visitante
 * (e a repetição dele pela IA) não contam.
 */
export function pareceLinguaEstrangeira(falas, falasIa = []) {
  if (!Array.isArray(falas)) return false;
  const ia = Array.isArray(falasIa) ? falasIa.filter((f) => typeof f === 'string') : [];
  const brutas = falas.filter((f) => typeof f === 'string').map(simples).filter(Boolean);
  if (!brutas.length) return false;
  const nome = palavrasDeNome(brutas, ia);
  const ts = semNome(brutas, nome);
  const fortes = contar(ts, FORTES);
  if (fortes < 2) return false;
  // FRACOS (amigo, visitar...) existem em pt: não somam
  const estrangeiro = fortes + Math.min(2, contar(semNome(ia.map(simples), nome), FORTES));
  return estrangeiro > contar(brutas, PORTUGUES);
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
