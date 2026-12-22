import { CameraCalibrada, Ponto, baseDaCamera, cruz } from './cena';
import { PontoCorpo, raioNoQuadro } from './corpo';

/** Cabeça presa aos traços vistos: centro entre as orelhas, eixos (direita da pessoa, cima, frente) e tamanho. */
export interface CabecaVista {
  centro: Ponto;
  direita: Ponto;
  cima: Ponto;
  frente: Ponto;
  /** 1 = cabeça média de adulto. */
  tamanho: number;
}

/**
 * Traços da cabeça média, em metros a partir do meio das orelhas (direita da pessoa, cima, frente), na ordem dos pontos
 * 0 a 10 do detector. O volume desenhado (`pessoa-3d.ts`) usa as mesmas medidas: olho cai em olho, boca em boca.
 */
export const TRACOS: Ponto[] = [
  [0, -0.002, 0.118],
  [-0.017, 0.030, 0.082], [-0.032, 0.031, 0.081], [-0.045, 0.030, 0.070],
  [0.017, 0.030, 0.082], [0.032, 0.031, 0.081], [0.045, 0.030, 0.070],
  [-0.074, 0.004, -0.004], [0.074, 0.004, -0.004],
  [-0.025, -0.040, 0.090], [0.025, -0.040, 0.090],
];
/** A orelha escondida é só um palpite do detector. */
const PESO = [1, 1, 1, 1, 1, 1, 1, 0.5, 0.5, 1, 1];
const TAMANHO = [0.72, 1.3];
/** Erro médio aceito, em metros na cabeça: acima disto os pontos não são de um rosto. */
const ERRO_MAX = 0.014;

const escalar = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vezes = (a: Ponto, k: number) => a.map((v) => v * k) as Ponto;

/** Resolve o sistema 4 × 4 simétrico das equações normais. null = pontos sem profundidade para decidir. */
function resolver(m: number[][], v: number[]): number[] | null {
  const a = m.map((l, i) => [...l, v[i]]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let l = c + 1; l < 4; l++) if (Math.abs(a[l][c]) > Math.abs(a[p][c])) p = l;
    if (Math.abs(a[p][c]) < 1e-9) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let l = 0; l < 4; l++) {
      if (l === c) continue;
      const f = a[l][c] / a[c][c];
      for (let k = c; k < 5; k++) a[l][k] -= f * a[c][k];
    }
  }
  return a.map((l, i) => l[4] / l[i]);
}

/**
 * Pose e tamanho da cabeça a partir dos traços no quadro, com ela a `fundo` metros da câmera. Supõe a perspectiva fraca
 * e a refina com a profundidade de cada traço. null = de costas ou pontos que não formam um rosto.
 */
export function encaixarCabeca(pontos: PontoCorpo[], c: CameraCalibrada, fundo: number, escala: number): CabecaVista | null {
  if (pontos.length < 11 || Math.min(pontos[0].visivel, Math.max(pontos[2].visivel, pontos[5].visivel)) < 0.6) return null;
  const usados = TRACOS.map((t, i) => ({ t, w: PESO[i] * pontos[i].visivel, r: raioNoQuadro(pontos[i].x, pontos[i].y, c) }));
  if (pontos.slice(0, 7).some((p) => p.x <= 0 || p.x >= 1 || p.y <= 0 || p.y >= 1)) return null;
  const n = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (const { t, w } of usados) {
    const x = [...t, 1];
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) n[i][k] += w * x[i] * x[k];
  }
  let [lx, ly, lz]: Ponto[] = [[-1, 0, 0], [0, 1, 0], [0, 0, -1]];
  let [s, tx, ty] = [escala, 0, 0];
  for (let volta = 0; volta < 6; volta++) {
    const alvo = usados.map(({ t, r }) => {
      const z = fundo + (volta ? s * escalar(lz, t) : 0);
      return [r[0] * z, -r[1] * z];
    });
    const eixo = (k: number) => resolver(n, [0, 1, 2, 3].map((i) => usados.reduce((v, { t, w }, j) => v + w * [...t, 1][i] * alvo[j][k], 0)));
    const [a, b] = [eixo(0), eixo(1)];
    if (!a || !b) return null;
    const [u, v]: Ponto[] = [[a[0], a[1], a[2]], [b[0], b[1], b[2]]];
    const [tu, tv] = [Math.hypot(...u), Math.hypot(...v)];
    if (tu < 0.2 || tv < 0.2) return null;
    [s, tx, ty] = [(tu + tv) / 2, a[3], b[3]];
    // Divide o desvio do ângulo reto entre os dois eixos.
    const [p, q] = [vezes(u, 1 / tu), vezes(v, 1 / tv)];
    const soma = p.map((x, i) => x + q[i]) as Ponto;
    const dif = p.map((x, i) => x - q[i]) as Ponto;
    const [ms, md] = [Math.hypot(...soma), Math.hypot(...dif)];
    if (ms < 0.3 || md < 0.3) return null;
    lx = soma.map((x, i) => (x / ms + dif[i] / md) * Math.SQRT1_2) as Ponto;
    ly = soma.map((x, i) => (x / ms - dif[i] / md) * Math.SQRT1_2) as Ponto;
    lz = cruz(lx, ly);
  }
  let [erro, peso] = [0, 0];
  for (const { t, w, r } of usados) {
    const z = fundo + s * escalar(lz, t);
    erro += w * Math.hypot(s * escalar(lx, t) + tx - r[0] * z, s * escalar(ly, t) + ty + r[1] * z);
    peso += w;
  }
  const tamanho = s / escala;
  if (erro / peso / s > ERRO_MAX || tamanho < TAMANHO[0] || tamanho > TAMANHO[1] || lz[2] > 0.35) return null;
  const base = baseDaCamera(c);
  const noMundo = (d: number, u: number, f: number) => [0, 1, 2].map((i) => base.direita[i] * d + base.cima[i] * u + base.frente[i] * f) as Ponto;
  const centro = noMundo(tx, ty, fundo).map((v, i) => v + c.posicao[i]) as Ponto;
  return { centro, direita: noMundo(lx[0], ly[0], lz[0]), cima: noMundo(lx[1], ly[1], lz[1]), frente: noMundo(lx[2], ly[2], lz[2]), tamanho: s };
}

/** Do espaço da cabeça média para a cena, em colunas (como o WebGL lê). */
export function matrizDaCabeca(v: CabecaVista): number[] {
  const col = (a: Ponto) => [...vezes(a, v.tamanho), 0];
  return [...col(v.direita), ...col(v.cima), ...col(v.frente), ...v.centro, 1];
}
