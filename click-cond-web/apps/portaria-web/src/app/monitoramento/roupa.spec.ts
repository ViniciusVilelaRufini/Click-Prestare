import type { PontoCorpo } from './corpo';
import { juntarRoupa, lerRoupa } from './roupa';

const [W, H] = [160, 90];
const srgb = (v: number) => v ** (1 / 2.2) * 255;

/** Pessoa de frente: camisa azul, calça preta, braços de pele. */
function cena({ manga = false, pernas = true } = {}) {
  const px = new Uint8ClampedArray(W * H * 4).fill(200);
  const pintar = (x0: number, y0: number, x1: number, y1: number, cor: number[]) => {
    for (let y = Math.floor(y0 * H); y < y1 * H; y++) for (let x = Math.floor(x0 * W); x < x1 * W; x++) cor.forEach((v, k) => (px[(y * W + x) * 4 + k] = v));
  };
  const [azul, preto, pele] = [[30, 60, 180], [20, 20, 24], [190, 140, 110]];
  pintar(0.4, 0.2, 0.6, 0.55, azul);
  pintar(0.4, 0.55, 0.6, 0.95, preto);
  for (const x of [0.3, 0.66]) pintar(x, 0.35, x + 0.05, 0.6, manga ? azul : pele);
  const pontos: PontoCorpo[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, m: [0, 0, 0], visivel: 0 }));
  const por = (i: number, x: number, y: number, visivel = 1) => (pontos[i] = { x, y, m: [0, 0, 0], visivel });
  por(11, 0.6, 0.2), por(12, 0.4, 0.2), por(23, 0.57, 0.56), por(24, 0.43, 0.56);
  por(13, 0.685, 0.36), por(14, 0.325, 0.36), por(15, 0.685, 0.58), por(16, 0.325, 0.58);
  por(25, 0.56, 0.75, pernas ? 1 : 0), por(26, 0.44, 0.75, pernas ? 1 : 0);
  return { px, corpo: { pontos } };
}

describe('lerRoupa', () => {
  it('lê a cor da camisa e da calça e vê que a manga é curta', () => {
    const { px, corpo } = cena();
    const r = lerRoupa(px, W, H, corpo, null);
    expect(r.camisa?.map((v) => Math.round(srgb(v)))).toEqual([43, 60, 180]); // o vermelho escuro tem piso
    expect(Math.max(...(r.calca ?? [1]))).toBeLessThan(0.05);
    expect(r.manga).toBe(0);
  });

  it('manga comprida: o antebraço tem a cor da camisa', () => {
    const { px, corpo } = cena({ manga: true });
    expect(lerRoupa(px, W, H, corpo, null).manga).toBe(1);
  });

  it('pernas atrás da mesa: não inventa a cor da calça', () => {
    const { px, corpo } = cena({ pernas: false });
    expect(lerRoupa(px, W, H, corpo, null).calca).toBeUndefined();
  });

  it('contra a janela: a camiseta branca continua clara e de manga curta, mesmo sem ver o punho', () => {
    // Cores lidas de uma pessoa de verdade contra a luz: rosto, camiseta branca e braço.
    const { px, corpo } = cena();
    const pintar = (x0: number, y0: number, x1: number, y1: number, cor: number[]) => {
      for (let y = Math.floor(y0 * H); y < y1 * H; y++) for (let x = Math.floor(x0 * W); x < x1 * W; x++) cor.forEach((v, k) => (px[(y * W + x) * 4 + k] = v));
    };
    pintar(0.4, 0.2, 0.6, 0.55, [101, 71, 57]);
    pintar(0.45, 0.02, 0.55, 0.18, [48, 19, 17]);
    for (const x of [0.3, 0.66]) pintar(x, 0.3, x + 0.05, 0.6, [82, 36, 22]);
    for (const [i, x, y] of [[0, 0.5, 0.1], [2, 0.52, 0.08], [5, 0.48, 0.08], [9, 0.51, 0.13], [10, 0.49, 0.13]]) corpo.pontos[i] = { x, y, m: [0, 0, 0], visivel: 1 };
    for (const i of [15, 16]) corpo.pontos[i].visivel = 0.2;
    for (const [i, x] of [[11, 0.66], [12, 0.34]]) corpo.pontos[i].x = x;
    const r = lerRoupa(px, W, H, corpo, [0.82, 0.8, 0.9]);
    const [vermelho, verde, azul] = r.camisa!.map(srgb);
    expect(Math.min(vermelho, verde, azul)).toBeGreaterThan(130);
    expect(Math.max(vermelho, verde) - azul).toBeLessThan(35);
    expect(r.manga).toBe(0);
  });

  it('desconta o quanto a câmera clareia a cena', () => {
    const { px, corpo } = cena();
    const normal = lerRoupa(px, W, H, corpo, null).camisa!;
    const clara = lerRoupa(px, W, H, corpo, [1.5, 1.5, 1.5]).camisa!;
    expect(clara[2]).toBeLessThan(normal[2] * 0.5);
  });

  it('uma leitura estranha quase não muda a cor; sem ver a camisa, nada muda', () => {
    const azul = juntarRoupa(undefined, { camisa: [0.1, 0.1, 0.6] })!;
    expect(juntarRoupa(azul, { camisa: [0.8, 0.8, 0.8] })!.camisa[0]).toBeLessThan(0.25);
    expect(juntarRoupa(azul, {})).toBe(azul);
    expect(juntarRoupa(undefined, { calca: [0.1, 0.1, 0.1] })).toBeUndefined();
  });
});
