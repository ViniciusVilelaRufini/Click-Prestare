import { Ponto } from './cena';

export const mais = (a: Ponto, b: Ponto, k = 1): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const entre = (a: Ponto, b: Ponto, k: number): Ponto => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const escalar = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const tam = (a: Ponto) => Math.hypot(a[0], a[1], a[2]);
export const unidade = (a: Ponto, senao: Ponto): Ponto => {
  const t = tam(a);
  return t > 1e-4 ? [a[0] / t, a[1] / t, a[2] / t] : senao;
};
/** Vai de 0 a 1 entre `a` e `b`, sem canto. */
export const suave = (x: number, a = 0, b = 1) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const limitar = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
/** Quanto falta andar num quadro de `dt` segundos para chegar aos poucos, em uns `tempo` segundos. */
export const rumoA = (dt: number, tempo: number) => 1 - Math.exp(-dt / tempo);
