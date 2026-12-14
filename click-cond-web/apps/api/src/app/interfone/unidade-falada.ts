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
  for (const [i, p] of palavras.entries()) {
    // Sintético 12/12 (cenário 37): o reconhecimento de fala cola "a cento" em "acento" ("bloco acento e seis")
    // e a unidade dita inteira virava "não achei". Revisão: só logo depois da palavra do bloco e com o resto
    // da centena por extenso ("e seis", "seis", "e vinte"): "Zé com acento, dois zero um" (soletração), "com
    // acento e tudo, é o 302" e "acento um zero seis" (algarismos um a um) ficam como vieram.
    const seguinte = palavras[i + 1];
    const depoisDoCento = (w: string | undefined) => {
      const v = w === undefined || /^\d/.test(w) || AMBIGUAS.has(w) ? null : valorDaPalavra(w);
      return v !== null && v >= 1 && v <= 99;
    };
    const umAUm = (w: string | undefined) => w !== undefined && /^(zero|um|dois|tres|quatro|cinco|seis|meia|sete|oito|nove)$/.test(w);
    if (
      p === 'acento' &&
      PALAVRAS_BLOCO.has(palavras[i - 1] ?? '') &&
      ((seguinte === 'e' && depoisDoCento(palavras[i + 2])) || (depoisDoCento(seguinte) && !(umAUm(seguinte) && umAUm(palavras[i + 2]))))
    ) {
      saida.push('a', 'cento');
      continue;
    }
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

/**
 * Desencontros 12/12 (fala-humana#10): o artigo ou a quantidade antes de um substantivo do mesmo gênero ("um
 * minuto", "uma entrega", "duas pizzas") não é a unidade — em condomínio de casas, "Peraí, um minuto... é a 32"
 * achava a casa 1. A concordância mantém "Um, entrega do iFood" (casa 1) e, logo depois de bloco/apartamento,
 * vale o número ("bloco dois, segundo andar").
 */
const QTD_MASC = /^(?:minut|segund|moment|instant|pacot|pedid|lanch|amigo|servic|volume|produto|document|rapaz|senhor$|moco|menino|presente|kit)/;
const QTD_FEM = /^(?:entreg|encomend|caix|pizz|pessoa|sacol|amiga|visit|carta|coisa|hora|vez|senhora|moca|menina|crianca|correspond|compra|marmit|comida|cesta)/;
function ehQuantidade(p: string, depois: string | undefined, antes: string | undefined): boolean {
  if (PALAVRAS_APTO.has(antes ?? '') || PALAVRAS_BLOCO.has(antes ?? '')) return false;
  return ((p === 'um' || p === 'dois') && QTD_MASC.test(depois ?? '')) || ((p === 'uma' || p === 'duas') && QTD_FEM.test(depois ?? ''));
}

/** Desencontros 12/12 (unidade#0): o algarismo solto ("1 0 6", "bloco B, 1, 0, 6") é lido como a palavra (dígito a dígito). */
const DIGITO_POR_EXTENSO = ['zero', 'um', 'dois', 'tres', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];

/** "bloco a cento e seis" → "bloco a 106"; "dois mil trezentos e quatro" → "2304"; "um zero meia" → "106". Até 9999. */
export function trocarNumerosPorExtenso(texto: string): string {
  // Desencontros 12/12 (unidade#0): o ponto de milhar ("1.201") partia o número em "1 201" e achava o 201.
  const semMilhar = String(texto ?? '').replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1');
  const palavras = separarColadas(
    textoSimples(semMilhar)
      .split(' ')
      .filter(Boolean)
      .map((p) => (/^\d$/.test(p) ? DIGITO_POR_EXTENSO[Number(p)] : p)),
  );
  const certo = (k: number) =>
    k >= 0 && k < palavras.length && (/^\d+$/.test(palavras[k]) || (valorDaPalavra(palavras[k]) !== null && !AMBIGUAS.has(palavras[k])));
  // Revisão 12/12: o "um"/"dois" que FECHA um número não é a quantidade da palavra seguinte — sem a vírgula (o
  // textoSimples tira), "cento e um, pedido" dava 100 e "casa vinte e um, pedido" achava a casa 20. Fecha quando
  // vem depois da ligação com um número que o aceita ("cento e um", "vinte e um") ou é o 3º algarismo dito um a
  // um ("um zero um, pedido"); com 3 algarismos antes ("três zero dois, um minuto") ou um só, é a quantidade.
  const algarismo = (k: number) => certo(k) && classe(palavras[k]) === 'u';
  const fechaNumero = (k: number) =>
    (LIGACOES.has(palavras[k - 1] ?? '') && certo(k - 2) && valorDaPalavra(palavras[k - 2]) !== null && SEGUE[classe(palavras[k - 2])].includes(classe(palavras[k]))) ||
    (algarismo(k - 1) && algarismo(k - 2) && !algarismo(k - 3));
  const ehNumero = (k: number) => {
    if (k >= palavras.length || valorDaPalavra(palavras[k]) === null) return false;
    if (!fechaNumero(k) && ehQuantidade(palavras[k], palavras[k + 1], palavras[k - 1])) return false;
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
  // Desencontros 12/12 (unidade#0): o apartamento de 4 dígitos dito em pares — "doze zero um" (12 01) é o 1201,
  // "dez zero um" o 1001. Só dezena (10 a 99) seguida de "0X", e não logo depois da palavra do bloco ("bloco 12, 01").
  for (let k = 0; k + 1 < saida.length; k++) {
    if (/^[1-9]\d$/.test(saida[k]) && /^0\d$/.test(saida[k + 1]) && !PALAVRAS_BLOCO.has(saida[k - 1] ?? '')) saida.splice(k, 2, saida[k] + saida[k + 1]);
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
  // Desencontros 12/12 (unidade#2): as letras depois do J ("bloco pê", "bloco erre") ficavam cruas ("pe").
  ca: 'k', ka: 'k', ele: 'l', eme: 'm', ene: 'n', pe: 'p', que: 'q', erre: 'r', esse: 's', te: 't', ve: 'v',
  dablio: 'w', xis: 'x', ipsilon: 'y', ze: 'z',
  bee: 'b', cee: 'c', dee: 'd',
};
/**
 * Desencontros 12/12 (unidade#2): nomes de letra que não são outra palavra comum valem ao lado do número também
 * sem "bloco" ("bê 106", "cento e seis bê"). "de", "e", "a", "ele", "esse", "te", "que", "cá" e "zé" ficam de
 * fora (preposição, artigo, pronome, nome): "é de 302" não é o bloco D. Revisão 12/12: "cê" e "vê" também — na
 * fala são o pronome e o verbo ("é o 302, cê consegue chamar", "vê se ele tá") e achavam o bloco C/V em silêncio;
 * depois de "bloco", de "do"/"no", soletradas e na escolha do bloco continuam a letra.
 */
const LETRA_FALADA_SOLTA = new Set(['be', 'efe', 'ge', 'aga', 'jota', 'ka', 'eme', 'ene', 'pe', 'erre', 'xis', 'dablio', 'ipsilon', 'bee', 'cee', 'dee']);
/** "106 do B", "104 no bê", "106 da E": a letra logo depois destas, logo depois do número, é o bloco. */
const ANTES_DA_LETRA = new Set(['do', 'da', 'no', 'na']);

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
  const letraDe = (p: string): string | null =>
    /^[a-z]$/.test(p) ? (ARTIGOS.has(p) && !maiusculas.has(p) ? null : p) : Object.hasOwn(LETRA_FALADA, p) && !ARTIGOS.has(p) ? LETRA_FALADA[p] : null;
  // Desencontros 12/12 (unidade#2): a letra soletrada — "B de bola", "bê de bola" — fica só a letra (certa: vale
  // ao lado do número mesmo sendo um nome de letra que costuma ser outra palavra).
  const t: string[] = [];
  const soletradas = new Set<number>();
  const cru = trocarNumerosPorExtenso(texto).split(' ').filter(Boolean);
  for (let i = 0; i < cru.length; i++) {
    const letra = letraDe(cru[i]);
    if (letra && cru[i + 1] === 'de' && /^[a-z]{3,}$/.test(cru[i + 2] ?? '') && cru[i + 2][0] === letra) {
      soletradas.add(t.length);
      t.push(cru[i]);
      i += 2;
      continue;
    }
    t.push(cru[i]);
  }
  const usados = new Set<number>();
  const preferidos: string[] = [];
  let bloco: string | null = null;
  const numerosNoTexto = t.filter((p) => /\d/.test(p)).length;
  for (let i = 0; i < t.length; i++) {
    // Desencontros 12/12 (unidade#10): "bloco, 106" (a letra comida ou esquecida) — o número de 3+ dígitos, único
    // no texto, é o apartamento, não o bloco: volta o ambíguo e a IA pergunta o bloco ("bloco 2 106" segue igual).
    if (PALAVRAS_BLOCO.has(t[i]) && bloco === null && /^\d{3,}$/.test(t[i + 1] ?? '') && numerosNoTexto === 1) {
      usados.add(i);
      continue;
    }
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
  // Letra solta ao lado do número ("A 106", "106 b"); desencontros 12/12: também o nome da letra ("bê 106",
  // "cento e seis bê", "106 dê" no fim) e a letra antes de "apartamento 106" ("B, apartamento cento e seis").
  t.forEach((p, i) => {
    if (blocoColado || usados.has(i)) return;
    const solta = /^[a-z]$/.test(p) && (!ARTIGOS.has(p) || maiusculas.has(p) || soletradas.has(i));
    const falada = LETRA_FALADA_SOLTA.has(p) || (soletradas.has(i) && Object.hasOwn(LETRA_FALADA, p)) || (p === 'de' && i === t.length - 1 && temDigito(i - 1));
    if (!solta && !falada) return;
    if (temDigito(i - 1) || temDigito(i + 1) || (PALAVRAS_APTO.has(t[i + 1]) && temDigito(i + 2))) blocoColado = solta ? p : LETRA_FALADA[p];
  });
  // Desencontros 12/12 (prompt-x-codigo#5): "106 do A", "106 no B", "cento e seis do bê" — a letra depois de
  // do/da/no/na, logo depois do número, seguida do fim, de um número ou de "apartamento" ("106 do bloco dê" e
  // "do bloco de cima" seguem pela palavra do bloco).
  t.forEach((p, i) => {
    if (blocoColado || usados.has(i) || i < 2 || !ANTES_DA_LETRA.has(t[i - 1]) || !temDigito(i - 2)) return;
    const depois = t[i + 1];
    if (depois !== undefined && !/\d/.test(depois) && !PALAVRAS_APTO.has(depois)) return;
    const letra = /^[a-z]$/.test(p) ? p : Object.hasOwn(LETRA_FALADA, p) ? LETRA_FALADA[p] : null;
    if (letra) blocoColado = letra;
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
  /** Desencontros 12/12 (unidade#5): o bloco dito com a palavra existe no condomínio, mas este portão não o chama. */
  | { tipo: 'outro_portao' }
  | { tipo: 'nao' };

export interface OpcoesUnidade {
  /** Os blocos do condomínio inteiro (a lista de unidades já vem filtrada pelos blocos que o facial chama). */
  blocosDoCondominio?: readonly (string | null)[];
}

/**
 * Desencontros 12/12 (unidade#5): orientação quando o bloco dito existe, mas o portão desta chamada não o chama
 * (estrutura do prédio, nenhum dado de morador). Até 120 caracteres (o corte do serviço de voz).
 */
export const ORIENTACAO_OUTRO_PORTAO = 'Este portão não chama esse bloco: diga que é preciso usar o interfone da entrada desse bloco.';
/**
 * Desencontros 12/12 (unidade#12): na chamada discada para uma unidade, outra unidade dita ("digitei errado, é o
 * 107") existe, mas a chamada é da discada. Até 120 caracteres.
 */
export const ORIENTACAO_OUTRA_UNIDADE = 'Esta chamada é só da unidade discada; para outra, a pessoa deve chamar de novo digitando o número.';

/** Rótulos dos blocos ("Bloco A"), sem repetir e em ordem natural ("Bloco 2" antes de "Bloco 10"). */
function rotulosDosBlocos(aptos: AptoDoCondominio[]): string[] {
  const porChave = new Map<string, string>();
  for (const a of aptos) {
    const k = normalizarBloco(a.bloco);
    if (k && !porChave.has(k)) porChave.set(k, rotuloBloco(a.bloco));
  }
  return [...porChave.values()].sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true, sensitivity: 'base' }));
}

const PREFIXO_DO_BLOCO = /^(?:bloco|bl|blc|torre|edificio|ed|predio|quadra|ala|bloque|block|tower|building)\s+/;
const ROMANOS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'];

/**
 * Desencontros 12/12 (unidade#1): chave do bloco dito e do cadastrado — sem acento ("Ipê" = "ipe"), sem
 * "bloco/torre/edifício/Ed./prédio" e sem zero à esquerda ("Bloco 01" = "1"). O nome composto fica inteiro.
 */
export function chaveDoBloco(bloco: string | null | undefined): string {
  const s = textoSimples(bloco ?? '').replace(PREFIXO_DO_BLOCO, '');
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

/** O mesmo bloco pela chave ou pelo algarismo romano ("Bloco II" = "bloco dois"). */
function mesmoBloco(cadastrado: string | null | undefined, dito: string | null | undefined): boolean {
  const a = chaveDoBloco(cadastrado);
  const b = chaveDoBloco(dito);
  if (!a || !b) return false;
  const romano = (k: string) => (ROMANOS.includes(k) ? String(ROMANOS.indexOf(k) + 1) : k);
  return a === b || romano(a) === romano(b);
}

/** O nome do bloco (duas letras ou mais: "Jacarandá", "Rio de Janeiro") dito no texto, sem a palavra "bloco". */
function blocoNoTexto(bloco: string | null, palavras: string): boolean {
  const k = chaveDoBloco(bloco);
  return /[a-z]{2}/.test(k) && ` ${palavras} `.includes(` ${k} `);
}

/**
 * Os candidatos pelo número dito. Com letra ao lado do número, o número com a letra vem antes ("106 A" é o
 * 106A quando ele existe — desencontros 12/12, unidade#13); aí a letra é do número, não do bloco.
 */
function candidatosPeloNumero(f: UnidadeFalada, aptos: AptoDoCondominio[]): { numero: string; candidatos: AptoDoCondominio[]; letraNoNumero: boolean } | null {
  const letra = f.blocoColado;
  const comLetra = letra ? f.aptos.filter((n) => /^\d+$/.test(n)).map((n) => `${n}${letra}`) : [];
  for (const numero of [...comLetra, ...f.aptos]) {
    const chave = normalizarApto(numero);
    const candidatos = aptos.filter((a) => normalizarApto(a.apto) === chave);
    if (candidatos.length) return { numero, candidatos, letraNoNumero: /[a-z]$/.test(numero) };
  }
  return null;
}

/** O número dito que existe entre as unidades (o que a escolha do bloco reaproveita); null sem ele. */
export function numeroDaUnidade(texto: string, aptos: AptoDoCondominio[]): string | null {
  return candidatosPeloNumero(lerUnidadeFalada(texto), aptos)?.numero ?? null;
}

/** Palavras do começo da resposta à escolha do bloco que não são o bloco ("é o B", "do B", "bloco B"). */
const ANTES_DA_ESCOLHA = new Set(['e', 'o', 'a', 'os', 'as', 'do', 'da', 'no', 'na', 'eh', 'isso', 'sim', ...PALAVRAS_BLOCO]);

/**
 * Ciclos 14/12 (item 1): "bloco A, moço" virava "bloco moco 106" porque o corte das palavras de cortesia também
 * tira o artigo "a". Procura entre as palavras, antes do corte, o bloco (letra, nome da letra ou chave) que existe
 * entre as unidades do número: vale o que vem depois de bloco/letra, ou a única letra que não é artigo solto
 * (a, o, e), sempre antes de "de <palavra>" ("B de bola"). Sem um único bloco certo, devolve null.
 */
function blocoEscolhidoNoTexto(palavras: string[], numero: string, aptos: readonly AptoDoCondominio[]): string | null {
  const chaveNumero = normalizarApto(numero);
  const existentes = new Set(aptos.filter((a) => normalizarApto(a.apto) === chaveNumero).map((a) => chaveDoBloco(a.bloco)));
  if (!existentes.size) return null;
  const corte = palavras.indexOf('de', 1);
  const ate = corte > 0 ? palavras.slice(0, corte) : palavras;
  const chaveDe = (p: string | undefined): string | null => {
    if (!p) return null;
    const k = Object.hasOwn(LETRA_FALADA, p) ? LETRA_FALADA[p] : p;
    return existentes.has(k) ? k : null;
  };
  for (let i = 0; i < ate.length - 1; i++) {
    if (ate[i] === 'bloco' || ate[i] === 'letra') {
      const k = chaveDe(ate[i + 1]);
      if (k) return k;
    }
  }
  const soltas = new Set(ate.filter((p) => !ARTIGOS.has(p)).map(chaveDe).filter((k): k is string => !!k));
  return soltas.size === 1 ? [...soltas][0] : null;
}

/**
 * Desencontros 12/12 (unidade#2, prompt-x-codigo#5): a resposta à escolha do bloco vem sem o número ("B", "o bê",
 * "bloco B", "B de bola", "Jacarandá", "o dois" com os blocos 01 e 02) e voltava "não achada" — junta o número da
 * consulta anterior da chamada ("bloco b 106"). Com o número da unidade no texto (um que não é só um bloco do
 * condomínio), ou sem número anterior, o texto fica como veio.
 */
export function comNumeroAnterior(texto: string, numero: string | null | undefined, aptos: readonly AptoDoCondominio[] = []): string {
  if (!numero) return texto;
  const ditos = lerUnidadeFalada(texto).aptos;
  const soBloco = ditos.length > 0 && ditos.every((n) => /^\d{1,2}$/.test(n) && aptos.some((a) => mesmoBloco(a.bloco, n)));
  if (ditos.length && !soBloco) return texto;
  const palavras = textoSimples(texto).split(' ').filter(Boolean);
  const escolhido = blocoEscolhidoNoTexto(palavras, numero, aptos);
  if (escolhido) return `bloco ${escolhido} ${numero}`;
  while (palavras.length > 1 && ANTES_DA_ESCOLHA.has(palavras[0])) palavras.shift();
  return palavras.length ? `bloco ${palavras.join(' ')} ${numero}` : texto;
}

/** Procura a unidade dita entre as do condomínio (já filtradas pelos blocos que o facial atende). */
export function acharUnidade(texto: string, aptos: AptoDoCondominio[], opcoes: OpcoesUnidade = {}): UnidadeAchada {
  const f = lerUnidadeFalada(texto);
  // Desencontros 12/12 (unidade#5): o bloco dito com a palavra, que existe no condomínio e o portão não chama, é
  // dito à IA — antes a unidade do mesmo número no bloco do portão era achada em silêncio.
  const blocosDoCondominio = opcoes.blocosDoCondominio ?? aptos.map((a) => a.bloco);
  const servido = !!f.bloco && aptos.some((a) => mesmoBloco(a.bloco, f.bloco));
  if (f.bloco && !servido && blocosDoCondominio.some((b) => mesmoBloco(b, f.bloco))) return { tipo: 'outro_portao' };
  const achados = candidatosPeloNumero(f, aptos);
  if (!achados) return { tipo: 'nao' };
  const ordenados = [...achados.candidatos].sort((x, y) => x.id - y.id);

  if (f.bloco) {
    const doBloco = ordenados.filter((a) => mesmoBloco(a.bloco, f.bloco));
    if (doBloco.length) return { tipo: 'achou', apto: doBloco[0] };
  }
  // Desencontros 12/12 (unidade#1): o nome do bloco dito sem a palavra, ou com mais de uma palavra ("o 106 do
  // Jacarandá", "torre São Paulo"). Só quando um bloco só dos candidatos aparece.
  const palavras = trocarNumerosPorExtenso(texto);
  const peloNome = ordenados.filter((a) => blocoNoTexto(a.bloco, palavras));
  if (peloNome.length && peloNome.every((a) => chaveDoBloco(a.bloco) === chaveDoBloco(peloNome[0].bloco))) return { tipo: 'achou', apto: peloNome[0] };
  if (f.blocoColado && !achados.letraNoNumero) {
    const doBloco = ordenados.filter((a) => mesmoBloco(a.bloco, f.blocoColado));
    if (doBloco.length) return { tipo: 'achou', apto: doBloco[0] };
  }
  const rotulos = rotulosDosBlocos(ordenados);
  // Desencontros 12/12 (unidade#5): o bloco dito com a palavra existe (e o portão chama), mas não tem o número —
  // a IA pergunta o bloco com as opções que têm, em vez de a unidade de outro bloco ser achada em silêncio.
  if (servido && rotulos.length) return { tipo: 'ambiguo', blocos: rotulos };
  const blocos = new Set(ordenados.map((a) => normalizarBloco(a.bloco)));
  // Um bloco só (ou condomínio sem blocos): é essa unidade, mesmo que a letra dita não feche (leva 2,
  // G: a letra é a parte que o reconhecimento de fala mais erra; a IA confirma pelo rótulo). Desencontros
  // 12/12: vale para a letra solta e para o bloco dito que não existe no condomínio.
  if (blocos.size === 1) return { tipo: 'achou', apto: ordenados[0] };
  return rotulos.length ? { tipo: 'ambiguo', blocos: rotulos } : { tipo: 'nao' };
}
