import { Ponto, cruz } from './cena';
import { Esqueleto, JUNTA } from './esqueleto';
import { desvio, dobrar, limitarBracos, limitarCabeca } from './limites';
import { PORTE_MEDIO } from './porte';
import { entre, escalar, limitar, mais, suave, tam, unidade } from './vetor';

/** Comprimento de cada osso do manequim, em metros, para um adulto de 1,74 m. */
export const OSSOS = {
  tronco: 0.49, ombros: 0.35, quadris: 0.19, pescoco: 0.215, braco: 0.275, antebraco: 0.245, mao: 0.09, polegar: 0.062, coxa: 0.42, canela: 0.4, pe: 0.16,
} as const;
/** Do tornozelo ao chão. */
export const SOLA_M = 0.075;
/** Tornozelo lido abaixo disto: a pessoa está com o pé no chão. */
const PE_NO_CHAO_M = 0.2;
const AJUSTE_MAX_M = 0.16;
const ESCALA = [0.55, 1.2];
/** Com o pé apoiado, quanto a ponta (a junta) fica abaixo do tornozelo. */
export const PONTA_M = 0.047;

const rumo = (de: Ponto, ate: Ponto, senao: Ponto) => unidade(mais(ate, de, -1), senao);
const meio = (a: Ponto, b: Ponto) => entre(a, b, 0.5);

export const escalaDoManequim = (e: Pick<Esqueleto, 'escala'>) => limitar(e.escala, ESCALA[0], ESCALA[1]);

/**
 * Põe o manequim na pose da pessoa. Da leitura vem só a direção de cada osso; o comprimento é sempre o do manequim, e
 * por isso ele nunca estica, encolhe nem afina quando a câmera erra a profundidade. Preso pelos ombros, que é o que as
 * câmeras mais veem, e com o pé no chão quando o da pessoa está. Mão perto do corpo vai para o mesmo lugar do corpo
 * (cintura, rosto, outra mão), e nenhuma junta passa do limite de uma pessoa.
 */
export function posar(esqueleto: Pick<Esqueleto, 'juntas' | 'escala' | 'porte'> & { visto?: number[] }): Ponto[] {
  const { juntas: q, porte = PORTE_MEDIO } = esqueleto;
  const e = escalaDoManequim(esqueleto);
  const r = q.map((j) => [...j] as Ponto);
  const J = JUNTA;
  const om = meio(q[J.ombro], q[J.ombro + 1]);
  const quadril = meio(q[J.quadril], q[J.quadril + 1]);
  const sobe = rumo(quadril, om, [0, 1, 0]);
  const lado = rumo(q[J.ombro], q[J.ombro + 1], [0, 0, 1]);
  const ladoQuadril = rumo([0, 0, 0], mais(rumo(q[J.quadril], q[J.quadril + 1], lado), lado), lado);
  const bacia = mais(om, sobe, -OSSOS.tronco * e);

  r[J.cabeca] = mais(om, rumo(om, q[J.cabeca], sobe), OSSOS.pescoco * e);
  for (const j of [J.nariz, J.topo]) r[j] = mais(r[J.cabeca], rumo(q[J.cabeca], q[j], sobe), 0.12 * e);
  const igual = limitar((OSSOS.tronco * e) / Math.max(0.1, tam(mais(om, quadril, -1))), 0.8, 1.25);
  for (const s of [0, 1]) {
    const sinal = s ? 0.5 : -0.5;
    r[J.ombro + s] = mais(om, lado, sinal * OSSOS.ombros * porte.ombros * e);
    r[J.quadril + s] = mais(bacia, ladoQuadril, sinal * OSSOS.quadris * porte.quadris * e);
    const osso = (de: number, ate: number, tamanho: number) => (r[ate + s] = mais(r[de + s], rumo(q[de + s], q[ate + s], [0, -1, 0]), tamanho * e));
    osso(J.ombro, J.cotovelo, OSSOS.braco);
    osso(J.cotovelo, J.punho, OSSOS.antebraco);
    const punho = q[J.punho + s];
    const doPeito = mais(punho, om, -1);
    const y = escalar(doPeito, sobe);
    const noPeito = 1 - suave(tam(mais(doPeito, sobe, -y)) / e, 0.22, 0.4);
    const noRosto = 1 - suave(tam(mais(punho, q[J.cabeca], -1)) / e, 0.22, 0.36);
    // Braço esticado não se apoia em nada: vale a direção.
    const estica = tam(mais(punho, q[J.ombro + s], -1)) / Math.max(0.05, tam(mais(q[J.cotovelo + s], q[J.ombro + s], -1)) + tam(mais(punho, q[J.cotovelo + s], -1)));
    const toca = Math.max(noPeito, noRosto) * (1 - suave(estica, 0.88, 0.96));
    if (toca > 0) {
      const lugar = entre(mais(om, doPeito, igual), mais(r[J.cabeca], mais(punho, q[J.cabeca], -1), igual), noRosto / (noRosto + noPeito));
      const novo = dobrar(r[J.ombro + s], entre(r[J.punho + s], lugar, toca), OSSOS.braco * e, OSSOS.antebraco * e, desvio(r[J.ombro + s], r[J.cotovelo + s], r[J.punho + s]));
      [r[J.cotovelo + s], r[J.punho + s]] = [novo.meio, novo.ponta];
    }
    osso(J.punho, J.mao, OSSOS.mao);
    osso(J.punho, J.polegar, OSSOS.polegar);
    dobrarPunho(r, s, e);
    osso(J.quadril, J.joelho, OSSOS.coxa);
    osso(J.joelho, J.tornozelo, OSSOS.canela);
    osso(J.tornozelo, J.pe, OSSOS.pe);
  }

  const baixo = (js: Ponto[]) => Math.min(js[J.tornozelo][1], js[J.tornozelo + 1][1]);
  const falta = SOLA_M * e - baixo(r);
  // No chão, encosta a sola; no ar (deitado, pé na cadeira), só não deixa furar o piso.
  const noChao = baixo(q) < PE_NO_CHAO_M;
  // Sentado e sem ver os pés, as pernas são palpite: dobram até o chão, mas não empurram o corpo que a câmera vê. Em
  // 27/12/2026 elas subiam o boneco 14 cm, e ele balançava com a pessoa parada.
  const pesVistos = esqueleto.visto ? Math.max(esqueleto.visto[J.tornozelo], esqueleto.visto[J.tornozelo + 1]) : 1;
  const manda = noChao ? Math.max(pesVistos, suave(quadril[1], 0.62, 0.8)) : 1;
  const ajuste = manda * (noChao ? limitar(falta, -AJUSTE_MAX_M, AJUSTE_MAX_M) : Math.max(0, falta));
  for (const j of r) j[1] += ajuste;
  apoiar(r, q, e, noChao && sobe[1] > 0.2 ? baixo(q) : null, ladoQuadril);
  limitarCabeca(r, 0.12 * e);
  limitarBracos(r, OSSOS, e, porte.ombros);
  return r;
}

