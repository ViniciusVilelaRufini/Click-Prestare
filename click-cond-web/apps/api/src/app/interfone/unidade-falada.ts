import { normalizarApto, normalizarBloco, rotuloBloco } from '../common/rotulo-bloco.util';

/**
 * A unidade que o visitante disse para a portaria virtual ("bloco A 106", "apto 106 torre 2",
 * "casa 5", "cento e seis", "um zero meia") → a unidade do condomínio. Funções puras (sem
 * Nest/Prisma). Nunca olham morador: só o cadastro de unidades (bloco e número são estrutura do
 * prédio, não dado pessoal).
 */

// Português, espanhol e inglês (sintético 41, 01/12: visitante estrangeiro dizendo a unidade).
const UNIDADES: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, meia: 6, sete: 7, oito: 8, nove: 9,
  cero: 0, uno: 1, dos: 2, cuatro: 4, siete: 7, ocho: 8, nueve: 9,
  oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const DEZ_A_DEZENOVE: Record<string, number> = {
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15,
  dezesseis: 16, dezasseis: 16, dezessete: 17, dezasete: 17, dezoito: 18, dezenove: 19, dezanove: 19,
  diez: 10, once: 11, doce: 12, trece: 13, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const DEZENAS: Record<string, number> = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
  veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, ochenta: 80,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const CENTENAS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400,
  quinhentos: 500, quinhentas: 500, seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700,
  oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900,
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400,
  cuatrocientas: 400, quinientos: 500, quinientas: 500, setecientos: 700, setecientas: 700, ochocientos: 800,
  ochocientas: 800, novecientos: 900, novecientas: 900,
};
const NUMERO_MAX = 9999;
/** "one hundred six": multiplica o que veio antes. */
const CEM_EN = 'hundred';
/** Ligam partes do mesmo número: "cento e seis", "treinta y uno", "four hundred and one". */
const LIGACOES = new Set(['e', 'y', 'and']);
/**
 * Palavras que também são outra coisa ("dos fundos", "doce", "oh", "once"): só valem como número
 * junto de outro número ou logo depois de apartamento/bloco.
 */
const AMBIGUAS = new Set(['dos', 'doce', 'oh', 'once']);
/**
 * O reconhecimento cola a palavra seguinte no fim do número ("cento seisme llamo"): estas, coladas
 * num número logo depois de outro número, são separadas. Fora disso, nada é adivinhado.
 */
const COLADAS = new Set([
  'me', 'mi', 'my', 'i', 'im', 'e', 'y', 'and', 'el', 'la', 'lo', 'por', 'please', 'si', 'sim', 'no', 'nao', 'ok', 'yes',
  'gracias', 'obrigado', 'llamo',
]);

/** Só as chaves do próprio dicionário ("constructor" não é número). */
const de = (m: Record<string, number>, p: string): number | undefined => (Object.hasOwn(m, p) ? m[p] : undefined);

function valorDaPalavra(p: string): number | null {
  return de(UNIDADES, p) ?? de(DEZ_A_DEZENOVE, p) ?? de(DEZENAS, p) ?? de(CENTENAS, p) ?? (p === 'mil' ? 1000 : p === CEM_EN ? 100 : null);
}

/** Minúsculas, sem acento, só letras, números e espaços. */
export function textoSimples(v: string): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const PALAVRAS_BLOCO = new Set(['bloco', 'bl', 'blc', 'torre', 'edificio', 'predio', 'quadra', 'ala', 'bloque', 'block', 'tower', 'building']);
const PALAVRAS_APTO = new Set([
  'apto', 'apartamento', 'ap', 'apt', 'apart', 'casa', 'unidade', 'sala', 'lote', 'numero', 'num', 'n', 'no',
  'departamento', 'depto', 'unidad', 'apartment', 'unit', 'number', 'flat', 'house',
]);

