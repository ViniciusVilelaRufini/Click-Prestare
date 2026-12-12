/**
 * Leva 3, R4: nome de aplicativo ou empresa de entrega como o reconhecimento de voz escreveu
 * ("happy" → Rappi, "ifud" / "ai fude" → iFood, "mercado livri" → Mercado Livre) volta ao nome
 * conhecido. Quem chama aplica só na entrega (empresa e motivo do pedido da IA); o nome é trocado no
 * lugar e o resto da frase fica. Sem nome conhecido por perto, fica o que foi dito.
 *
 * Comparação por uma chave fonética leve (sem acento, y→i, ph→f, ch/sh→x, h mudo fora, o→u,
 * letra dobrada simples, e final→i) e distância de edição com tolerância pelo tamanho da chave do
 * nome conhecido: até 6 letras só igual ("Magali" não é Magalu), 7 até 1 edição, 8 ou mais até 2.
 * Assim "correio" vira Correios, mas "Correia" (sobrenome) e "rapaz" ficam como vieram.
 * Revisão r1: chave de 3 letras ou menos nunca compara ("apê" virava Rappi pela chave "api" de
 * "happy"); a Rappi só vale pela palavra inteira ("happy", "rapi", "rappi").
 * Função pura: o visitante sintético a usa gerada (npm run sintetico:preparar no voz).
 */

/** Nome conhecido → como ele pode ser falado (o próprio nome entra sempre). */
const EMPRESAS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['iFood', ['ai food', 'i food', 'ai fude']],
  ['Mercado Livre', []],
  ['Amazon', []],
  ['Shopee', []],
  ['Magalu', ['magazine luiza']],
  ['Americanas', []],
  ['Correios', []],
  ['Loggi', []],
  ['Uber', []],
  ['99', ['noventa e nove']],
  // Desencontros 12/12: antes do Zé, para o casamento mais longo vencer ("delivery mach" → Delivery Much).
  ['Delivery Much', []],
  ['James Delivery', []],
  ['Zé Delivery', []],
  ['Aiqfome', ['aiq fome']],
  ['Lalamove', []],
  ['Shein', []],
  ['AliExpress', ['ali express']],
  ['Jadlog', ['jadlogue']],
  ['Total Express', []],
];

/**
 * Palavras inteiras (sem acento, sem caixa, sem pontuação) que viram o nome sem chave fonética.
 * Desencontros 12/12 (verificação motivo-tipo#10): Keeta ouvido "Kita"/"Quita" e Rappi ouvido "Rappy"
 * só pela palavra inteira — pela chave fonética, a janela "que tá" (chave "quita") virava Keeta.
 */
const PALAVRAS_EXATAS: ReadonlyMap<string, string> = new Map([
  ['happy', 'Rappi'],
  ['rapi', 'Rappi'],
  ['rappi', 'Rappi'],
  ['rappy', 'Rappi'],
  ['rapy', 'Rappi'],
  ['keeta', 'Keeta'],
  ['kita', 'Keeta'],
  ['keta', 'Keeta'],
  ['kitta', 'Keeta'],
  ['quita', 'Keeta'],
]);

/**
 * Frases inteiras (as palavras juntas, sem acento e sem pontuação) sem tolerância: "aí que fome" é o
 * Aiqfome, mas "aí que foi" e "ai que fofo" ficariam a 2 edições pela chave fonética.
 */
const FRASES_EXATAS: ReadonlyMap<string, string> = new Map([['aiquefome', 'Aiqfome']]);

/** Chave fonética de 3 letras ou menos casa com palavra comum: fica de fora da comparação. */
const CHAVE_MINIMA = 4;
/** Janela de até 3 palavras ("noventa e nove", "magazine luiza", "total express"). */
const MAX_PALAVRAS = 3;
/** Palavra de ligação não começa nem termina a janela ("do mercado livri" → "do" + Mercado Livre). */
const LIGACAO = new Set(['a', 'o', 'as', 'os', 'de', 'do', 'da', 'dos', 'das', 'e', 'no', 'na', 'em', 'para', 'pra', 'pro', 'um', 'uma', 'com']);

