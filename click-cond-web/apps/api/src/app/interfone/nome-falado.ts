import { textoSimples } from './unidade-falada';

/** Palavras que não contam no "primeiro e último nome". */
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
/**
 * Sobrenome com pelo menos isto de letras (normalizado, nos dois) e a mesma primeira letra aceita
 * uma letra de diferença (revisão I2: Souza×Sousa, Santos×Santo e Ferreira×Pereira não batem).
 */
const SOBRENOME_TOLERANTE_MIN = 6;

/**
 * Grafia de fala: a IA escreve o que ouviu ("ruffini", "pereyra", "phillips"). ph→f, y→i, w→v e
 * letras repetidas juntas (ff→f, ll→l, ss→s…). Não inventa trocas de som (k→c, s→z ficam).
 */
function grafiaDeFala(palavra: string): string {
  return palavra.replace(/ph/g, 'f').replace(/y/g, 'i').replace(/w/g, 'v').replace(/([a-z])\1+/g, '$1');
}

/** Palavras do nome que contam, já normalizadas (sem acento, sem partículas, sem números). */
function palavrasDoNome(nome: string): string[] {
  return textoSimples(nome)
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p) && !/\d/.test(p))
    .map(grafiaDeFala);
}

/** "Carlos Eduardo de Souza" → "carlos souza" (sem acento, grafia de fala, primeiro e último nome). */
export function chaveDoNome(nome: string): string {
  const palavras = palavrasDoNome(nome);
  if (!palavras.length) return '';
  return palavras.length === 1 ? palavras[0] : `${palavras[0]} ${palavras[palavras.length - 1]}`;
}

/** Distância de edição (inserção, remoção, troca), parando cedo acima de `teto`. */
function distancia(a: string, b: string, teto: number): number {
  if (Math.abs(a.length - b.length) > teto) return teto + 1;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j++) {
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      menor = Math.min(menor, atual[j]);
    }
    if (menor > teto) return teto + 1;
    anterior = atual;
  }
  return anterior[b.length];
}

/**
 * O nome dito é o mesmo do cadastro? Primeiro nome com a mesma chave E último nome com a mesma
 * chave — ou a uma letra de distância quando os dois têm 6 letras ou mais e a mesma inicial ("rufino" × "rufini").
 * Nome de uma palavra só bate com nome de uma palavra só. Vazio nunca bate.
 */
export function nomesBatem(a: string, b: string): boolean {
  const x = chaveDoNome(a).split(' ').filter(Boolean);
  const y = chaveDoNome(b).split(' ').filter(Boolean);
  if (!x.length || x.length !== y.length || x[0] !== y[0]) return false;
  if (x.length === 1) return true;
  const [ux, uy] = [x[1], y[1]];
  if (ux === uy) return true;
  return sobrenomesParecidos(ux, uy);
}

/** Uma letra de diferença, só com 6+ letras nos dois e a mesma primeira letra (I2). */
function sobrenomesParecidos(a: string, b: string): boolean {
  if (a === b) return true;
  return Math.min(a.length, b.length) >= SOBRENOME_TOLERANTE_MIN && a[0] === b[0] && distancia(a, b, 1) <= 1;
}

/** Só o primeiro nome, com a mesma chave (sem acento, grafia de fala). Vazio nunca bate. */
export function primeirosNomesBatem(a: string, b: string): boolean {
  const x = palavrasDoNome(a)[0];
  return !!x && x === palavrasDoNome(b)[0];
}
