// Visitante que fala inglês ou espanhol: detector local sobre as falas transcritas do VISITANTE.
// A regra "fora do português a IA só avisa o morador (motivo 'visitante estrangeiro'), sem rosto nem
// cadastro" estava só no prompt e o modelo nem sempre obedecia (sintético 41/42); o agente usa este
// detector para impor a regra no código.
//
// Pedido do dono (01/12): o mais inteligente possível, sem NUNCA confundir brasileiro com sobrenome
// estrangeiro ("Pedro Dias", "Rafael Del Nero", "Hiro Yamamoto", "Ana Schmidt"). Camadas:
//   1. Nome não é evidência: o dicionário de prenomes e sobrenomes comuns no Brasil
//      (dados/nomes-brasil.json, gerado de IBGE + TSE por deploy/gerar-nomes-brasil.mjs), os nomes
//      conhecidos do condomínio da chamada (tokens da API, `conhecidos`), o nome que a IA repetiu
//      com maiúscula e o que vem depois de "meu nome é"/"sou o" saem do texto antes de tudo.
//   2. Empréstimos soltos ("ok", "delivery", "please", "bye", "iFood"...) e números também saem.
//   3. O que sobra passa por um identificador estatístico local (eld, n-gramas, sem rede nem AWS),
//      restrito a pt/en/es, com confiança (isReliable + piso + margem sobre a 2ª língua), e pelos
//      marcadores lexicais (estrangeiros fortes x português claro).
//   4. Cada fala vota: estrangeira (forte ou fraca), portuguesa ou neutra; o português vence o empate.
//      Só é "estrangeiro" com 2 falas estrangeiras seguidas (neutras no meio não quebram; uma fala
//      portuguesa zera), ao menos uma forte, e mais falas estrangeiras que portuguesas no total.
//   5. Uma fala estrangeira forte (ou duas fracas) sem a confirmação → "duvida": o agente manda a IA
//      perguntar se a pessoa fala português, sem trocar o atendimento.
import { createRequire } from 'node:module';
import { eld } from 'eld/medium';

// eld "medium": a mesma precisão do "large" nas frases curtas pt/en/es da bancada (01/12), com ~66 MB
// de heap em vez de ~150 MB. Instância própria: o subconjunto de línguas não vaza para outro uso.
const detector = eld.newInstance();
detector.dynamicLangSubset(['pt', 'en', 'es']);

const dicionario = createRequire(import.meta.url)('./dados/nomes-brasil.json');

function simples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Palavras de função do inglês/espanhol que também aparecem como sobrenome ou prenome no Brasil
 * ("La", "Los", "Will", "May", "Pero"...): nunca saem como nome (perderiam a evidência de quem fala
 * a língua). "Dias", "Del" e "De" NÃO estão aqui: são sobrenome/partícula brasileira e saem.
 */
const PROTEGIDAS = new Set([
  'do', 'will', 'may', 'ten', 'el', 'lo', 'la', 'los', 'las', 'le', 'les', 'pero', 'para', 'tiene', 'hermano',
  'hermana', 'tres', 'portugues', 'english', 'ingles', 'espanol', 'my', 'me', 'mi', 'is', 'am', 'the', 'you',
  'soy', 'yo', 'una', 'un', 'por', 'favor', 'amigo', 'amiga', 'friend', 'name', 'hello', 'hola',
]);

/** Dicionário (minúsculo, sem acento) sem as protegidas. */
export const NOMES_BRASIL = new Set(
  [...dicionario.prenomes, ...dicionario.sobrenomes].map(simples).filter((w) => w && !PROTEGIDAS.has(w)),
);

/** Empréstimos que o brasileiro usa soltos: não contam para língua nenhuma. */
const EMPRESTIMOS = new Set([
  'ok', 'okay', 'oki', 'okey', 'delivery', 'please', 'plis', 'pliz', 'bye', 'tchau', 'thanks', 'thank', 'sorry',
  'hello', 'hi', 'hey', 'yes', 'yeah', 'ifood', 'rappi', 'uber', 'ubereats', 'eats', 'loggi', 'shopee', 'amazon',
  'app', 'motoboy', 'bike', 'online', 'show', 'top', 'food', 'express', 'drive', 'fast', 'shopping',
]);

const LIMITE = String.fromCharCode(92) + 'b';
const inteira = (r) => new RegExp(`${LIMITE}(?:${r.source})${LIMITE}`);

