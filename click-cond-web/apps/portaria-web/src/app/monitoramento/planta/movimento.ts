import { CameraCalibrada } from '../cena';
import { alturaNaPessoa } from '../corpo';
import { chaoNoPonto } from '../encaixe';
import { NoChao, Retangulo } from './desenho';

/** Retângulo do que se mexeu, no quadro de 0 a 1. */
export interface Mancha {
  esq: number;
  topo: number;
  dir: number;
  base: number;
}

export const LARG_MOV = 160;
const MUDOU = 16;
/** Parado por este tempo, vira paisagem: carro que estacionou, cadeira que mudou de lugar. */
const VIRA_PAISAGEM_MS = 8_000;
/** Mais que isto da imagem mudou de uma vez: foi a luz ou a câmera, não gente. */
const TUDO_MUDOU = 0.45;
const MIN_PONTOS = 14;

/** Acha o que se mexe diante de uma câmera parada, comparando cada imagem com a paisagem dela. */
export class Movimento {
  private paisagem: Float32Array | null = null;
  private antes: Float32Array = new Float32Array(0);
  private mexeuEm: Float64Array = new Float64Array(0);

  ler(px: Uint8ClampedArray, larg: number, alt: number, agora: number): Mancha[] {
    const n = larg * alt;
    const luz = new Float32Array(n);
    for (let i = 0; i < n; i++) luz[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
    const comecar = () => {
      [this.paisagem, this.antes, this.mexeuEm] = [luz.slice(), luz, new Float64Array(n).fill(-Infinity)];
      return [];
    };
    const p = this.paisagem;
    if (!p || p.length !== n) return comecar();
    // A câmera clareia e escurece sozinha: desconta a diferença do meio da imagem toda.
    const geral = mediana(luz, p);
    const cru = new Uint8Array(n);
    let mudaram = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(luz[i] - this.antes[i]) > MUDOU * 0.7) this.mexeuEm[i] = agora;
      if (Math.abs(luz[i] - p[i] - geral) > MUDOU) {
        cru[i] = 1;
        mudaram++;
      }
    }
    if (mudaram > n * TUDO_MUDOU) return comecar();
    this.antes = luz;
    // Ponto sozinho é chiado da imagem.
    const vivo = new Uint8Array(n);
    for (let y = 1; y < alt - 1; y++)
      for (let x = 1; x < larg - 1; x++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += cru[(y + dy) * larg + x + dx];
        if (s >= 5) vivo[y * larg + x] = 1;
      }
    const manchas = juntar(vivo, larg, alt).filter((m) => m.pontos.length >= MIN_PONTOS);
    const doMovimento = new Uint8Array(n);
    const vivas = manchas.filter((m) => {
      const ultimo = m.pontos.reduce((t, i) => Math.max(t, this.mexeuEm[i]), -Infinity);
      if (agora - ultimo >= VIRA_PAISAGEM_MS) return false;
      m.pontos.forEach((i) => (doMovimento[i] = 1));
      return true;
    });
    for (let i = 0; i < n; i++) if (!doMovimento[i]) p[i] = manchas.length && cru[i] && vivo[i] ? luz[i] : p[i] + (luz[i] - p[i]) * 0.1;
    return vivas.map(({ x0, y0, x1, y1 }) => ({ esq: x0 / larg, topo: y0 / alt, dir: (x1 + 1) / larg, base: (y1 + 1) / alt }));
  }
}

function mediana(a: Float32Array, b: Float32Array): number {
  const d: number[] = [];
  for (let i = 0; i < a.length; i += 23) d.push(a[i] - b[i]);
  d.sort((x, y) => x - y);
  return d[d.length >> 1];
}

/**
 * Copia a imagem para `limpa`, menos onde algo se mexe: ali continua a última vista sem ninguém. No 3D, quem passa vira um
 * boneco em pé, e não uma mancha esticada no chão.
 */
export function guardarSemGente(limpa: HTMLCanvasElement, imagem: HTMLCanvasElement, manchas: Mancha[]): void {
  const { width: w, height: h } = imagem;
  const nova = limpa.width !== w || limpa.height !== h;
  if (nova) Object.assign(limpa, { width: w, height: h });
  const ctx = limpa.getContext('2d');
  if (!ctx) return;
  ctx.save();
  if (!nova && manchas.length) {
    // Um recorte por mancha: juntos em um só, o pedaço em que duas se cruzam voltaria a aparecer.
    for (const m of manchas) {
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect((m.esq - 0.015) * w, (m.topo - 0.02) * h, (m.dir - m.esq + 0.03) * w, (m.base - m.topo + 0.04) * h);
      ctx.clip('evenodd');
    }
  }
  ctx.drawImage(imagem, 0, 0);
  ctx.restore();
}

interface Grupo {
  pontos: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** Junta os pontos vizinhos, pulando vãos pequenos: a roupa da cor do piso não parte a pessoa em duas. */
function juntar(vivo: Uint8Array, larg: number, alt: number): Grupo[] {
  const visto = new Uint8Array(vivo.length);
  const grupos: Grupo[] = [];
  for (let i = 0; i < vivo.length; i++) {
    if (!vivo[i] || visto[i]) continue;
    const g: Grupo = { pontos: [], x0: larg, y0: alt, x1: 0, y1: 0 };
    const fila = [i];
    visto[i] = 1;
    while (fila.length) {
      const k = fila.pop() as number;
      const [x, y] = [k % larg, Math.floor(k / larg)];
      g.pontos.push(k);
      [g.x0, g.y0, g.x1, g.y1] = [Math.min(g.x0, x), Math.min(g.y0, y), Math.max(g.x1, x), Math.max(g.y1, y)];
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const [a, b] = [x + dx, y + dy];
          const j = b * larg + a;
          if (a < 0 || b < 0 || a >= larg || b >= alt || !vivo[j] || visto[j]) continue;
          visto[j] = 1;
          fila.push(j);
        }
    }
    grupos.push(g);
  }
  return grupos;
}

/** Onde a mancha pisa e o tamanho dela, em metros. */
export function medirMancha(m: Mancha, c: CameraCalibrada): { pe: NoChao; altura: number; largura: number } | null {
  const meio = (m.esq + m.dir) / 2;
  const pe = chaoNoPonto([meio, m.base], c);
  const altura = pe && alturaNaPessoa(meio, m.topo, [pe[0], 0, pe[1]], c);
  if (!pe || altura === null) return null;
  const longe = Math.hypot(pe[0] - c.posicao[0], c.posicao[1], pe[1] - c.posicao[2]);
  return { pe, altura, largura: ((m.dir - m.esq) * 1280 * longe) / c.foco };
}

/** As manchas do tamanho de gente e onde cada uma pisa, dentro do chão que a câmera mostra. Bicho e carro ficam de fora. */
export function pesNoChao(manchas: Mancha[], c: CameraCalibrada, chao: Retangulo[]): { mancha: Mancha; pe: NoChao }[] {
  return manchas.flatMap((mancha) => {
    const t = medirMancha(mancha, c);
    if (!t || !chao.some((r) => t.pe[0] > r.x - 0.5 && t.pe[0] < r.x + r.larg + 0.5 && t.pe[1] > r.z - 0.5 && t.pe[1] < r.z + r.fundo + 0.5)) return [];
    return t.altura > 0.8 && t.altura < 2.6 && t.largura > 0.12 && t.largura < 1.7 ? [{ mancha, pe: t.pe }] : [];
  });
}