function semAcento(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Só letras e algarismos, sem acento e sem caixa. */
const simples = (palavra: string): string => semAcento(palavra.toLowerCase()).replace(/[^a-z0-9]/g, '');

/** Chave fonética de uma palavra. */
function chavePalavra(palavra: string): string {
  const p = simples(palavra);
  if (!p) return '';
  return p
    .replace(/ph/g, 'f')
    .replace(/[cs]h/g, 'x')
    .replace(/h/g, '')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/o/g, 'u')
    .replace(/(.)\1+/g, '$1')
    .replace(/e$/, 'i');
}

const chave = (texto: string): string => texto.split(/\s+/).map(chavePalavra).join('');

/** Tolerância pelo tamanho da chave do nome conhecido. */
function tolerancia(tamanho: number): number {
  if (tamanho <= 6) return 0;
  if (tamanho <= 7) return 1;
  return 2;
}

/** Distância de edição (Levenshtein), com corte: devolve `teto + 1` quando passa do teto. */
function distancia(a: string, b: string, teto: number): number {
  if (Math.abs(a.length - b.length) > teto) return teto + 1;
  let ant = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      menor = Math.min(menor, cur[j]);
    }
    if (menor > teto) return teto + 1;
    ant = cur;
  }
  return ant[b.length];
}

const CHAVES: ReadonlyArray<{ nome: string; chave: string }> = EMPRESAS.flatMap(([nome, falas]) =>
  [nome, ...falas].map((f) => ({ nome, chave: chave(f) })),
).filter((c) => c.chave.length >= CHAVE_MINIMA);

/** O nome conhecido mais perto da chave, dentro da tolerância; null se nenhum. */
function conhecida(k: string): string | null {
  if (k.length < CHAVE_MINIMA) return null;
  let melhor: { nome: string; d: number } | null = null;
  for (const c of CHAVES) {
    const teto = tolerancia(c.chave.length);
    const d = distancia(k, c.chave, teto);
    if (d <= teto && (!melhor || d < melhor.d)) melhor = { nome: c.nome, d };
  }
  return melhor?.nome ?? null;
}

/** Pontuação colada no fim da última palavra da janela fica depois do nome trocado. */
const pontuacaoFinal = (palavra: string): string => /[^\p{L}\p{N}]*$/u.exec(palavra)?.[0] ?? '';

/** O nome conhecido que começa na palavra `i` e quantas palavras ele ocupa; null se nenhum. */
function nomeEm(palavras: string[], i: number): { nome: string; n: number } | null {
  const exata = PALAVRAS_EXATAS.get(simples(palavras[i]));
  if (exata) return { nome: exata, n: 1 };
  for (let n = Math.min(MAX_PALAVRAS, palavras.length - i); n >= 2; n -= 1) {
    const frase = FRASES_EXATAS.get(palavras.slice(i, i + n).map(simples).join(''));
    if (frase) return { nome: frase, n };
  }
  for (let n = Math.min(MAX_PALAVRAS, palavras.length - i); n >= 1; n -= 1) {
    const janela = palavras.slice(i, i + n);
    if (LIGACAO.has(simples(janela[0])) || LIGACAO.has(simples(janela[n - 1]))) continue;
    const nome = conhecida(chave(janela.join(' ')));
    // Desencontros 12/12 (verificação motivo-tipo#2): "delivery" sozinho (ou "sou/tô/só delivery") ficava a 2
    // edições de "Zé Delivery" e virava ele no motivo e na empresa. O Zé só com o Zé dito.
    if (nome === 'Zé Delivery' && !/^z(e|$)/.test(simples(janela[0]))) continue;
    if (nome) return { nome, n };
  }
  return null;
}

/** A empresa (ou o motivo da entrega) com os nomes conhecidos no lugar dos ouvidos errado. */
export function empresaFalada(texto: string): string;
export function empresaFalada(texto: string | null): string | null;
export function empresaFalada(texto: string | null): string | null {
  if (texto == null) return null;
  const palavras = texto.trim().split(/\s+/).filter(Boolean);
  if (!palavras.length) return texto;
  const saida: string[] = [];
  let trocou = false;
  for (let i = 0; i < palavras.length;) {
    const achou = nomeEm(palavras, i);
    if (achou) {
      saida.push(achou.nome + pontuacaoFinal(palavras[i + achou.n - 1]));
      i += achou.n;
      trocou = true;
    } else {
      saida.push(palavras[i]);
      i += 1;
    }
  }
  return trocou ? saida.join(' ') : texto;
}