type Classe = 'u' | 'd1' | 'd' | 'c' | 'm' | 'h';

function classe(p: string): Classe {
  if (Object.hasOwn(UNIDADES, p)) return 'u';
  if (Object.hasOwn(DEZ_A_DEZENOVE, p)) return 'd1';
  if (Object.hasOwn(DEZENAS, p)) return 'd';
  if (Object.hasOwn(CENTENAS, p)) return 'c';
  if (p === CEM_EN) return 'h';
  return 'm';
}

/**
 * O que pode vir depois de cada palavra no mesmo número ("trinta e um", "cento e seis", "dois mil
 * e cem"). Fora disso começa outro número: "torre dois, trinta e um" é 2 e 31, não 33.
 */
const SEGUE: Record<Classe, Classe[]> = {
  u: ['m', 'h'], d1: ['m'], d: ['u', 'm'], c: ['d', 'd1', 'u', 'm'], m: ['c', 'd', 'd1', 'u'], h: ['d', 'd1', 'u', 'm'],
};

/** Valor das palavras de um número; null se passar de 9999. */
function valorDoTrecho(palavras: string[]): string | null {
  let total = 0;
  let atual = 0;
  for (const p of palavras) {
    const v = valorDaPalavra(p) as number;
    if (p === CEM_EN) {
      atual = (atual || 1) * 100;
    } else if (v === 1000) {
      total += (atual || 1) * 1000;
      atual = 0;
    } else {
      atual += v;
    }
  }
  const n = total + atual;
  return n <= NUMERO_MAX ? String(n) : null;
}

/** "seisme" logo depois de "cento" → "seis", "me" (só com uma palavra de COLADAS no fim). */
function separarColadas(palavras: string[]): string[] {
  const numeroCerto = (p: string | undefined) => p !== undefined && (/^\d+$/.test(p) || (valorDaPalavra(p) !== null && !AMBIGUAS.has(p)));
  const saida: string[] = [];
  for (const p of palavras) {
    if (numeroCerto(saida[saida.length - 1]) && valorDaPalavra(p) === null) {
      let n = p.length - 1;
      while (n >= 3 && !(numeroCerto(p.slice(0, n)) && COLADAS.has(p.slice(n)))) n--;
      if (n >= 3) {
        saida.push(p.slice(0, n), p.slice(n));
        continue;
      }
    }
    saida.push(p);
  }
  return saida;
}

/** "bloco a cento e seis" → "bloco a 106"; "dois mil trezentos e quatro" → "2304"; "um zero meia" → "106". Até 9999. */
export function trocarNumerosPorExtenso(texto: string): string {
  const palavras = separarColadas(textoSimples(texto).split(' ').filter(Boolean));
  const certo = (k: number) =>
    k >= 0 && k < palavras.length && (/^\d+$/.test(palavras[k]) || (valorDaPalavra(palavras[k]) !== null && !AMBIGUAS.has(palavras[k])));
  const ehNumero = (k: number) => {
    if (k >= palavras.length || valorDaPalavra(palavras[k]) === null) return false;
    if (!AMBIGUAS.has(palavras[k])) return true;
    const antes = palavras[k - 1] ?? '';
    if (certo(k - 1) || certo(k + 1) || (LIGACOES.has(antes) && certo(k - 2))) return true;
    // logo depois de apartamento/bloco, só quando o que segue não é outra palavra ("apartamento dos fundos")
    const depois = palavras[k + 1];
    return (PALAVRAS_APTO.has(antes) || PALAVRAS_BLOCO.has(antes)) && (depois === undefined || PALAVRAS_BLOCO.has(depois) || PALAVRAS_APTO.has(depois));
  };
  const saida: string[] = [];
  let i = 0;
  while (i < palavras.length) {
    if (!ehNumero(i)) {
      saida.push(palavras[i]);
      i++;
      continue;
    }
    // "bloco dois, um zero meia": depois da palavra do bloco, um dígito só é o bloco.
    if (classe(palavras[i]) === 'u' && i > 0 && PALAVRAS_BLOCO.has(palavras[i - 1]) && ehNumero(i + 1) && classe(palavras[i + 1]) === 'u') {
      saida.push(String(UNIDADES[palavras[i]]));
      i++;
      continue;
    }
    // "um zero meia": dígito por dígito (o jeito mais comum de dizer o apartamento).
    if (classe(palavras[i]) === 'u' && ehNumero(i + 1) && classe(palavras[i + 1]) === 'u') {
      let j = i;
      let digitos = '';
      while (ehNumero(j) && classe(palavras[j]) === 'u') digitos += String(UNIDADES[palavras[j++]]);
      saida.push(digitos);
      i = j;
      continue;
    }
    // Um número por extenso, com "e" só entre duas palavras que se encaixam ("cento e seis").
    const trecho = [palavras[i]];
    let j = i + 1;
    for (;;) {
      const k = LIGACOES.has(palavras[j]) ? j + 1 : j;
      if (!ehNumero(k) || !SEGUE[classe(trecho[trecho.length - 1])].includes(classe(palavras[k]))) break;
      trecho.push(palavras[k]);
      j = k + 1;
    }
    const valor = valorDoTrecho(trecho);
    if (valor === null) saida.push(...palavras.slice(i, j));
    else saida.push(valor);
    i = j;
  }
  return saida.join(' ');
}


