import { textoSimples } from './unidade-falada';

/** Palavras que não contam no "primeiro e último nome". */
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** "Carlos Eduardo de Souza" → "carlos souza" (sem acento, primeiro e último nome). */
export function chaveDoNome(nome: string): string {
  const palavras = textoSimples(nome)
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p) && !/\d/.test(p));
  if (!palavras.length) return '';
  return palavras.length === 1 ? palavras[0] : `${palavras[0]} ${palavras[palavras.length - 1]}`;
}

/** O nome dito é o mesmo do cadastro? (primeiro e último nome, sem acento; vazio nunca bate) */
export function nomesBatem(a: string, b: string): boolean {
  const x = chaveDoNome(a);
  return !!x && x === chaveDoNome(b);
}
