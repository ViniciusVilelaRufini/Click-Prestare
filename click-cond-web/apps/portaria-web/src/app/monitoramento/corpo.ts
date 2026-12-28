import { CameraCalibrada, Cena, IdCamera, Ponto, baseDaCamera } from './cena';
import type { Firmeza } from './firmeza';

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

/** Uma análise de uma câmera. `mascara` junta a silhueta de todos (0 a 255). */
export interface LeituraCorpos {
  corpos: Corpo[];
  mascara: Uint8Array;
  larg: number;
  alt: number;
  /** A imagem em que estes pontos foram achados: a do vídeo já é outra quando a análise acaba. Refeita a cada leitura. */
  quadro?: HTMLCanvasElement;
}

export interface PessoaNaCena {
  de: IdCamera;
  corpo: Corpo;
  /** Quadril da pessoa, em metros na cena. */
  p: Ponto;
  /** Tamanho da pessoa em relação ao esqueleto médio do detector. Muda junto com a distância: na imagem não se nota. */
  escala: number;
  /** A mesma pessoa vista pela outra câmera: completa o que esta não vê. */
  outra?: PessoaNaCena;
}

export const VISIVEL_MIN = 0.5;
const PONTOS_MIN = 4;
const soma = (a: Ponto, b: Ponto, k: number): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const escalar = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Inclinação do raio (direita, baixo) que passa pelo ponto do quadro, já sem a distorção da lente. */
export function raioNoQuadro(x: number, y: number, c: CameraCalibrada): [number, number] {
  const a = (x * 1280 - 640) / c.foco;
  const b = ((y - 0.5) * (c.alto ?? 720)) / c.foco;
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
  return p;
}

const FOLGA_MOVEL_M = 0.1;
/** Altura média de quem está em pé e o quanto se confia nela, contra o quanto se confia na distância medida. */
const ALTURA_M = 1.72;
const DESVIO_ALTURA_M = 0.12;
const DESVIO_DISTANCIA = 0.15;
/** Topo da cabeça acima disto: não está sentado. */
const EM_PE_M = 1.55;

/**
 * Uma câmera só não distingue "perto e pequeno" de "longe e grande". A sala desempata: anda a pessoa na linha de visada
 * (o que não muda a imagem) até ficar dentro do cômodo, sem furar o piso nem um móvel. Devolve o fator da distância.
 */
export function assentar(corpo: Corpo, p: Ponto, c: CameraCalibrada, cena: Pick<Cena, 'sala' | 'caixas'>): number {
  const em = (k: number) => p.map((v, i) => c.posicao[i] + (v - c.posicao[i]) * k) as Ponto;
  const baixo = alturaNaPessoa((corpo.caixa.esq + corpo.caixa.dir) / 2, corpo.caixa.base, p, c);
  const { min, max } = cena.sala;
  const piso = baixo !== null && baixo < 0 && c.posicao[1] > 0 ? c.posicao[1] / (c.posicao[1] - baixo) : Infinity;
  const cabe = (k: number) => {
    const q = em(k);
    if (k > piso || q[0] < min[0] || q[0] > max[0] || q[2] < min[2] || q[2] > max[2]) return false;
    return !cena.caixas.some(
      (m) => q[1] < m.max[1] && [0, 2].every((i) => q[i] > m.min[i] - FOLGA_MOVEL_M && q[i] < m.max[i] + FOLGA_MOVEL_M),
    );
  };
  // Em pé, a altura de gente também diz a distância: junta as duas medidas pelo peso de cada uma.
  const topo = corpo.caixa.topo > 0.01 ? alturaNaPessoa((corpo.caixa.esq + corpo.caixa.dir) / 2, corpo.caixa.topo, p, c) : null;
  let certo = 1;
  if (topo !== null && topo > EM_PE_M && p[1] > 0.7) {
    const a = topo - c.posicao[1];
    const [w1, w2] = [1 / DESVIO_DISTANCIA ** 2, 1 / DESVIO_ALTURA_M ** 2];
    certo = Math.min(1.4, Math.max(0.6, (w1 + a * (ALTURA_M - c.posicao[1]) * w2) / (w1 + a * a * w2)));
  }
  // Acha a beirada exata: em degraus, a pessoa parada pularia de um para o outro.
  const beirada = (cabeEm: number, naoCabeEm: number) => {
    let [a, b] = [cabeEm, naoCabeEm];
    for (let i = 0; i < 6; i++) {
      const meio = (a + b) / 2;
      if (cabe(meio)) a = meio;
      else b = meio;
    }
    return a;
  };
  if (cabe(certo)) return certo;
  for (let d = 0.02; d <= 0.6; d += 0.02) for (const s of [-1, 1]) if (cabe(certo + s * d)) return beirada(certo + s * d, certo + s * (d - 0.02));
  return Math.min(certo, piso);
}

