import type { PontoCorpo } from './corpo';
import { limitar, mais, tam } from './vetor';

/** Largura da pessoa em relação ao boneco médio: 1 = igual. */
export interface Porte {
  ombros: number;
  quadris: number;
}

export const PORTE_MEDIO: Porte = { ombros: 1, quadris: 1 };
/** Largura sobre a altura do tronco numa pessoa média, como o detector as mede. */
const [OMBROS, QUADRIS] = [0.73, 0.41];
const FAIXA_OMBROS = [0.9, 1.12];
const FAIXA_QUADRIS = [0.92, 1.14];
/** Uma leitura só quase não muda o porte: ninguém engorda de um quadro para o outro. */
const PESO = 0.04;

/** Só mede de frente ou de costas e com ombros e quadris à vista: de lado, a largura é um palpite. */
export function lerPorte(pontos: PontoCorpo[]): Porte | null {
  const [oe, od, qe, qd] = [11, 12, 23, 24].map((i) => pontos[i]);
  if (![oe, od, qe, qd].every((p) => p && p.visivel >= 0.7 && p.y > 0.01 && p.y < 0.95)) return null;
  const [ombros, quadris] = [mais(od.m, oe.m, -1), mais(qd.m, qe.m, -1)];
  const tronco = tam(mais(mais(oe.m, od.m), mais(qe.m, qd.m), -1)) / 2;
  if (tronco < 0.3 || Math.abs(ombros[2]) > 0.4 * tam(ombros)) return null;
  return {
    ombros: limitar(tam(ombros) / tronco / OMBROS, FAIXA_OMBROS[0], FAIXA_OMBROS[1]),
    quadris: limitar(tam(quadris) / tronco / QUADRIS, FAIXA_QUADRIS[0], FAIXA_QUADRIS[1]),
  };
}

export function juntarPorte(antes: Porte | undefined, novo: Porte | null | undefined): Porte | undefined {
  if (!novo) return antes;
  const a = antes ?? PORTE_MEDIO;
  return { ombros: a.ombros + (novo.ombros - a.ombros) * PESO, quadris: a.quadris + (novo.quadris - a.quadris) * PESO };
}
