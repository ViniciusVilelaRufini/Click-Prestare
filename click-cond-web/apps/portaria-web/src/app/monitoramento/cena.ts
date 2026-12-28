import type { Porta } from './portas';
import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';

/** Metros. x e z no chão, y é a altura. */
export type Ponto = [number, number, number];
export type IdCamera = 'facial' | 'webcam';

/** Câmera calibrada para um quadro de 1280 × 720 (o vídeo pode vir em outro tamanho 16:9). Ângulos em radianos. */
export interface CameraCalibrada {
  foco: number;
  distorcao: number;
  posicao: Ponto;
  /** 0 = olhando para +x; cresce para +z. */
  giro: number;
  inclinacao: number;
  rolagem: number;
  /** Altura do quadro quando a largura vale 1280. Câmera 4:3 = 960; sem isto, 720 (16:9). */
  alto?: number;
}

export interface Cena {
  nome: string;
  sala: { min: Ponto; max: Ponto };
  /** Móveis: ninguém fica em pé ou sentado dentro deles. */
  caixas: { nome: string; min: Ponto; max: Ponto }[];
  cameras: Record<IdCamera, CameraCalibrada>;
  /** Molde do local, medido e revestido com fotos dele. */
  molde: { malha: string; textura: string };
}

/** Malha do molde. `dono`: parede (normal para dentro e distância) em que a peça está presa; some junto com ela. */
export interface Malha {
  pos: number[];
  nor: number[];
  uv: number[];
  dono: number[];
  idx: number[];
  /** A cadeira anda: triângulos do índice `de` em diante, com o centro (x, z) no chão e o lado para onde está virada. */
  /** Tela do monitor: cantos superior esquerdo, superior direito e inferior esquerdo de quem olha para ela. */
  tela?: [Ponto, Ponto, Ponto];
  cadeira?: { de: number; centro: [number, number]; giro: number };
  portas?: Porta[];
}

export interface Base {
  frente: Ponto;
  direita: Ponto;
  cima: Ponto;
}

export const cruz = (a: Ponto, b: Ponto): Ponto => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function baseDaCamera(c: CameraCalibrada): Base {
  const cp = Math.cos(c.inclinacao);
  const frente: Ponto = [cp * Math.cos(c.giro), Math.sin(c.inclinacao), cp * Math.sin(c.giro)];
  const d: Ponto = [-Math.sin(c.giro), 0, Math.cos(c.giro)];
  const u = cruz(d, frente);
  const cr = Math.cos(c.rolagem);
  const sr = Math.sin(c.rolagem);
  return {
    frente,
    direita: [d[0] * cr + u[0] * sr, d[1] * cr + u[1] * sr, d[2] * cr + u[2] * sr],
    cima: [u[0] * cr - d[0] * sr, u[1] * cr - d[1] * sr, u[2] * cr - d[2] * sr],
  };
}

/** Largura média de um rosto como o detector o enquadra. Base da estimativa de distância. */
const LARGURA_ROSTO_M = 0.16;

/** Onde está a cabeça da pessoa, pela direção do rosto na imagem e pelo tamanho dele. Aproximado (± 30 %). */
export function posicaoDoRosto(r: RostoNoQuadro, c: CameraCalibrada): Ponto {
  const { frente, direita, cima } = baseDaCamera(c);
  const a = ((r.esq + r.larg / 2) * 1280 - 640) / c.foco;
  const b = (0.5 - (r.topo + r.alt / 2)) * (c.alto ?? 720) / c.foco;
  const dist = (LARGURA_ROSTO_M * c.foco) / Math.max(1, r.larg * 1280);
  return [0, 1, 2].map((i) => c.posicao[i] + dist * (frente[i] + a * direita[i] + b * cima[i])) as Ponto;
}

/** As duas câmeras podem ver a mesma pessoa: a menos de `raio` no chão, conta uma só. */
export function pessoasNaCena(rostos: Record<IdCamera, RostoNoQuadro[]>, cena: Cena, raio = 0.7): Ponto[] {
  const achadas: { p: Ponto; de: IdCamera }[] = [];
  for (const id of ['webcam', 'facial'] as const) {
    for (const r of rostos[id]) {
      const { min, max } = cena.sala;
      const p = posicaoDoRosto(r, cena.cameras[id]).map((v, i) => Math.min(max[i], Math.max(min[i], v))) as Ponto;
      const repetida = achadas.some((o) => o.de !== id && Math.hypot(o.p[0] - p[0], o.p[2] - p[2]) < raio);
      if (!repetida) achadas.push({ p, de: id });
    }
  }
  return achadas.map((a) => a.p);
}

/** Onde a câmera vê o ponto da cena, no quadro de 0 a 1 (pode cair fora dele). null = atrás da câmera. */
export function noQuadroDaCamera(p: Ponto, c: CameraCalibrada): [number, number] | null {
  const { frente, direita, cima } = baseDaCamera(c);
  const em = (e: Ponto) => e.reduce((s, v, i) => s + v * (p[i] - c.posicao[i]), 0);
  const z = em(frente);
  if (z < 0.05) return null;
  const [u, v] = [em(direita) / z, em(cima) / z];
  const k = 1 + c.distorcao * (u * u + v * v);
  return [0.5 + (c.foco * u * k) / 1280, 0.5 - (c.foco * v * k) / (c.alto ?? 720)];
}
