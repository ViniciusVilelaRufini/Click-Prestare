// Soletração do nome do visitante, lida pelo agente (N7, 10/12). Quem transforma as letras ditas em
// nome hoje é o modelo, que puxa para a grafia comum (K, A, I, Q, U, E vira "Caique") — e a confirmação
// falada não pega, porque as duas grafias soam igual. Aqui as falas do visitante entre o pedido de
// soletrar e a próxima fala da IA viram palavra(s) de forma determinística, e `trocarPelaSoletracao`
// decide se a palavra do argumento da ferramenta deve ser trocada pela soletrada.
//
// Formato real do Nova Sonic (sintético de 10/12): tudo minúsculo, letras soltas ("k h u u r y"),
// números por extenso, a palavra dita antes das letras ("guimarães g h i r"), a soletração picada em
// turnos ("a b d a dois l" + "a sarkis s a r k i s") e vogais trocadas (Ó ouvido "u", É ouvido "i").
// Por isso: várias palavras por janela (a palavra dita no meio separa), a troca nunca vale quando a
// diferença é só de vogal e/i ou o/u, e um nome conhecido não vira uma grafia desconhecida que soa
// diferente. Nada aqui vai a log (quem registra é o agente, mascarado).
import { nomeConhecido as nomeDoDicionario } from './nome-suspeito.js';