// Marcadores estrangeiros fortes: contam no texto SEM nomes nem empréstimos (cada um uma vez por fala).
// Auditoria 01/12 M11: sem "dias", "del" (sobrenomes), "si" (pt "em si") e "visitar a" (pt puro).
// 01/12 (dono): sem os empréstimos soltos ("please", "hello", "hi", "yes", "thank you").
const FORTES_EN = [
  /my name is/, /i am/, /i m/, /here to/, /visit(ing)?/, /friends?/, /good (evening|morning|afternoon)/,
  /apartment/, /speak/, /english/, /understand/, /where is/, /which/, /waiting/,
].map(inteira);
const FORTES_ES = [
  /me llamo/, /llamo/, /soy/, /vengo/, /buenas/, /buenos/, /noches/, /tardes/, /hola/, /gracias/,
  /departamento/, /bloque/, /senor(a)?/, /usted/, /quiero/, /estoy/, /hablo/, /entiendo/, /espanol/,
  /mi (amig[oa]|herman[oa]|madre|padre|novi[oa]|casa|esposa|esposo)/,
].map(inteira);
// Saudação com palavra que é sobrenome ("buenos días" x "Pedro Dias"): conta na fala INTEIRA.
const FRASES_ES = [/buenos dias/].map(inteira);
// Português claro (na fala inteira, com os nomes): cada um conta uma vez. M11: confirmações curtas.
// 01/12: sem "olá" (o "hola" do espanhol chega transcrito "olá"), "cento" (o "ciento" chega "cento")
// e "do"/"da" soltos (o "do" do inglês); entram expressões que só o português tem.
const PORTUGUES = [
  /sou/, /vim/, /meu/, /minha/, /nome e/, /bloco/, /apartamento/, /bom dia/, /boa (tarde|noite)/,
  /obrigad[oa]/, /sim/, /nao/, /tenho/, /entrega/, /moro/, /com o/, /isso/, /certo/, /correto/, /exato/,
  /voce/, /eu/, /estou/, /quero/, /falar/, /morador(a)?/, /portao/, /encomenda/, /pacote/, /oi/, /tudo/,
  /beleza/, /valeu/, /pra/, /ta/, /ne/, /aqui e/, /do (bloco|apartamento|ifood|mercado|morador|predio)/,
  /da (unidade|casa|moradora)/,
].map(inteira);
const contar = (t, lista) => lista.filter((r) => r.test(t)).length;

// Identificador estatístico: só com texto suficiente e com folga sobre a 2ª língua.
const MIN_PALAVRAS = 2;
const MIN_LETRAS = 6;
const PISO = 0.6;
const MARGEM = 0.05;

// Apresentação em pt: as palavras seguintes são o nome (até 3), não contam como marcador.
const APRESENTACAO = new RegExp(`${LIMITE}(?:meu nome e|me chamo|aqui e(?: o| a)?|sou (?:o|a)) ((?:[a-z]+ ?){1,3})`, 'g');

/**
 * Palavras de nome próprio da conversa (M11): as que a IA escreve com maiúscula no meio da frase
 * ("Pedro Dias, certo?") e que o visitante também disse, e as que vêm depois de uma apresentação em
 * pt ("meu nome é Vinicius Dias").
 */
function palavrasDeNome(falas, falasIa) {
  const ditas = new Set(falas.flatMap((t) => t.split(' ')));
  const nome = new Set();
  for (const f of falasIa) {
    for (const frase of String(f).split(/[.!?;:]+/)) {
      const palavras = frase.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      for (const p of palavras.slice(1)) {
        const w = simples(p);
        // 2+ letras: o "I" da IA em inglês ("Thank you, I will call") não é nome
        if (w.length >= 2 && /^\p{Lu}/u.test(p) && ditas.has(w)) nome.add(w);
      }
    }
  }
  for (const t of falas) for (const m of t.matchAll(APRESENTACAO)) for (const w of m[1].trim().split(' ')) nome.add(w);
  return nome;
}

const ehNome = (w, extras) => !PROTEGIDAS.has(w) && (NOMES_BRASIL.has(w) || extras.has(w));

/** Língua de um texto pelo identificador estatístico: { lingua, confiavel } (lingua null sem texto). */
export function identificar(texto) {
  const t = simples(texto);
  const palavras = t.split(' ').filter(Boolean);
  const letras = t.replace(/[^a-z]/g, '').length;
  if (palavras.length < MIN_PALAVRAS || letras < MIN_LETRAS) return { lingua: null, confiavel: false };
  const r = detector.detect(t);
  const notas = Object.values(r.getScores()).sort((a, b) => b - a);
  if (!r.language || !notas.length) return { lingua: null, confiavel: false };
  const confiavel = r.isReliable() && notas[0] >= PISO && notas[0] - (notas[1] ?? 0) >= MARGEM;
  return { lingua: r.language, confiavel };
}

