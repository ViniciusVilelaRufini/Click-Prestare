import { CameraCalibrada, Cena, Ponto } from './cena';
import { PessoaNaCena, PontoCorpo, VISIVEL_MIN, alturaNaPessoa, direcaoNoMundo } from './corpo';
import { mais, suave, tam } from './vetor';

/** Pessoa deitada em cima de um móvel (cama, sofá, banco). */
export interface Deitada {
  /** 0 a 1: o quanto está deitada. */
  quanto: number;
  /** Altura do móvel. */
  topo: number;
  quadril: Ponto;
  /** Distância de cada ponto do detector à frente da câmera; null = não deu para saber. */
  fundo: (number | null)[];
  emCima(p: Ponto): boolean;
}

/** Do móvel ao meio do corpo, à cabeça e ao tornozelo de quem está deitado. */
const CORPO_M = 0.12;
const CABECA_M = 0.2;
const [BRACO, ANTEBRACO, COXA, CANELA] = [0.275, 0.245, 0.42, 0.4];
/** De onde sai cada ponto, e o tamanho do osso; sem tamanho, segue a diferença que o detector mediu. */
const OSSOS: [number, number, number?][] = [
  [13, 11, BRACO], [14, 12, BRACO], [15, 13, ANTEBRACO], [16, 14, ANTEBRACO], [25, 23, COXA], [26, 24, COXA], [27, 25, CANELA], [28, 26, CANELA],
  [17, 15], [18, 16], [19, 15], [20, 16], [21, 15], [22, 16], [29, 27], [30, 28], [31, 27], [32, 28],
];

/**
 * Deitada na direção da câmera, a pessoa aparece encolhida e o detector erra a distância: saía do tamanho de uma criança e
 * afundada no colchão. Mas a altura do móvel é conhecida: onde a linha de visada cruza essa altura está o corpo. Sentada na
 * beira ou em pé na frente, os ombros ou os joelhos ficam numa altura que quem está deitado não tem.
 */
export function deitadaEm({ corpo: { pontos } }: PessoaNaCena, c: CameraCalibrada, moveis: Cena['caixas']): Deitada | null {
  if (pontos.length < 33) return null;
  const visto = (i: number) => pontos[i].visivel >= VISIVEL_MIN && pontos[i].x > 0 && pontos[i].x < 1 && pontos[i].y > 0 && pontos[i].y < 1;
  const meio = (a: number, b: number) => ({ x: (pontos[a].x + pontos[b].x) / 2, y: (pontos[a].y + pontos[b].y) / 2 });
  const joelhos = [25, 26].filter(visto);
  if (![11, 12, 23, 24].every(visto) || !joelhos.length) return null;
  const raio = (q: { x: number; y: number }) => direcaoNoMundo(q.x, q.y, c);
  const naAltura = (d: Ponto, y: number) => (d[1] < -0.02 || d[1] > 0.02 ? (y - c.posicao[1]) / d[1] : -1);
  for (const m of moveis) {
    if (!servePraDeitar(m)) continue;
    const topo = m.max[1];
    const emCima = (p: Ponto) => emCimaDe(m, p);
    const d = raio(meio(23, 24));
    const z = naAltura(d, topo + CORPO_M);
    const quadril = mais(c.posicao, d, z);
    if (z < 0.3 || !emCima(quadril)) continue;
    const altura = (q: { x: number; y: number }) => (alturaNaPessoa(q.x, q.y, quadril, c) ?? 9) - topo;
    const quanto = (1 - suave(altura(meio(11, 12)), 0.34, 0.46)) * suave(Math.min(...joelhos.map((j) => altura(pontos[j]))), -0.35, -0.25);
    if (quanto <= 0) continue;
    return { quanto, topo, quadril, emCima, fundo: fundos(pontos, c, raio, (q, alto) => naAltura(raio(q), topo + alto)) };
  }
  return null;
}

function fundos(pontos: PontoCorpo[], c: CameraCalibrada, raio: (q: PontoCorpo) => Ponto, noPlano: (q: PontoCorpo, alto: number) => number): (number | null)[] {
  const r: (number | null)[] = pontos.map(() => null);
  const vale = (z: number) => (z > 0.2 && z < 12 ? z : null);
  for (let i = 0; i <= 10; i++) r[i] = vale(noPlano(pontos[i], CABECA_M));
  for (const i of [11, 12, 23, 24]) r[i] = vale(noPlano(pontos[i], CORPO_M));
  for (const [i, de, osso] of OSSOS) {
    const antes = r[de];
    if (antes === null) continue;
    const perto = antes + pontos[i].m[2] - pontos[de].m[2];
    r[i] = osso ? vale(noOsso(raio(pontos[i]), mais(c.posicao, raio(pontos[de]), antes), c.posicao, osso, perto)) : vale(perto);
  }
  return r;
}

type Movel = Cena['caixas'][number];
export const emCimaDe = (m: Movel, p: Ponto, folga = 0.05) => [0, 2].every((i) => p[i] > m.min[i] - folga && p[i] < m.max[i] + folga);

/** Cama, sofá ou banco: cabe uma pessoa. Mesa começa em 70 cm. */
export function servePraDeitar({ min, max }: Movel): boolean {
  const lados = [max[0] - min[0], max[2] - min[2]];
  return max[1] >= 0.25 && max[1] <= 0.65 && Math.max(...lados) >= 1.2 && Math.min(...lados) >= 0.4;
}

/** Onde, no raio, a ponta do osso fica do tamanho certo; das duas saídas, a mais perto de `perto`. */
function noOsso(d: Ponto, junta: Ponto, olho: Ponto, osso: number, perto: number): number {
  const o = mais(junta, olho, -1);
  const dd = tam(d) ** 2;
  const b = (o[0] * d[0] + o[1] * d[1] + o[2] * d[2]) / dd;
  const resto = b * b - (tam(o) ** 2 - osso * osso) / dd;
  if (resto <= 0) return b;
  const s = Math.sqrt(resto);
  return Math.abs(b - s - perto) < Math.abs(b + s - perto) ? b - s : b + s;
}
