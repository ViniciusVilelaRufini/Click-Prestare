import { CameraCalibrada, noQuadroDaCamera } from './cena';

/** O mesmo ponto do chão na imagem da câmera (0 a 1, y para baixo) e na planta (metros). */
export interface ParDePontos {
  naImagem: [number, number];
  noChao: [number, number];
}
export type Encaixe = { ok: true; camera: CameraCalibrada; erro: number } | { ok: false; motivo: string };

/** Lente comum de portaria (uns 75° de lado a lado). Só pesa quando os pontos não bastam para saber a lente. */
const FOCO_COMUM = 850;
const FOLGA_DO_FOCO = 0.45;
const FOCO_MIN = 250;
const FOCO_MAX = 5000;
/** Um toque erra uns 4 pontos numa imagem de 1280. */
const ERRO_DO_TOQUE = 4;
const ERRO_MAX = 22;
const MIN_PONTOS = 4;

const TROCADOS = 'Os pontos não combinam. Confira se cada ponto da imagem está no mesmo lugar da planta e na mesma ordem.';

/** Resolve A·x = b (quadrada). null = sem solução única. */
function resolver(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = A.map((l, i) => [...l, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let l = c + 1; l < n; l++) if (Math.abs(m[l][c]) > Math.abs(m[p][c])) p = l;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let l = 0; l < n; l++) {
      if (l === c) continue;
      const k = m[l][c] / m[c][c];
      for (let j = c; j <= n; j++) m[l][j] -= k * m[c][j];
    }
  }
  return m.map((l, i) => l[n] / l[i]);
}

/** Mínimos quadrados: a melhor solução de um sistema com linhas sobrando. */
function ajustar(J: number[][], r: number[], freio = 0): number[] | null {
  const n = J[0].length;
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J.reduce((s, l) => s + l[i] * l[j], 0)));
  for (let i = 0; i < n; i++) A[i][i] += freio * (A[i][i] + 1e-9);
  return resolver(A, Array.from({ length: n }, (_, i) => J.reduce((s, l, k) => s + l[i] * r[k], 0)));
}

type P2 = [number, number];
const areaDe = (a: P2, b: P2, c: P2) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;

/** Quatro pontos em que nenhum trio está quase em linha, medidos pelo tamanho do conjunto. */
function espalhados(ps: P2[]): boolean {
  const lado = Math.max(...[0, 1].map((k) => Math.max(...ps.map((p) => p[k])) - Math.min(...ps.map((p) => p[k]))));
  if (!(lado > 0)) return false;
  const min = lado * lado * 0.012;
  for (let a = 0; a < ps.length; a++)
    for (let b = a + 1; b < ps.length; b++)
      for (let c = b + 1; c < ps.length; c++)
        for (let d = c + 1; d < ps.length; d++) {
          const q = [ps[a], ps[b], ps[c], ps[d]];
          if ([0, 1, 2, 3].every((f) => areaDe(...(q.filter((_, i) => i !== f) as [P2, P2, P2])) > min)) return true;
        }
  return false;
}

/** Plano do chão → imagem (em pontos de 1280, a partir do centro, y para cima). */
function homografia(pares: { u: number; v: number; X: number; Z: number }[]): number[] | null {
  const J: number[][] = [];
  const r: number[] = [];
  for (const { u, v, X, Z } of pares) {
    J.push([X, Z, 1, 0, 0, 0, -u * X, -u * Z], [0, 0, 0, X, Z, 1, -v * X, -v * Z]);
    r.push(u, v);
  }
  return ajustar(J, r);
}

/** Posição e direção para um foco dado. null = o chão ficaria atrás da câmera ou acima dela. */
function poseCom(foco: number, h: number[], ox: number, oz: number, escala: number): number[] | null {
  const col = (a: number, b: number, c: number) => [a / foco, b / foco, c];
  let [r1, r2, t] = [col(h[0], h[3], h[6]), col(h[1], h[4], h[7]), col(h[2], h[5], 1)];
  const norma = (v: number[]) => Math.hypot(...v);
  const k = 2 / (norma(r1) + norma(r2));
  [r1, r2, t] = [r1, r2, t].map((v) => v.map((x) => x * k));
  // Linhas de R: direita, cima e frente. Colunas: eixos x, y e z do local; y = x × z (a base do local é canhota).
  const y = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  const linha = (i: number) => [r1[i], y[i], r2[i]];
  const [direita, cima, frente] = [linha(0), linha(1), linha(2)];
  const pos = [0, 1, 2].map((e) => -(direita[e] * t[0] + cima[e] * t[1] + frente[e] * t[2]));
  if (!(pos[1] > 0)) return null;
  const inclinacao = Math.asin(Math.max(-1, Math.min(1, frente[1] / norma(frente))));
  const giro = Math.atan2(frente[2], frente[0]);
  const [d0, u0] = [[-Math.sin(giro), 0, Math.cos(giro)], [-Math.sin(inclinacao) * Math.cos(giro), Math.cos(inclinacao), -Math.sin(inclinacao) * Math.sin(giro)]];
  const em = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return [Math.log(foco), pos[0] * escala + ox, pos[1] * escala, pos[2] * escala + oz, giro, inclinacao, Math.atan2(em(direita, u0), em(direita, d0))];
}

const montar = (x: number[], alto: number): CameraCalibrada => ({ foco: Math.exp(x[0]), distorcao: 0, posicao: [x[1], x[2], x[3]], giro: x[4], inclinacao: x[5], rolagem: x[6], alto });

