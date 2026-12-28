import type { PontoCorpo } from './corpo';
import { ROUPA_NEUTRA, juntarRoupa, lerRoupa, lerRoupaDeLonge } from './roupa';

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

  /** Põe um rosto e as canelas na cena: a pessoa inteira, de frente. */
  function inteira({ cabelo = [60, 35, 20], canela = [190, 140, 110], rosto = [190, 140, 110], peito = [30, 60, 180], coxa = [20, 20, 24] } = {}) {
    const { px, corpo } = cena();
    const pintar = (x0: number, y0: number, x1: number, y1: number, cor: number[]) => {
      for (let y = Math.floor(y0 * H); y < y1 * H; y++) for (let x = Math.floor(x0 * W); x < x1 * W; x++) cor.forEach((v, k) => (px[(y * W + x) * 4 + k] = v));
    };
    pintar(0.4, 0.2, 0.6, 0.55, peito);
    pintar(0.4, 0.55, 0.6, 0.76, coxa);
    pintar(0.45, 0.02, 0.55, 0.1, cabelo);
    pintar(0.45, 0.1, 0.55, 0.18, rosto);
    pintar(0.4, 0.76, 0.6, 1, canela);
    for (const [i, x, y] of [[0, 0.5, 0.135], [2, 0.515, 0.12], [5, 0.485, 0.12], [9, 0.51, 0.16], [10, 0.49, 0.16], [27, 0.56, 0.97], [28, 0.44, 0.97]]) corpo.pontos[i] = { x, y, m: [0, 0, 0], visivel: 1 };
    return lerRoupa(px, W, H, corpo, null);
  }

  it('lê a cor da pele, do cabelo e vê a bermuda', () => {
    const r = inteira();
    expect(r.pele?.map((v) => Math.round(srgb(v)))).toEqual([190, 140, 110]);
    expect(srgb(r.cabelo![0])).toBeCloseTo(60, 0);
    expect(r.perna).toBe(0);
    expect(inteira({ canela: [20, 20, 24] }).perna).toBe(1);
    expect(inteira({ canela: [240, 240, 240] }).perna).toBe(0); // meia clara com bermuda
    expect(inteira({ canela: [110, 20, 20] }).perna).toBe(1); // bota escura não é bermuda
  });

  it('pele negra em luz normal continua como é; no escuro, a cor lida não vale', () => {
    expect(inteira({ rosto: [105, 70, 52] }).pele?.map((v) => Math.round(srgb(v)))).toEqual([105, 70, 52]);
    const escuro = inteira({ rosto: [30, 14, 12] }).pele!;
    escuro.forEach((v, k) => expect(Math.abs(v - ROUPA_NEUTRA.pele[k])).toBeLessThan(0.2));
  });

  it('sem camisa: aparece com camiseta clara de manga curta, nunca com o peito nu', () => {
    for (const peito of [[190, 140, 110], [160, 108, 84], [205, 150, 125]]) {
      const r = inteira({ peito });
      const [a, b, c] = r.camisa!;
      expect(Math.min(a, b, c)).toBeGreaterThan(0.5);
      expect(Math.max(a, b, c) - Math.min(a, b, c)).toBeLessThan(0.05);
      expect(r.manga).toBe(0);
    }
    expect(srgb(inteira({ peito: [200, 40, 40] }).camisa![0])).toBeCloseTo(200, 0); // camisa vermelha continua vermelha
    expect(srgb(inteira({ peito: [225, 215, 200] }).camisa![0])).toBeCloseTo(225, 0); // e a creme, creme
  });

  it('sem camisa sob a luz do monitor: o peito lido em outro tom não vira camiseta cor de pele', () => {
    // Lido ao vivo em 27/12/2026: rosto e peito da mesma pessoa.
    const [pele, peito] = [[0.17, 0.08, 0.06], [0.18, 0.12, 0.09]] as [number, number, number][];
    let r = juntarRoupa(undefined, { pele, camisa: peito, manga: 1 })!;
    for (let k = 0; k < 30; k++) r = juntarRoupa(r, { pele, camisa: peito, manga: 1 })!;
    expect(Math.min(...r.camisa)).toBeGreaterThan(0.5);
  });

  it('short curto não deixa a calça da cor da pele', () => {
    const r = inteira({ coxa: [190, 140, 110] });
    expect(Math.max(...r.calca!)).toBeLessThan(0.1);
    expect(r.perna).toBe(0);
  });

  it('de costas e sem camisa, vale a pele que já se conhecia', () => {
    const antes = { ...ROUPA_NEUTRA, pele: [0.5, 0.25, 0.15] as [number, number, number], camisa: [0.6, 0.6, 0.6] as [number, number, number] };
    const r = juntarRoupa(antes, { camisa: [0.4, 0.2, 0.12], manga: 1 })!;
    expect(r.camisa[2]).toBeGreaterThan(0.55);
    expect(r.manga).toBe(0);
  });

  it('de longe, a camisa vem do alto e a calça de baixo', () => {
    const { px } = cena();
    const r = lerRoupaDeLonge(px, W, H, { esq: 0.4, dir: 0.6, topo: 0.02, base: 0.95 });
    expect(srgb(r.camisa![2])).toBeCloseTo(180, 0);
    expect(Math.max(...r.calca!)).toBeLessThan(0.05);
    expect(lerRoupaDeLonge(px, W, H, { esq: 0.4, dir: 0.405, topo: 0.5, base: 0.51 })).toEqual({});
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
    expect(juntarRoupa(azul, {})).toEqual(azul);
    expect(juntarRoupa(undefined, { calca: [0.1, 0.1, 0.1] })).toBeUndefined();
  });
});
