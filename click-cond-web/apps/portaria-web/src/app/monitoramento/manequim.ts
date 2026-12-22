import { Ponto } from './cena';
import { Esqueleto, JUNTA } from './esqueleto';

/** Comprimento de cada osso do manequim, em metros, para um adulto de 1,74 m. */
export const OSSOS = {
  tronco: 0.49, ombros: 0.35, quadris: 0.19, pescoco: 0.235, braco: 0.275, antebraco: 0.245, mao: 0.09, polegar: 0.062, coxa: 0.42, canela: 0.4, pe: 0.16,
} as const;
/** Do tornozelo ao chão. */
const SOLA_M = 0.075;
/** Tornozelo lido abaixo disto: a pessoa está com o pé no chão. */
const PE_NO_CHAO_M = 0.2;
const AJUSTE_MAX_M = 0.16;
const ESCALA = [0.55, 1.2];

const mais = (a: Ponto, b: Ponto, k = 1): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const rumo = (de: Ponto, ate: Ponto, senao: Ponto): Ponto => {
  const d = mais(ate, de, -1);
  const t = Math.hypot(...d);
  return t > 1e-3 ? (d.map((v) => v / t) as Ponto) : senao;
};
const meio = (a: Ponto, b: Ponto): Ponto => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

export const escalaDoManequim = (e: Pick<Esqueleto, 'escala'>) => Math.min(ESCALA[1], Math.max(ESCALA[0], e.escala));

/**
 * Põe o manequim na pose da pessoa. Da leitura vem só a direção de cada osso; o comprimento é sempre o do manequim, e
 * por isso ele nunca estica, encolhe nem afina quando a câmera erra a profundidade. Preso pelos ombros, que é o que as
 * câmeras mais veem, e com o pé no chão quando o da pessoa está.
 */
export function posar(esqueleto: Pick<Esqueleto, 'juntas' | 'escala'>): Ponto[] {
  const { juntas: q } = esqueleto;
  const e = escalaDoManequim(esqueleto);
  const r = q.map((j) => [...j] as Ponto);
  const J = JUNTA;
  const om = meio(q[J.ombro], q[J.ombro + 1]);
  const sobe = rumo(meio(q[J.quadril], q[J.quadril + 1]), om, [0, 1, 0]);
  const lado = rumo(q[J.ombro], q[J.ombro + 1], [0, 0, 1]);
  const ladoQuadril = rumo([0, 0, 0], mais(rumo(q[J.quadril], q[J.quadril + 1], lado), lado), lado);
  const bacia = mais(om, sobe, -OSSOS.tronco * e);

  r[J.cabeca] = mais(om, rumo(om, q[J.cabeca], sobe), OSSOS.pescoco * e);
  for (const j of [J.nariz, J.topo]) r[j] = mais(r[J.cabeca], rumo(q[J.cabeca], q[j], sobe), 0.12 * e);
  for (const s of [0, 1]) {
    const sinal = s ? 0.5 : -0.5;
    r[J.ombro + s] = mais(om, lado, sinal * OSSOS.ombros * e);
    r[J.quadril + s] = mais(bacia, ladoQuadril, sinal * OSSOS.quadris * e);
    const osso = (de: number, ate: number, tamanho: number) => (r[ate + s] = mais(r[de + s], rumo(q[de + s], q[ate + s], [0, -1, 0]), tamanho * e));
    osso(J.ombro, J.cotovelo, OSSOS.braco);
    osso(J.cotovelo, J.punho, OSSOS.antebraco);
    osso(J.punho, J.mao, OSSOS.mao);
    osso(J.punho, J.polegar, OSSOS.polegar);
    osso(J.quadril, J.joelho, OSSOS.coxa);
    osso(J.joelho, J.tornozelo, OSSOS.canela);
    osso(J.tornozelo, J.pe, OSSOS.pe);
  }

  const baixo = (js: Ponto[]) => Math.min(js[J.tornozelo][1], js[J.tornozelo + 1][1]);
  const falta = SOLA_M * e - baixo(r);
  // No chão, encosta a sola; no ar (deitado, pé na cadeira), só não deixa furar o piso.
  const ajuste = baixo(q) < PE_NO_CHAO_M ? Math.min(AJUSTE_MAX_M, Math.max(-AJUSTE_MAX_M, falta)) : Math.max(0, falta);
  return r.map((j) => [j[0], j[1] + ajuste, j[2]]);
}
