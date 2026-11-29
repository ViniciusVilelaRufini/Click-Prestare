/**
 * Leva 3, R4: nome de aplicativo ou empresa de entrega como o reconhecimento de voz escreveu
 * ("happy" → Rappi, "ifud" / "ai fude" → iFood, "mercado livri" → Mercado Livre) volta ao nome
 * conhecido. Vale para a `empresa` do pedido e para o `motivo` da entrega (o nome é trocado no lugar,
 * o resto da frase fica). Sem nome conhecido por perto, fica o que foi dito.
 *
 * Comparação por uma chave fonética leve (sem acento, y→i, ph→f, ch/sh→x, h mudo fora, o→u,
 * letra dobrada simples, e final→i) e distância de edição com tolerância pelo tamanho: chave de até
 * 4 letras só exata, de 5 a 7 até 1 edição, de 8 ou mais até 2. Assim "correio" vira Correios, mas
 * "Correia" (sobrenome) e "rapaz" ficam como vieram. Função pura: o visitante sintético a usa gerada.
 */

/** Nome conhecido → como ele pode ser falado (o próprio nome entra sempre). */
const EMPRESAS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['iFood', ['ai food', 'i food']],
  ['Rappi', ['happy', 'hapi']],
  ['Mercado Livre', []],
  ['Amazon', []],
  ['Shopee', []],
  ['Magalu', ['magazine luiza']],
  ['Americanas', []],
  ['Correios', []],
  ['Loggi', []],
  ['Uber', []],
  ['99', ['noventa e nove']],
  ['Zé Delivery', []],
  ['Aiqfome', ['aiq fome']],
  ['Lalamove', []],
  ['Shein', []],
  ['AliExpress', ['ali express']],
  ['Jadlog', ['jadlogue']],
  ['Total Express', []],
];

/** Janela de até 3 palavras ("noventa e nove", "magazine luiza", "total express"). */
const MAX_PALAVRAS = 3;
/** Palavra de ligação não começa nem termina a janela ("do mercado livri" → "do" + Mercado Livre). */
const LIGACAO = new Set(['a', 'o', 'as', 'os', 'de', 'do', 'da', 'dos', 'das', 'e', 'no', 'na', 'em', 'para', 'pra', 'pro', 'um', 'uma', 'com']);

function semAcento(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Chave fonética de uma palavra (só letras e algarismos). */
function chavePalavra(palavra: string): string {
  let p = semAcento(palavra.toLowerCase()).replace(/[^a-z0-9]/g, '');
  if (!p) return '';
  p = p
    .replace(/ph/g, 'f')
    .replace(/[cs]h/g, 'x')
    .replace(/h/g, '')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/o/g, 'u')
    .replace(/(.)\1+/g, '$1')
    .replace(/e$/, 'i');
  return p;
}

const chave = (texto: string): string => texto.split(/\s+/).map(chavePalavra).join('');

function tolerancia(tamanho: number): number {
  if (tamanho <= 4) return 0;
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
);

/** O nome conhecido mais perto da chave, dentro da tolerância; null se nenhum. */
function conhecida(k: string): string | null {
  if (!k) return null;
  let melhor: { nome: string; d: number } | null = null;
  for (const c of CHAVES) {
    const teto = tolerancia(Math.min(k.length, c.chave.length));
    const d = distancia(k, c.chave, teto);
    if (d <= teto && (!melhor || d < melhor.d)) melhor = { nome: c.nome, d };
  }
  return melhor?.nome ?? null;
}

/** Pontuação colada no fim da última palavra da janela fica depois do nome trocado. */
const pontuacaoFinal = (palavra: string): string => /[^\p{L}\p{N}]*$/u.exec(palavra)?.[0] ?? '';

/** A empresa (ou o motivo da entrega) com os nomes conhecidos no lugar dos ouvidos errado. */
export function empresaFalada(texto: string): string;
export function empresaFalada(texto: string | null): string | null;
export function empresaFalada(texto: string | null): string | null {
  if (texto == null) return null;
  const palavras = texto.trim().split(/\s+/).filter(Boolean);
  if (!palavras.length) return texto;
  const saida: string[] = [];
  let i = 0;
  let trocou = false;
  while (i < palavras.length) {
    let achou: { nome: string; n: number } | null = null;
    for (let n = Math.min(MAX_PALAVRAS, palavras.length - i); n >= 1; n -= 1) {
      const janela = palavras.slice(i, i + n);
      const borda = (p: string) => LIGACAO.has(semAcento(p.toLowerCase()).replace(/[^a-z0-9]/g, ''));
      if (borda(janela[0]) || borda(janela[n - 1])) continue;
      const nome = conhecida(chave(palavras.slice(i, i + n).join(' ')));
      if (nome) {
        achou = { nome, n };
        break;
      }
    }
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