export interface UnidadeFalada {
  /** Números (ou número com letra, "106a") que podem ser a unidade, na ordem de preferência. */
  aptos: string[];
  /** Bloco dito com a palavra ("bloco a", "torre 2"); null sem ela. */
  bloco: string | null;
  /**
   * Letra junto do número ("106a", "a106", "A 106", "106 b"): bloco provável quando o número sozinho
   * não basta. "a", "o" e "e" minúsculos soltos são artigo/conjunção ("é a 106"), não bloco.
   */
  blocoColado: string | null;
}

const ARTIGOS = new Set(['a', 'o', 'e']);

/**
 * Letra do bloco dita pelo nome (leva 2, G), já sem acento: "bê" → b, "dê" → d, "agá" → h. Só vale
 * logo depois de bloco/torre/prédio e quando o que vem depois é o fim, um número ou "apartamento"
 * ("bloco de cima": "de" é preposição e não vira D).
 */
const LETRA_FALADA: Readonly<Record<string, string>> = {
  a: 'a', be: 'b', ce: 'c', de: 'd', e: 'e', efe: 'f', ge: 'g', aga: 'h', i: 'i', jota: 'j',
  bee: 'b', cee: 'c', dee: 'd',
};

function letraDoBloco(t: string[], i: number): string {
  const p = t[i];
  if (!Object.hasOwn(LETRA_FALADA, p)) return p;
  const depois = t[i + 1];
  return depois === undefined || /\d/.test(depois) || PALAVRAS_APTO.has(depois) ? LETRA_FALADA[p] : p;
}

