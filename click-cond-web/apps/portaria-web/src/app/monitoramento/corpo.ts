import { CameraCalibrada, Cena, IdCamera, Ponto, baseDaCamera } from './cena';

/** Ponto do esqueleto: `x`/`y` no quadro (0 a 1) e `m` em metros a partir do quadril, nos eixos da câmera (y para baixo). */
export interface PontoCorpo {
  x: number;
  y: number;
  m: Ponto;
  /** 0 a 1: o quanto o modelo confia que o ponto está à vista. */
  visivel: number;
}

export interface Corpo {
  pontos: PontoCorpo[];
  /** Retângulo da silhueta no quadro, de 0 a 1. */
  caixa: { esq: number; topo: number; dir: number; base: number };
}

/** Uma análise de uma câmera. `mascara` junta a silhueta de todos (0 a 255) e vale para `quadro`, a imagem analisada. */
export interface LeituraCorpos {
  corpos: Corpo[];
  mascara: Uint8Array;
  larg: number;
  alt: number;
  quadro: HTMLCanvasElement;
  /** O que a câmera já viu atrás das pessoas, de quadros anteriores. Transparente onde nunca viu. */
  fundo: HTMLCanvasElement;
}

export interface PessoaNaCena {
  de: IdCamera;
  corpo: Corpo;
  /** Quadril da pessoa, em metros na cena. */
  p: Ponto;
}

const VISIVEL_MIN = 0.5;
const PONTOS_MIN = 4;
const soma = (a: Ponto, b: Ponto, k: number): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const escalar = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Inclinação do raio (direita, baixo) que passa pelo ponto do quadro, já sem a distorção da lente. */
export function raioNoQuadro(x: number, y: number, c: CameraCalibrada): [number, number] {
  const a = (x * 1280 - 640) / c.foco;
  const b = (y * 720 - 360) / c.foco;
  let [u, v] = [a, b];
  for (let i = 0; i < 8; i++) {
    const k = Math.max(0.3, 1 + c.distorcao * (u * u + v * v));
    [u, v] = [a / k, b / k];
  }
  return [u, v];
}

/** Direção do raio no mundo (não normalizada: anda 1 m para a frente da câmera). */
export function direcaoNoMundo(x: number, y: number, c: CameraCalibrada): Ponto {
  const { frente, direita, cima } = baseDaCamera(c);
  const [u, v] = raioNoQuadro(x, y, c);
  return soma(soma(frente, direita, u), cima, -v);
}

/**
 * Onde está o quadril. O esqueleto vem em metros; acha-se a translação que faz ele cair em cima do que a câmera viu
 * (mínimos quadrados). Serve de frente, de costas e com só parte do corpo no quadro.
 */
export function posicaoDoCorpo(corpo: Corpo, c: CameraCalibrada): Ponto | null {
  const vistos = corpo.pontos.filter((p) => p.visivel >= VISIVEL_MIN && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1);
  if (vistos.length < PONTOS_MIN) return null;
  // Incógnitas (tx, ty, tz): X + tx = a (Z + tz)  e  Y + ty = b (Z + tz).
  let [w, sa, sb, sq, r1, r2, r3] = [0, 0, 0, 0, 0, 0, 0];
  for (const p of vistos) {
    const [a, b] = raioNoQuadro(p.x, p.y, c);
    const ex = a * p.m[2] - p.m[0];
    const ey = b * p.m[2] - p.m[1];
    const k = p.visivel;
    w += k;
    sa += k * a;
    sb += k * b;
    sq += k * (a * a + b * b);
    r1 += k * ex;
    r2 += k * ey;
    r3 -= k * (a * ex + b * ey);
  }
  const det = sq - (sa * sa + sb * sb) / w;
  if (det < 1e-6) return null;
  const tz = (r3 + (sa * r1 + sb * r2) / w) / det;
  if (!(tz > 0.15 && tz < 30)) return null;
  const tx = (r1 + sa * tz) / w;
  const ty = (r2 + sb * tz) / w;
  const { frente, direita, cima } = baseDaCamera(c);
  const p = soma(soma(soma(c.posicao, frente, tz), direita, tx), cima, -ty);
  // Ninguém fica abaixo do piso: se a silhueta desceria, a pessoa está mais perto do que o esqueleto sugeriu.
  const baixo = noPlanoDaPessoa((corpo.caixa.esq + corpo.caixa.dir) / 2, corpo.caixa.base, p, c);
  if (baixo && baixo.y < 0 && c.posicao[1] > 0) {
    const k = c.posicao[1] / (c.posicao[1] - baixo.y);
    return [0, 1, 2].map((i) => c.posicao[i] + (p[i] - c.posicao[i]) * k) as Ponto;
  }
  return p;
}

/** Leva um ponto do quadro ao plano em pé que passa pela pessoa e encara a câmera: `s` para a direita da imagem, `y` a altura. */
export function noPlanoDaPessoa(x: number, y: number, p: Ponto, c: CameraCalibrada): { s: number; y: number } | null {
  const [nx, nz] = [p[0] - c.posicao[0], p[2] - c.posicao[2]];
  const dist = Math.hypot(nx, nz);
  if (dist < 0.05) return null;
  const n: Ponto = [nx / dist, 0, nz / dist];
  const d = direcaoNoMundo(x, y, c);
  const anda = escalar(d, n);
  if (anda < 0.05) return null;
  const q = soma(c.posicao, d, dist / anda);
  return { s: (q[0] - p[0]) * -n[2] + (q[2] - p[2]) * n[0], y: q[1] };
}

const aVista = (c: Corpo) => c.pontos.reduce((s, p) => s + (p.visivel >= VISIVEL_MIN ? 1 : 0), 0);

/** A mesma pessoa nas duas câmeras conta uma vez; fica a imagem da que enxerga mais do corpo. */
export function corposNaCena(leituras: Record<IdCamera, LeituraCorpos | null>, cena: Cena, raio = 0.8): PessoaNaCena[] {
  const { min, max } = cena.sala;
  const todas: PessoaNaCena[] = [];
  for (const de of ['facial', 'webcam'] as const) {
    for (const corpo of leituras[de]?.corpos ?? []) {
      const p = posicaoDoCorpo(corpo, cena.cameras[de]);
      if (p) todas.push({ de, corpo, p: p.map((v, i) => Math.min(max[i], Math.max(min[i], v))) as Ponto });
    }
  }
  todas.sort((a, b) => aVista(b.corpo) - aVista(a.corpo));
  const ficam: PessoaNaCena[] = [];
  for (const t of todas) {
    if (!ficam.some((f) => f.de !== t.de && Math.hypot(f.p[0] - t.p[0], f.p[2] - t.p[2]) < raio)) ficam.push(t);
  }
  return ficam;
}