/** Sem acento e minúsculo. */
function semAcento(v) {
  return String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Nome da letra (sem acento) → letra. Letras soltas (a–z) valem por si. */
const NOMES_DE_LETRA = new Map(
  Object.entries({
    a: ['a'],
    b: ['be', 'bê'],
    c: ['ce'],
    d: ['de'],
    e: ['e'],
    f: ['efe', 'fe'],
    g: ['ge', 'gue'],
    h: ['aga', 'haga'],
    i: ['i'],
    j: ['jota'],
    k: ['ka', 'ca', 'kapa', 'capa'],
    l: ['ele', 'le'],
    m: ['eme'],
    n: ['ene'],
    o: ['o'],
    p: ['pe'],
    q: ['que', 'ke'],
    r: ['erre', 'ere', 'rre'],
    s: ['esse', 'ese'],
    t: ['te'],
    u: ['u'],
    v: ['ve'],
    w: ['dablio', 'dabliu', 'dabliou', 'dabol', 'dablium'],
    x: ['xis', 'shis'],
    y: ['ipsilon', 'ipsilone', 'ipisilon', 'ipisilone', 'ypsilon'],
    z: ['ze'],
  }).flatMap(([letra, nomes]) => nomes.map((n) => [semAcento(n), letra])),
);

/** Letras cujo nome vale registrar no modo log (medir como o reconhecimento escreve). */
const NOMES_A_MEDIR = new Set(['h', 'k', 'w', 'y']);

const DOBRA = new Set(['dois', 'duas', 'duplo', 'dupla', '2']);
const ACENTOS = new Map([
  ['acento', '́'],
  ['agudo', '́'],
  ['acentuado', '́'],
  ['acentuada', '́'],
  ['circunflexo', '̂'],
  ['chapeu', '̂'],
  ['chapeuzinho', '̂'],
  ['til', '̃'],
  ['crase', '̀'],
  ['grave', '̀'],
]);
const CEDILHA = new Set(['cedilha', 'cedilhado', 'cedilhada']);
const HIFEN = new Set(['hifen', 'hifem', 'traco', 'tracinho']);
const APOSTROFO = new Set(['apostrofo', 'apostrofe', 'apostrofes']);
/**
 * Não contam nem separam (maiúscula, "letra"). Desencontros (12/12): a pausa no meio ("V, I, N…
 * peraí… I, C, I, U, S", "deixa eu ver") e o "se escreve" entre a palavra e as letras também — a pausa
 * fechava a corrida e partia a palavra ("Icius").
 */
const NEUTRAS = new Set([
  'letra', 'maiuscula', 'maiusculo', 'minuscula', 'minusculo',
  'perai', 'pera', 'espera', 'espere', 'ai', 'calma', 'deixa', 'eu', 'ver', 'hum', 'hmm', 'ahn',
  'se', 'escreve', 'escrito',
]);

/** Mínimo de letras de uma palavra soletrada e fração mínima de tokens que são letra ou marca. */
export const LETRAS_MIN = 3;
export const FRACAO_MIN = 0.7;

/** Token → letra ('k'), ou null. Aceita o nome no plural ("esses", "eles") só depois de "dois". */
function letraDe(tok, plural = false) {
  if (/^[a-z]$/.test(tok)) return tok;
  if (NOMES_DE_LETRA.has(tok)) return NOMES_DE_LETRA.get(tok);
  if (plural && tok.length > 1 && tok.endsWith('s')) {
    const s = tok.slice(0, -1);
    if (/^[a-z]$/.test(s)) return s;
    if (NOMES_DE_LETRA.has(s)) return NOMES_DE_LETRA.get(s);
  }
  return null;
}

/**
 * Revisão N7: "com til no A", "acento no E": a marca vai na última letra igual à dita, não na última
 * soletrada ("j o a o com til no a" é João, não "Joaõ"). Devolve { alvo } ou {}.
 */
function alvoDaMarca(toks, i) {
  const l = ['no', 'na', 'em', 'sobre'].includes(toks[i + 1]) && toks[i + 2] ? letraDe(toks[i + 2]) : null;
  return l ? { alvo: l } : {};
}

/** "i grego" → um token y. */
function tokens(texto) {
  return semAcento(texto)
    .replace(/[’`´]/g, "'")
    .replace(/\bi grego\b/g, 'ipsilon')
    .split(/[\s,.;:!?…"()\[\]]+|(?<=\S)-(?=\S)|'/)
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean);
}

/**
 * Lê as falas da janela (string ou lista): cada token vira
 * { tipo: 'letra', letra, nome? } | { tipo: 'marca', ... } | { tipo: 'neutro' } | { tipo: 'outro' }.
 */
function classificar(falas) {
  const lista = (Array.isArray(falas) ? falas : [falas]).map((f) => String(f ?? ''));
  const out = [];
  lista.forEach((fala, iFala) => {
    const toks = tokens(fala);
    for (let i = 0; i < toks.length; i += 1) {
      const t = toks[i];
      const prox = toks[i + 1];
      // "com dois F", "com K", "com agá": descrição da grafia, não soletração (separa).
      if (t === 'com' && prox && (DOBRA.has(prox) || letraDe(prox)) && !ACENTOS.has(prox)) {
        const pula = DOBRA.has(prox) && toks[i + 2] && letraDe(toks[i + 2], true) ? 2 : 1;
        out.push({ tipo: 'outro', fala: iFala, descricao: true });
        i += pula;
        continue;
      }
      if (t === 'com' && prox && (ACENTOS.has(prox) || CEDILHA.has(prox))) {
        out.push({ tipo: 'neutro', fala: iFala });
        continue;
      }
      if (DOBRA.has(t) && prox && letraDe(prox, true)) {
        const l = letraDe(prox, true);
        out.push({ tipo: 'letra', letra: l, fala: iFala, nome: prox }, { tipo: 'letra', letra: l, fala: iFala, dobra: true });
        i += 1;
        continue;
      }
      // "B de bola": a letra é a de antes; "de" e a palavra de apoio somem.
      const letra = letraDe(t);
      if (letra && prox === 'de' && toks[i + 2] && toks[i + 2].length >= 3 && !letraDe(toks[i + 2]) && /^[a-z]+$/.test(toks[i + 2])) {
        out.push({ tipo: 'letra', letra, fala: iFala, nome: t, apoio: true });
        i += 2;
        continue;
      }
      if (letra) {
        // O "é" logo depois de uma palavra da mesma fala pode ser o verbo ("não, é com dois F, é R, U…"):
        // a corrida guarda a palavra de antes para decidir (corridas).
        const antes = out[out.length - 1];
        const aposOutro = t === 'e' && antes?.fala === iFala && antes.tipo === 'outro' ? (antes.palavra ?? '') : null;
        // Desencontros (12/12): o "é" que abre a fala pode ser enchimento ("É, V, I, L…") ou a letra E
        // ("é, erre, i, cê, a" é Érica): a corrida decide pelo dicionário.
        const inicioDaFala = t === 'e' && !out.some((x) => x.fala === iFala && x.tipo !== 'neutro');
        out.push({ tipo: 'letra', letra, fala: iFala, nome: t, ...(aposOutro != null ? { aposOutro } : {}), ...(inicioDaFala ? { inicioDaFala } : {}) });
        continue;
      }
      if (ACENTOS.has(t)) {
        // "acento circunflexo": a segunda palavra decide.
        const marca = ACENTOS.has(prox) && t === 'acento' ? ACENTOS.get(prox) : ACENTOS.get(t);
        if (ACENTOS.has(prox) && t === 'acento') i += 1;
        out.push({ tipo: 'marca', acento: marca, fala: iFala, nome: t, ...alvoDaMarca(toks, i) });
        if (out[out.length - 1].alvo) i += 2;
        continue;
      }
      if (CEDILHA.has(t)) {
        out.push({ tipo: 'marca', cedilha: true, fala: iFala, nome: t, ...alvoDaMarca(toks, i) });
        if (out[out.length - 1].alvo) i += 2;
        continue;
      }
      if (HIFEN.has(t)) { out.push({ tipo: 'marca', sinal: '-', fala: iFala, nome: 'hífen' }); continue; }
      if (APOSTROFO.has(t)) { out.push({ tipo: 'marca', sinal: "'", fala: iFala, nome: 'apóstrofo' }); continue; }
      if (NEUTRAS.has(t)) { out.push({ tipo: 'neutro', fala: iFala }); continue; }
      out.push({ tipo: 'outro', fala: iFala, palavra: t });
    }
  });
  return out;
}

/** Corridas de letras (com as marcas) separadas por palavras que não são letra. */
function corridas(toks) {
  const runs = [];
  let atual = null;
  const fechar = () => {
    if (atual && atual.letras.length) runs.push(atual);
    atual = null;
  };
  for (const t of toks) {
    if (t.tipo === 'outro') {
      // Revisão N7: a corrida que vem de falas anteriores e termina com 1–2 letras do começo de uma fala
      // seguidas de uma palavra ("m a r i a n a" + "e o sobrenome…") pode ter levado artigo ou "e"
      // como letra: a grafia sem essas letras fica como alternativa (a troca escolhe a mais próxima).
      if (atual?.letras.length) {
        const fim = atual.letras.filter((x) => x.fala === t.fala);
        if (fim.length && fim.length <= 2 && fim.length < atual.letras.length && atual.letras[0].fala !== t.fala && atual.letras.every((x, k) => k < atual.letras.length - fim.length || x.fala === t.fala)) {
          atual.semFim = atual.letras.slice(0, atual.letras.length - fim.length);
        }
      }
      fechar();
      continue;
    }
    if (t.tipo === 'neutro') continue;
    if (t.tipo === 'marca') {
      if (!atual || !atual.letras.length) continue; // marca sem letra antes: ignora
      let ultima = atual.letras.length - 1;
      if (t.alvo) {
        while (ultima >= 0 && base(atual.letras[ultima].letra ?? '') !== t.alvo) ultima -= 1;
        if (ultima < 0) continue; // "til no A" sem A soletrado: ignora
      }
      if (t.sinal) atual.letras.push({ sinal: t.sinal, fala: t.fala });
      else if (t.cedilha && atual.letras[ultima].letra === 'c') atual.letras[ultima].letra = 'ç';
      else if (t.acento && /[aeiou]/.test(atual.letras[ultima].letra ?? '')) {
        atual.letras[ultima].letra = (atual.letras[ultima].letra + t.acento).normalize('NFC');
      }
      continue;
    }
    if (!atual) atual = { letras: [], aposOutro: t.aposOutro ?? null, inicioE: !!t.inicioDaFala };
    atual.letras.push({ letra: t.letra, fala: t.fala });
  }
  fechar();
  return runs
    .map((r) => {
      // sinal no começo ou no fim não é grafia
      while (r.letras.length && r.letras[0].sinal) r.letras.shift();
      while (r.letras.length && r.letras[r.letras.length - 1].sinal) r.letras.pop();
      const juntar = (ls) => ls.map((x) => x.sinal ?? x.letra).join('').replace(/^['-]+/, '');
      const inteira = juntar(r.letras);
      let palavra = inteira;
      const alternativas = [];
      // "é" no começo da corrida, logo depois de uma palavra da mesma fala: é o verbo ("não, é R, U…",
      // "com dois F, é R, U…"), menos quando a palavra de antes é a própria soletrada ("érica, é, R, I…").
      // Revisão N7: pode ser a letra E ("sobrenome, e s t e v e s"): a grafia com o E fica de alternativa.
      if (r.aposOutro != null && r.letras.length - 1 >= LETRAS_MIN && base(r.aposOutro) !== base(palavra)) {
        palavra = juntar(r.letras.slice(1));
        alternativas.push(inteira);
      } else if (r.inicioE && r.letras.length - 1 >= LETRAS_MIN) {
        // "é" que abre a fala: sem ele quando só a grafia sem o E é nome ("É V, I, L, E, L, A" é Vilela);
        // com ele quando ele faz parte do nome (Érica, Eduardo); sem saber, a grafia sem o E fica de
        // alternativa (a troca escolhe a mais próxima: "é k h u u r y" com Khuury).
        const sem = juntar(r.letras.slice(1));
        const comNome = nomeDoDicionario(inteira);
        const semNome = nomeDoDicionario(sem);
        if (semNome && !comNome) {
          palavra = sem;
          alternativas.push(inteira);
        } else if (!semNome && !comNome) alternativas.push(sem);
      }
      if (r.semFim) {
        const sem = juntar(r.semFim);
        if (base(sem).length >= LETRAS_MIN) alternativas.push(sem);
      }
      return { palavra, n: base(palavra).length, ...(alternativas.length ? { alternativas } : {}) };
    })
    .filter((r) => r.n >= LETRAS_MIN);
}

/**
 * As palavras soletradas nas falas do visitante (uma string ou a lista das falas da janela, na ordem):
 * { palavra, palavras: [{ palavra }], letras } ou null.
 * `palavra` é a mais longa (a única, no caso comum). Exige uma palavra de 3+ letras e pelo menos 70%
 * dos tokens sendo letra ou marca (sem contar "letra", "maiúscula"). Minúsculas; acento, cedilha,
 * hífen e apóstrofo só quando ditos ("A com acento", "hífen"): o "é" solto é o nome da letra E.
 */
export function lerSoletracao(falas) {
  const toks = classificar(falas);
  const contam = toks.filter((t) => t.tipo !== 'neutro');
  if (!contam.length) return null;
  const bons = contam.filter((t) => t.tipo === 'letra' || t.tipo === 'marca').length;
  if (bons / contam.length < FRACAO_MIN) return null;
  const palavras = corridas(toks);
  if (!palavras.length) return null;
  const maior = palavras.reduce((a, b) => (b.n > a.n ? b : a));
  return { palavra: maior.palavra, palavras: palavras.map(({ n: _n, ...p }) => p), letras: palavras.reduce((s, p) => s + p.n, 0) };
}

/**
 * Forma da janela para o log (modo 'log'), sem o nome: letra solta → "x"; nome de letra → "N", menos
 * agá/cá/dáblio/ípsilon (o que se quer medir), que saem como foram escritos; marcas ("dois", "de",
 * "acento", "hífen") como foram ditas; qualquer outra palavra → "[palavra]". Falas separadas por " | ".
 */
export function formaDaJanela(falas) {
  const lista = (Array.isArray(falas) ? falas : [falas]).map((f) => String(f ?? ''));
  return lista
    .map((fala) => {
      const toks = tokens(fala);
      return toks
        .map((t, i) => {
          if (/^[a-z]$/.test(t)) return 'x';
          if (t === 'de' && i > 0 && letraDe(toks[i - 1])) return t; // "B de bola"
          if (NOMES_DE_LETRA.has(t)) return NOMES_A_MEDIR.has(NOMES_DE_LETRA.get(t)) ? t : 'N';
          if (DOBRA.has(t) && toks[i + 1] && letraDe(toks[i + 1], true)) return t;
          if (t === 'com' || ACENTOS.has(t) || CEDILHA.has(t) || HIFEN.has(t) || APOSTROFO.has(t) || NEUTRAS.has(t)) return t;
          if (/^\d+$/.test(t)) return '#';
          if (letraDe(t, true)) return 'N';
          return '[palavra]';
        })
        .join(' ');
    })
    .join(' | ')
    .slice(0, 200);
}

// ------------------------------------------------------------------ troca no argumento

/** Partículas: nunca são alvo. */
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'del', 'della', 'di', 'du', 'van', 'von', 'der', 'den']);

/** Só as letras, sem acento ("D'Ávila" → davila). */
const base = (p) => semAcento(p).replace(/[^a-z]/g, '');

/**
 * Chave de variante de grafia (a mesma ideia da API, nome-falado.ts): ph→f, th→t, jh→j, h mudo no
 * começo, k→c, y→i, w no começo → u (outro w → v), ngt→nt e letras dobradas. Duas grafias com a
 * mesma chave soam igual: a soletrada é a verdadeira.
 */
export function chaveVariante(p) {
  return base(p)
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/jh/g, 'j')
    .replace(/^h(?=[aeiouy])/, '')
    .replace(/k/g, 'c')
    .replace(/y/g, 'i')
    .replace(/^w/, 'u')
    .replace(/w/g, 'v')
    .replace(/ngt/g, 'nt')
    .replace(/([a-z])\1+/g, '$1');
}

/** A chave de variante com e/i e o/u juntas: o reconhecimento troca essas vogais nas letras soltas. */
const chaveVogais = (p) => chaveVariante(p).replace(/i/g, 'e').replace(/u/g, 'o').replace(/([a-z])\1+/g, '$1');

/** Distância de edição (inserção, remoção, troca). */
export function distancia(a, b) {
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const atual = [i];
    for (let j = 1; j <= b.length; j += 1) {
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    anterior = atual;
  }
  return anterior[b.length];
}

/** Distância máxima para trocar: max(2, ⌈n/3⌉), n = letras da soletrada. */
export const limiar = (n) => Math.max(2, Math.ceil(n / 3));

const temMarca = (p) => /[-']/.test(p) || p.normalize('NFD') !== p.normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Para cada letra de `a`, o índice da letra de `b` alinhada a ela pela distância de edição (só onde as
 * letras sem acento são iguais); -1 sem par.
 */
function alinhar(a, b) {
  const A = a.map(base);
  const B = b.map(base);
  const d = Array.from({ length: A.length + 1 }, (_, i) => Array.from({ length: B.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= A.length; i += 1) {
    for (let j = 1; j <= B.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    }
  }
  const par = new Array(A.length).fill(-1);
  let i = A.length;
  let j = B.length;
  while (i > 0 && j > 0) {
    if (d[i][j] === d[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1)) {
      if (A[i - 1] === B[j - 1]) par[i - 1] = j - 1;
      i -= 1;
      j -= 1;
    } else if (d[i][j] === d[i - 1][j] + 1) i -= 1;
    else j -= 1;
  }
  return par;
}

/**
 * A palavra soletrada com a cara de nome próprio, levando o acento do argumento quando a letra alinhada
 * é a mesma e a soletrada não tem acento ali ("jose" + "José" → "José"). Desencontros (12/12): o
 * alinhamento era pela posição, e "vinicius" + "Nícius" (o começo cortado que a soletração veio
 * resolver) dava "Vínicius"; pela distância de edição dá "Vinícius" ("thais" + "Taís" → "Thaís").
 */
function comporGrafia(soletrada, doArgumento) {
  const letrasArg = [...doArgumento.normalize('NFC')].filter((c) => /\p{L}/u.test(c));
  const chars = [...soletrada.normalize('NFC')];
  const letras = chars.filter((c) => /\p{L}/u.test(c));
  const par = alinhar(letras, letrasArg);
  let k = 0;
  return chars.map((c) => {
    if (!/\p{L}/u.test(c)) return c;
    const a = par[k] >= 0 ? letrasArg[par[k]] : undefined;
    k += 1;
    if (a && base(a) === base(c) && base(c) === c.toLowerCase() && a.toLowerCase() !== c.toLowerCase()) return a.toLowerCase();
    return c.toLowerCase();
  }).join('').replace(/(^|[-'])(\p{L})/gu, (_, sep, l) => sep + l.toLocaleUpperCase('pt-BR'));
}

/**
 * Troca no nome do argumento a(s) palavra(s) que o visitante soletrou.
 * `soletradas`: as `palavras` de lerSoletracao. `opcoes.indices`: posições (palavras separadas por
 * espaço) que a conferência do nome mandou soletrar — só elas podem ser trocadas; sem isso, a palavra
 * mais próxima (sem empate). `opcoes.conhecido(palavra)`: o dicionário (padrão: IBGE+TSE+estrangeiros).
 * Devolve { nome, trocas: [{ posicao, distancia, letras }], recusas: [{ posicao, motivo }], soletradas: [posicao] }.
 * `soletradas` são as posições que batem com a soletração (trocadas ou já iguais). Nunca lança.
 */
export function trocarPelaSoletracao(nome, soletradas, opcoes = {}) {
  const conhecido = opcoes.conhecido ?? nomeDoDicionario;
  const trechos = String(nome ?? '').trim().split(/\s+/).filter(Boolean);
  const vazio = { nome: String(nome ?? ''), trocas: [], recusas: [], soletradas: [] };
  if (!trechos.length || !Array.isArray(soletradas) || !soletradas.length) return vazio;
  const alvos = (Array.isArray(opcoes.indices) && opcoes.indices.length ? opcoes.indices : trechos.map((_, i) => i))
    .filter((i) => i >= 0 && i < trechos.length && base(trechos[i]).length >= 2 && !PARTICULAS.has(base(trechos[i])));
  if (!alvos.length) return vazio;

  // Para cada soletrada, a posição mais próxima.
  const escolhas = new Map(); // posicao → { grafia, d, n }
  const recusas = [];
  for (const s of soletradas) {
    // A grafia lida primeiro; as alternativas (o "é" verbo ou letra, a letra solta do fim da fala) só
    // ganham quando ficam MAIS perto de uma palavra do nome.
    const candidatas = [s?.palavra, ...(Array.isArray(s?.alternativas) ? s.alternativas : [])].filter((x) => typeof x === 'string' && base(x).length >= LETRAS_MIN);
    let melhor = null;
    let empate = false;
    for (const grafia of candidatas) {
      for (const i of alvos) {
        const d = distancia(base(grafia), base(trechos[i]));
        if (!melhor || d < melhor.d) { melhor = { grafia, i, d, n: base(grafia).length }; empate = false; }
        else if (d === melhor.d && i !== melhor.i) empate = true;
      }
    }
    if (!melhor) continue;
    if (empate) { recusas.push({ posicao: null, motivo: 'empate' }); continue; }
    if (melhor.d > limiar(melhor.n)) { recusas.push({ posicao: melhor.i, motivo: 'longe' }); continue; }
    const ja = escolhas.get(melhor.i);
    if (!ja || melhor.d < ja.d) escolhas.set(melhor.i, melhor);
  }

  const novos = [...trechos];
  const trocas = [];
  const batem = [];
  for (const [i, e] of escolhas) {
    const antes = trechos[i];
    // Pontuação em volta do trecho ("Silva," / "(Ana)") fica de fora da comparação e volta igual.
    const [, pre, miolo, pos] = antes.match(/^([^\p{L}]*)(.*?)([^\p{L}]*)$/u);
    if (e.d === 0) {
      batem.push(i);
      // Mesmas letras: só troca se a soletração trouxe marca que o argumento não tem (D'Ávila × Davila).
      if (temMarca(e.grafia) && !temMarca(miolo)) {
        novos[i] = pre + comporGrafia(e.grafia, miolo) + pos;
        trocas.push({ posicao: i, distancia: 0, letras: 0 });
      }
      continue;
    }
    const mesmaChave = chaveVariante(e.grafia) === chaveVariante(miolo);
    if (!mesmaChave && chaveVogais(e.grafia) === chaveVogais(miolo)) {
      recusas.push({ posicao: i, motivo: 'so_vogais' });
      continue;
    }
    if (!mesmaChave && conhecido(miolo) && !conhecido(e.grafia)) {
      recusas.push({ posicao: i, motivo: 'conhecido' });
      continue;
    }
    batem.push(i);
    novos[i] = pre + comporGrafia(e.grafia, miolo) + pos;
    trocas.push({ posicao: i, distancia: e.d, letras: e.n });
  }
  return { nome: novos.join(' '), trocas, recusas, soletradas: batem.sort((a, b) => a - b) };
}