export function lerUnidadeFalada(texto: string): UnidadeFalada {
  // Letras soltas em maiúscula no texto original ("A 106"): bloco, mesmo sendo "a".
  const maiusculas = new Set(
    String(texto ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^A-Za-z0-9]+/)
      .filter((p) => /^[A-Z]$/.test(p))
      .map((p) => p.toLowerCase()),
  );
  const t = trocarNumerosPorExtenso(texto).split(' ').filter(Boolean);
  const usados = new Set<number>();
  const preferidos: string[] = [];
  let bloco: string | null = null;
  for (let i = 0; i < t.length; i++) {
    if (PALAVRAS_BLOCO.has(t[i]) && i + 1 < t.length && !PALAVRAS_APTO.has(t[i + 1]) && bloco === null) {
      bloco = letraDoBloco(t, i + 1);
      usados.add(i).add(i + 1);
      i++;
    } else if (PALAVRAS_APTO.has(t[i]) && i + 1 < t.length && /\d/.test(t[i + 1])) {
      preferidos.push(t[i + 1]);
      usados.add(i).add(i + 1);
      i++;
    }
  }
  const temDigito = (k: number) => k >= 0 && k < t.length && /\d/.test(t[k]);
  const outros = t.filter((p, i) => !usados.has(i) && /\d/.test(p));
  const aptos: string[] = [];
  let blocoColado: string | null = null;
  for (const p of [...preferidos, ...outros]) {
    const colado = /^(\d+)([a-z])$/.exec(p) ?? /^([a-z])(\d+)$/.exec(p);
    if (colado) {
      const [num, letra] = /\d/.test(colado[1]) ? [colado[1], colado[2]] : [colado[2], colado[1]];
      aptos.push(p, num);
      blocoColado ??= letra;
    } else {
      aptos.push(p);
    }
  }
  // Letra solta ao lado do número ("A 106", "106 b").
  t.forEach((p, i) => {
    if (blocoColado || usados.has(i) || !/^[a-z]$/.test(p) || (ARTIGOS.has(p) && !maiusculas.has(p))) return;
    if (temDigito(i - 1) || temDigito(i + 1)) blocoColado = p;
  });
  return { aptos: [...new Set(aptos)], bloco, blocoColado };
}

export interface AptoDoCondominio {
  id: number;
  apto: string | null;
  bloco: string | null;
}

export type UnidadeAchada =
  | { tipo: 'achou'; apto: AptoDoCondominio }
  /** O número existe em mais de um bloco (ou em outro bloco que não o dito): os rótulos dos blocos. */
  | { tipo: 'ambiguo'; blocos: string[] }
  | { tipo: 'nao' };

/** Rótulos dos blocos ("Bloco A"), sem repetir e em ordem natural ("Bloco 2" antes de "Bloco 10"). */
function rotulosDosBlocos(aptos: AptoDoCondominio[]): string[] {
  const porChave = new Map<string, string>();
  for (const a of aptos) {
    const k = normalizarBloco(a.bloco);
    if (k && !porChave.has(k)) porChave.set(k, rotuloBloco(a.bloco));
  }
  return [...porChave.values()].sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true, sensitivity: 'base' }));
}

/** Procura a unidade dita entre as do condomínio (já filtradas pelos blocos que o facial atende). */
export function acharUnidade(texto: string, aptos: AptoDoCondominio[]): UnidadeAchada {
  const f = lerUnidadeFalada(texto);
  let candidatos: AptoDoCondominio[] = [];
  for (const numero of f.aptos) {
    const chave = normalizarApto(numero);
    candidatos = aptos.filter((a) => normalizarApto(a.apto) === chave);
    if (candidatos.length) break;
  }
  if (!candidatos.length) return { tipo: 'nao' };
  const ordenados = [...candidatos].sort((x, y) => x.id - y.id);

  const blocoDito = f.bloco ?? f.blocoColado;
  if (blocoDito) {
    const chave = normalizarBloco(blocoDito);
    const doBloco = ordenados.filter((a) => normalizarBloco(a.bloco) === chave);
    if (doBloco.length) return { tipo: 'achou', apto: doBloco[0] };
  }
  const blocos = new Set(ordenados.map((a) => normalizarBloco(a.bloco)));
  // Um bloco só (ou condomínio sem blocos): é essa unidade, mesmo que a letra dita não feche (leva 2,
  // G: a letra é a parte que o reconhecimento de fala mais erra; a IA confirma pelo rótulo).
  if (blocos.size === 1) return { tipo: 'achou', apto: ordenados[0] };
  const rotulos = rotulosDosBlocos(ordenados);
  return rotulos.length ? { tipo: 'ambiguo', blocos: rotulos } : { tipo: 'nao' };
}