/** Distância entre onde cada ponto foi tocado e onde a câmera calculada o veria, em pontos de 1280. */
function desvios(c: CameraCalibrada, pares: ParDePontos[]): number[] | null {
  const alto = c.alto ?? 720;
  const r: number[] = [];
  for (const { naImagem: [u, v], noChao: [X, Z] } of pares) {
    const q = noQuadroDaCamera([X, 0, Z], c);
    if (!q) return null;
    r.push((q[0] - u) * 1280, (q[1] - v) * alto);
  }
  return r;
}

/**
 * Descobre onde a câmera está, para onde olha e a lente dela, a partir de pontos do chão tocados na imagem e na planta.
 * `alto`: altura do quadro para largura 1280.
 */
export function encaixarCamera(pares: ParDePontos[], alto = 720): Encaixe {
  const nao = (motivo: string): Encaixe => ({ ok: false, motivo });
  if (pares.length < MIN_PONTOS) return nao(`Faltam ${MIN_PONTOS - pares.length} ponto(s).`);
  if (!espalhados(pares.map((p) => [p.naImagem[0] * 1280, p.naImagem[1] * alto]))) return nao('Na imagem, os pontos estão muito juntos ou em linha. Espalhe, como os cantos de um retângulo.');
  if (!espalhados(pares.map((p) => p.noChao))) return nao('Na planta, os pontos estão muito juntos ou em linha. Espalhe, como os cantos de um retângulo.');

  // Conta em torno do meio dos pontos e na escala deles: evita perder precisão longe da origem da planta.
  const meio = [0, 1].map((k) => pares.reduce((s, p) => s + p.noChao[k], 0) / pares.length);
  const escala = Math.max(...pares.map((p) => Math.hypot(p.noChao[0] - meio[0], p.noChao[1] - meio[1])));
  const h = homografia(pares.map((p) => ({ u: (p.naImagem[0] - 0.5) * 1280, v: (0.5 - p.naImagem[1]) * alto, X: (p.noChao[0] - meio[0]) / escala, Z: (p.noChao[1] - meio[1]) / escala })));
  if (!h) return nao(TROCADOS);

  const custo = (x: number[]): { r: number[]; s: number } | null => {
    const d = desvios(montar(x, alto), pares);
    if (!d || !(x[2] > 0)) return null;
    const r = [...d.map((v) => v / ERRO_DO_TOQUE), (x[0] - Math.log(FOCO_COMUM)) / FOLGA_DO_FOCO];
    return { r, s: r.reduce((t, v) => t + v * v, 0) };
  };
  let melhor: { x: number[]; s: number } | null = null;
  for (const f of [400, 600, 850, 1200, 1800, 2800]) {
    let x = poseCom(f, h, meio[0], meio[1], escala);
    let c = x && custo(x);
    if (!x || !c) continue;
    let freio = 1e-3;
    for (let volta = 0; volta < 60; volta++) {
      const base: { r: number[]; s: number } = c;
      const aqui: number[] = x;
      const passo = [1e-5, 1e-4, 1e-4, 1e-4, 1e-5, 1e-5, 1e-5];
      const lados = passo.map((d, j) => custo(aqui.map((v, i) => (i === j ? v + d : v))));
      if (lados.some((l) => !l)) break;
      const J = base.r.map((v, k) => passo.map((d, j) => ((lados[j] as { r: number[] }).r[k] - v) / d));
      const dx = ajustar(J, base.r.map((v) => -v), freio);
      if (!dx) break;
      const novo = aqui.map((v, i) => v + dx[i]);
      const cn = custo(novo);
      if (cn && cn.s < base.s) {
        const parou = base.s - cn.s < 1e-9 * (1 + base.s);
        [x, c, freio] = [novo, cn, Math.max(1e-9, freio / 5)];
        if (parou) break;
      } else if ((freio *= 6) > 1e8) break;
    }
    if (!melhor || c.s < melhor.s) melhor = { x, s: c.s };
  }
  if (!melhor) return nao(TROCADOS);
  const camera = montar(melhor.x, alto);
  const d = desvios(camera, pares) as number[];
  const erro = Math.sqrt(d.reduce((s, v) => s + v * v, 0) / pares.length);
  if (erro > ERRO_MAX || camera.foco < FOCO_MIN || camera.foco > FOCO_MAX) return nao(TROCADOS);
  if (camera.posicao[1] < 0.4 || camera.posicao[1] > 40) return nao(`Pelos pontos, a câmera estaria a ${camera.posicao[1].toFixed(1).replace('.', ',')} m do chão. Confira os pontos e a medida da planta.`);
  return { ok: true, camera, erro };
}

/** Em que ponto do chão cai um ponto da imagem. null = acima do horizonte. */
export function chaoNoPonto([u, v]: [number, number], c: CameraCalibrada): [number, number] | null {
  const [a, b] = [((u - 0.5) * 1280) / c.foco, ((0.5 - v) * (c.alto ?? 720)) / c.foco];
  // Desfaz a distorção da lente por aproximação.
  let [x, y] = [a, b];
  for (let i = 0; i < 6; i++) {
    const k = 1 + c.distorcao * (x * x + y * y);
    [x, y] = [a / k, b / k];
  }
  const [cg, sg, ci, si, cr, sr] = [Math.cos(c.giro), Math.sin(c.giro), Math.cos(c.inclinacao), Math.sin(c.inclinacao), Math.cos(c.rolagem), Math.sin(c.rolagem)];
  const [D, U] = [x * cr - y * sr, x * sr + y * cr];
  const desce = si + U * ci;
  if (desce > -1e-3) return null;
  const t = -c.posicao[1] / desce;
  return [c.posicao[0] + t * (ci * cg - D * sg - U * si * cg), c.posicao[2] + t * (ci * sg + D * cg - U * si * sg)];
}