/** Altura do ponto do quadro no plano em pé que passa pela pessoa e encara a câmera. */
export function alturaNaPessoa(x: number, y: number, p: Ponto, c: CameraCalibrada): number | null {
  const [nx, nz] = [p[0] - c.posicao[0], p[2] - c.posicao[2]];
  const dist = Math.hypot(nx, nz);
  if (dist < 0.05) return null;
  const n: Ponto = [nx / dist, 0, nz / dist];
  const d = direcaoNoMundo(x, y, c);
  const anda = escalar(d, n);
  return anda < 0.05 ? null : c.posicao[1] + (d[1] * dist) / anda;
}

/** A webcam manda dez vezes mais imagens que o facial: vale mais, a não ser que veja menos da metade do que ele vê. */
const PESO: Record<IdCamera, number> = { facial: 1, webcam: 2 };
const aVista = (p: PessoaNaCena) => PESO[p.de] * p.corpo.pontos.reduce((s, q) => s + (q.visivel >= VISIVEL_MIN ? 1 : 0), 0);

/** A mesma pessoa nas duas câmeras conta uma vez; a leitura da outra câmera vai junto, em `outra`. `firme` lembra as leituras anteriores. */
export function corposNaCena(leituras: Record<IdCamera, LeituraCorpos | null>, cena: Cena, raio = 0.8, firme?: { por: Firmeza; agora: number }): PessoaNaCena[] {
  const { min, max } = cena.sala;
  const naSala = (p: Ponto) => p.map((v, i) => Math.min(max[i], Math.max(min[i], v))) as Ponto;
  const todas: PessoaNaCena[] = [];
  for (const de of ['facial', 'webcam'] as const) {
    for (const corpo of leituras[de]?.corpos ?? []) {
      const p = posicaoDoCorpo(corpo, cena.cameras[de]);
      if (!p) continue;
      const escala = assentar(corpo, p, cena.cameras[de], cena);
      const q = p.map((v, i) => cena.cameras[de].posicao[i] + (v - cena.cameras[de].posicao[i]) * escala);
      const lida: PessoaNaCena = { de, corpo, escala, p: q as Ponto };
      const certa = firme?.por.firmar(lida, cena.cameras[de], firme.agora) ?? lida;
      todas.push({ ...certa, p: naSala(certa.p) });
    }
  }
  todas.sort((a, b) => aVista(b) - aVista(a));
  const ficam: PessoaNaCena[] = [];
  for (const t of todas) {
    const mesma = ficam.find((f) => f.de !== t.de && Math.hypot(f.p[0] - t.p[0], f.p[2] - t.p[2]) < raio);
    if (!mesma) ficam.push(t);
    else mesma.outra ??= t;
  }
  if (!firme) return ficam;
  return ficam.map((f) => {
    if (!f.outra) return f;
    const [a, b] = firme.por.escolher(...firme.por.cruzar({ ...f, outra: undefined }, f.outra, cena.cameras, firme.agora), aVista, firme.agora);
    return { ...a, p: naSala(a.p), outra: { ...b, p: naSala(b.p) } };
  });
}