/** A mão não dobra no punho mais que uns 75°. */
function dobrarPunho(r: Ponto[], s: number, e: number): void {
  const [k, p, m] = [JUNTA.cotovelo + s, JUNTA.punho + s, JUNTA.mao + s];
  const braco = rumo(r[k], r[p], [0, -1, 0]);
  const mao = rumo(r[p], r[m], braco);
  const reto = escalar(braco, mao);
  if (reto >= 0.26) return;
  const novo = mais(unidade(mais(mao, braco, -reto), braco), braco, 0.27);
  r[m] = mais(r[p], unidade(novo, braco), OSSOS.mao * e);
}

/** Joelho para a frente e cada pé apoiado no piso. `piso`: altura do tornozelo de apoio na leitura; null = no ar. */
function apoiar(r: Ponto[], q: Ponto[], e: number, piso: number | null, lado: Ponto): void {
  const frente = cruz([0, 1, 0], unidade([lado[0], 0, lado[2]], [0, 0, 1]));
  const perna = (OSSOS.coxa + OSSOS.canela) * e;
  // Até 1 cm de diferença entre os pés é erro de leitura; daí para cima o pé está mesmo no ar.
  const alto = [0, 1].map((s) => q[JUNTA.tornozelo + s][1] - (piso ?? 0));
  const apoios = alto.map((a) => (piso === null ? 0 : 1 - suave(a, 0.012, 0.04)));
  // Se uma perna não alcança o piso, o corpo desce até ela alcançar.
  const desce = Math.max(...[0, 1].map((s) => {
    const [de, tor] = [r[JUNTA.quadril + s], r[JUNTA.tornozelo + s]];
    return apoios[s] * (de[1] - SOLA_M * e - Math.sqrt(Math.max(0, perna ** 2 - (tor[0] - de[0]) ** 2 - (tor[2] - de[2]) ** 2)));
  }));
  for (const j of r) j[1] -= limitar(desce, 0, 0.06 * e);
  for (const s of [0, 1]) {
    const [de, joelho, tor, pe] = [JUNTA.quadril, JUNTA.joelho, JUNTA.tornozelo, JUNTA.pe].map((j) => j + s);
    const sai = desvio(r[de], r[joelho], r[tor]);
    const erro = Math.abs(lado[1]) < 0.7 ? Math.min(0, escalar(sai, frente)) : 0; // de lado no chão, não há para a frente
    const para = erro < 0 ? mais(mais(sai, frente, -erro), frente, 0.02 * e) : sai;
    const ponta = mais(r[pe], r[tor], -1);
    const apoio = apoios[s];
    const y = piso === null ? Math.max(r[tor][1], SOLA_M * e) : SOLA_M * e + alto[s] * (1 - apoio);
    if (erro < 0 || Math.abs(y - r[tor][1]) > 1e-4) {
      const novo = dobrar(r[de], [r[tor][0], y, r[tor][2]], OSSOS.coxa * e, OSSOS.canela * e, para);
      [r[joelho], r[tor]] = [novo.meio, novo.ponta];
    }
    // O pé acompanha o corpo: nunca virado para trás, e com a sola inteira no piso quando apoiado.
    const atras = Math.min(0, escalar(ponta, frente) - 0.02 * e);
    const reto = unidade([ponta[0] - frente[0] * atras, 0, ponta[2] - frente[2] * atras], frente);
    const plana = mais([0, -PONTA_M * e, 0], reto, Math.sqrt(OSSOS.pe ** 2 - PONTA_M ** 2) * e);
    const novo = mais(r[tor], unidade(entre(ponta, plana, apoio), frente), OSSOS.pe * e);
    r[pe] = [novo[0], Math.max(0.02 * e, novo[1]), novo[2]];
  }
}
