import { LIMITES_GUIA, RostoNoQuadro, nitidezLaplaciano } from '../shared/rosto-guia/dica-rosto';

export type FonteDeQuadro = HTMLCanvasElement | HTMLVideoElement;

/** Largura mínima do rosto, em pixels da câmera, para perguntar quem é. */
export const ROSTO_MIN_PX = 80;
/** Em volta do rosto, em larguras dele. */
const FOLGA = 0.4;
const LADO_MAX = 480;
const LADO_NITIDEZ = 64;

export const medidasDaFonte = (f: FonteDeQuadro) => ('videoWidth' in f ? { w: f.videoWidth, h: f.videoHeight } : { w: f.width, h: f.height });

/** Quanto o rosto está de frente: 1 = de frente, 0 = de lado. Sem medida, no meio. */
export const deFrente = (r: RostoNoQuadro) => Math.max(0, 1 - Math.abs(r.giro ?? 0.25) / 0.7);

/** Nota do rosto para comparar um momento com outro e uma câmera com outra. */
export const notaDoRosto = (r: RostoNoQuadro, larguraDoQuadro: number) => r.larg * larguraDoQuadro * deFrente(r);

/** Dá para perguntar quem é com este rosto? */
export function serveParaNome(r: RostoNoQuadro, larguraDoQuadro: number, nitidez: number): boolean {
  return r.larg * larguraDoQuadro >= ROSTO_MIN_PX && Math.abs(r.giro ?? 0) <= LIMITES_GUIA.giroMax && nitidez >= LIMITES_GUIA.nitidezMin;
}

/** Só o rosto e um pouco em volta, nunca a cena. null = quadro indisponível. */
export function recortarRosto(fonte: FonteDeQuadro, r: RostoNoQuadro): HTMLCanvasElement | null {
  const { w, h } = medidasDaFonte(fonte);
  const x = Math.max(0, (r.esq - r.larg * FOLGA) * w);
  const y = Math.max(0, (r.topo - r.alt * FOLGA) * h);
  const l = Math.min(w - x, r.larg * (1 + 2 * FOLGA) * w);
  const a = Math.min(h - y, r.alt * (1 + 2 * FOLGA) * h);
  if (!(l >= 2 && a >= 2)) return null;
  const k = Math.min(1, LADO_MAX / Math.max(l, a));
  const c = document.createElement('canvas');
  c.width = Math.round(l * k);
  c.height = Math.round(a * k);
  c.getContext('2d')?.drawImage(fonte, x, y, l, a, 0, 0, c.width, c.height);
  return c;
}

/** Nitidez do recorte, na mesma régua do guia de foto do cadastro. */
export function nitidezDoRecorte(recorte: HTMLCanvasElement): number {
  const c = document.createElement('canvas');
  c.width = LADO_NITIDEZ;
  c.height = Math.max(3, Math.round((LADO_NITIDEZ * recorte.height) / recorte.width));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0;
  ctx.drawImage(recorte, 0, 0, c.width, c.height);
  const p = ctx.getImageData(0, 0, c.width, c.height).data;
  const cinza = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0; i < cinza.length; i++) cinza[i] = 0.299 * p[4 * i] + 0.587 * p[4 * i + 1] + 0.114 * p[4 * i + 2];
  return nitidezLaplaciano(cinza, c.width, c.height);
}