/** Uma fala do visitante (simplificada) → { voto: 'estrangeiro'|'portugues'|'neutro', forte, idioma }. */
function avaliarFala(t, extras) {
  const semNomes = t.split(' ').filter((w) => w && !/\d/.test(w) && !ehNome(w, extras));
  const limpo = semNomes.filter((w) => !EMPRESTIMOS.has(w)).join(' ');
  const en = contar(limpo, FORTES_EN);
  const es = contar(limpo, FORTES_ES) + contar(t, FRASES_ES);
  const est = identificar(limpo);
  const estatEstrangeira = est.confiavel && (est.lingua === 'en' || est.lingua === 'es');
  const F = en + es + (estatEstrangeira ? 1 : 0);
  const P = contar(t, PORTUGUES) + (est.confiavel && est.lingua === 'pt' ? 1 : 0);
  if (F > 0 && F > P) {
    const idioma = estatEstrangeira ? est.lingua : en >= es ? 'en' : 'es';
    if (F >= 2) return { voto: 'estrangeiro', forte: true, idioma };
    if (P === 0) return { voto: 'estrangeiro', forte: false, idioma };
  }
  if (P > 0) return { voto: 'portugues', forte: false, idioma: null };
  return { voto: 'neutro', forte: false, idioma: null };
}

function maisComum(lista) {
  const n = new Map();
  for (const x of lista) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  let melhor = null;
  for (const [k, v] of n) if (melhor === null || v > n.get(melhor)) melhor = k;
  return melhor;
}

/**
 * Falas do visitante (e, opcional, as da IA, só para achar o nome que ela repetiu) → decisão:
 *   { decisao: 'estrangeiro' | 'duvida' | 'portugues', idioma: 'en' | 'es' | null, votos }
 * `conhecidos`: tokens de nome do condomínio (minúsculos, sem acento); nunca vão para a IA.
 */
export function avaliarLingua(falas, falasIa = [], { conhecidos } = {}) {
  const vazio = { decisao: 'portugues', idioma: null, votos: [] };
  if (!Array.isArray(falas)) return vazio;
  const ia = Array.isArray(falasIa) ? falasIa.filter((f) => typeof f === 'string') : [];
  const brutas = falas.filter((f) => typeof f === 'string').map(simples).filter(Boolean);
  if (!brutas.length) return vazio;
  const extras = palavrasDeNome(brutas, ia);
  for (const w of conhecidos ?? []) {
    const s = simples(w);
    if (s && !s.includes(' ')) extras.add(s);
  }
  const votos = brutas.map((t) => avaliarFala(t, extras));

  let sequencia = [];
  let estrangeiras = 0;
  let portuguesas = 0;
  let idioma = null;
  for (const v of votos) {
    if (v.voto === 'portugues') {
      portuguesas += 1;
      sequencia = [];
    } else if (v.voto === 'estrangeiro') {
      estrangeiras += 1;
      sequencia.push(v);
      if (idioma === null && sequencia.length >= 2 && sequencia.some((x) => x.forte) && estrangeiras > portuguesas) {
        idioma = maisComum(sequencia.map((x) => x.idioma));
      }
    }
  }
  if (idioma !== null) return { decisao: 'estrangeiro', idioma, votos };
  if (sequencia.some((x) => x.forte) || sequencia.length >= 2) {
    return { decisao: 'duvida', idioma: maisComum(sequencia.map((x) => x.idioma)), votos };
  }
  return { decisao: 'portugues', idioma: null, votos };
}

/** true quando avaliarLingua decide "estrangeiro" (o uso antigo). */
export function pareceLinguaEstrangeira(falas, falasIa = [], opcoes = {}) {
  return avaliarLingua(falas, falasIa, opcoes).decisao === 'estrangeiro';
}

/** O nome dito ("my name is X Y", "me llamo X Y", "soy X Y"), minúsculo e sem acento; null sem nome. */
export function nomeEstrangeiro(falas) {
  if (!Array.isArray(falas)) return null;
  for (const f of falas) {
    // "llamo" sozinho: o reconhecimento cola o "me" no número antes ("cento seisme llamo", sintético 41)
    const m = /\b(?:my name is|me llamo|llamo|i am|soy)\s+([a-z]+(?: [a-z]+)?)/.exec(simples(f));
    if (m && !/^(here|a|the|from|an?)\b/.test(m[1])) return m[1].replace(/ (gracias|yes|please|and|from|here)$/, '');
  }
  return null;
}

/**
 * O nome é o que o próprio visitante disse de si ("me llamo Lucía Fernández")? Todas as palavras do
 * nome (2+ letras) estão no nome dito. Sintético 41: a IA mandou o nome da visitante como nome_morador.
 */
export function ehNomeDoVisitante(nome, falas) {
  const proprio = nomeEstrangeiro(falas);
  const palavras = simples(nome).split(' ').filter((w) => w.length >= 2);
  if (!proprio || !palavras.length) return false;
  const dele = new Set(proprio.split(' '));
  return palavras.every((w) => dele.has(w));
}
