import type { PontoCorpo } from './corpo';
import { limitar, suave, tam, mais } from './vetor';

/** Gesto da mão. `dobra`: 0 = dedos esticados, 1 = punho fechado. `aponta`: 1 = só o indicador esticado. */
export interface Mao {
  dobra: number;
  aponta: number;
}

/** Na dúvida, a mão fica assim: solta, meio dobrada. */
export const MAO_RELAXADA: Mao = { dobra: 0.34, aponta: 0 };
const CERTEZA = 0.7;

/**
 * Lê o gesto pelos poucos pontos de mão que o detector dá (punho, indicador, mindinho e polegar), medidos contra o
 * antebraço. Só sai do relaxado quando os pontos não deixam dúvida.
 */
export function lerMao(pontos: PontoCorpo[], s: number): Mao {
  const [cotovelo, punho, mindinho, indicador, polegar] = [13, 15, 17, 19, 21].map((i) => pontos[i + s]);
  if (![cotovelo, punho, mindinho, indicador, polegar].every((p) => p && p.visivel >= CERTEZA && p.x > 0.01 && p.x < 0.99 && p.y > 0.01 && p.y < 0.99)) return MAO_RELAXADA;
  const antebraco = tam(mais(punho.m, cotovelo.m, -1));
  if (antebraco < 0.12) return MAO_RELAXADA; // de ponta para a câmera: não dá para medir
  const medida = (a: PontoCorpo, b: PontoCorpo) => tam(mais(a.m, b.m, -1)) / antebraco;
  const [ind, min, palma, pol] = [medida(indicador, punho), medida(mindinho, punho), medida(indicador, mindinho), medida(polegar, indicador)];
  const aponta = suave(ind - min, 0.13, 0.2) * suave(ind, 0.4, 0.46);
  const fecha = (1 - suave(Math.max(ind, min), 0.24, 0.29)) * (1 - aponta);
  const abre = suave(min, 0.4, 0.44) * suave(ind, 0.43, 0.47) * suave(palma + pol, 0.36, 0.46) * (1 - aponta);
  return { dobra: limitar(MAO_RELAXADA.dobra + (1 - MAO_RELAXADA.dobra) * Math.max(fecha, aponta) - (MAO_RELAXADA.dobra - 0.04) * abre, 0, 1), aponta };
}
