import { mover } from './alinhamento';
import { CameraCalibrada, Ponto, baseDaCamera } from './cena';
import { Amostra, LARG_SEGUE, ALT_SEGUE, SeguidorDeCamera } from './seguidor';

const camera: CameraCalibrada = { foco: 953, distorcao: -0.2, posicao: [0, 1.2, 0], giro: 0.2, inclinacao: -0.1, rolagem: 0.01 };

/** Sala de 4 × 3 × 4 m com manchas em cada parede; a câmera fica dentro dela. */
const LADOS: [Ponto, Ponto] = [[-1, 0, -2], [3, 3, 2]];
function raio(de: Ponto, d: Ponto): number {
  let t = Infinity;
  for (let e = 0; e < 3; e++) if (d[e]) t = Math.min(t, ((d[e] > 0 ? LADOS[1][e] : LADOS[0][e]) - de[e]) / d[e]);
  return t;
}
const mancha = (p: Ponto) => {
  const onda = (v: number, f: number) => Math.tanh(4 * Math.sin(f * v));
  return 125 + 38 * onda(p[0] + 0.3 * p[1], 7) + 34 * onda(p[1] - 0.2 * p[2], 9) + 30 * onda(p[2] + 0.5 * p[0] * p[1], 6);
};

interface Extra {
  luz?: number;
  gente?: { x: number; larg: number; fase: number };
  /** Contraste do cenário: parede lisa tem pouco. */
  contraste?: number;
  /** Faixas da lâmpada (50/60 Hz) rolando na imagem: a posição delas, em voltas. */
  faixas?: number;
  forca?: number;
}

/** O que a câmera `c` enxerga da sala, com 3 × 3 amostras por ponto. */
function foto(c: CameraCalibrada, { luz = 1, gente, contraste = 1, faixas, forca = 0.14 }: Extra = {}): Amostra {
  const b = baseDaCamera(c);
  const px = new Uint8ClampedArray(LARG_SEGUE * ALT_SEGUE * 4);
  for (let y = 0; y < ALT_SEGUE; y++) for (let x = 0; x < LARG_SEGUE; x++) {
    let soma = 0;
    for (let s = 0; s < 9; s++) {
      const [sx, sy] = [x + ((s % 3) + 0.5) / 3, y + (Math.floor(s / 3) + 0.5) / 3];
      if (gente && sx / LARG_SEGUE > gente.x && sx / LARG_SEGUE < gente.x + gente.larg) {
        soma += 120 + 90 * Math.sin(sx * 0.7 + gente.fase) * Math.sin(sy * 0.5 - gente.fase);
        continue;
      }
      const [u, v] = [((sx / LARG_SEGUE) * 1280 - 640) / c.foco, (360 - (sy / ALT_SEGUE) * 720) / c.foco];
      let [p, q] = [u, v];
      for (let i = 0; i < 12; i++) {
        const k = 1 + c.distorcao * (p * p + q * q);
        [p, q] = [u / k, v / k];
      }
      const d = [0, 1, 2].map((i) => b.frente[i] + b.direita[i] * p + b.cima[i] * q) as Ponto;
      const t = raio(c.posicao, d);
      soma += 125 + contraste * (mancha([0, 1, 2].map((i) => c.posicao[i] + d[i] * t) as Ponto) - 125);
    }
    const lampada = faixas === undefined ? 1 : 1 + forca * Math.sin(2 * Math.PI * ((3 * y) / ALT_SEGUE + faixas));
    px.fill((soma / 9) * luz * lampada, (y * LARG_SEGUE + x) * 4, (y * LARG_SEGUE + x) * 4 + 3);
    px[(y * LARG_SEGUE + x) * 4 + 3] = 255;
  }
  return px;
}

/** A distância que o molde dá para cada direção. */
const fundoDe = (c: CameraCalibrada) => {
  const b = baseDaCamera(c);
  return (u: number, v: number) => raio(c.posicao, [0, 1, 2].map((i) => b.frente[i] + b.direita[i] * u + b.cima[i] * v) as Ponto);
};

const graus = (a: CameraCalibrada, b: CameraCalibrada) => (Math.max(Math.abs(a.giro - b.giro), Math.abs(a.inclinacao - b.inclinacao), Math.abs(a.rolagem - b.rolagem)) * 180) / Math.PI;
const cm = (a: CameraCalibrada, b: CameraCalibrada) => Math.hypot(...a.posicao.map((v, i) => v - b.posicao[i])) * 100;

function comecar(extra?: Extra): SeguidorDeCamera {
  const s = new SeguidorDeCamera();
  s.fixar(foto(camera, extra), camera, fundoDe(camera));
  return s;
}

describe('acompanhar a câmera quadro a quadro', () => {
  it('câmera parada não treme, nem com a luz mudando', () => {
    const s = comecar();
    for (const luz of [1, 0.8, 1.2]) expect(s.seguir(foto(camera, { luz }))).toEqual({ situacao: 'parada' });
  });

  it.each([1, 0.3])('faixas da lâmpada rolando na imagem não são a câmera subindo (contraste %s)', (contraste) => {
    const s = comecar({ contraste, faixas: 0 });
    for (let k = 1; k <= 12; k++) expect(s.seguir(foto(camera, { contraste, faixas: 0.045 * k })).situacao).toBe('parada');
  });

  it('com as faixas rolando ainda percebe a câmera inclinando', () => {
    const s = comecar({ contraste: 0.4, faixas: 0, forca: 0.06 });
    const agora = mover(camera, [0.02, 0.05, 0], [0, 0, 0]);
    const r = s.seguir(foto(agora, { contraste: 0.4, faixas: 0.3, forca: 0.06 }));
    expect(r.situacao).toBe('mexeu');
    if (r.situacao === 'mexeu') expect(graus(r.camera, agora)).toBeLessThan(0.6);
  });

  it.each([
    ['um esbarrão pequeno', [0.01, -0.006, 0.004]],
    ['um giro de 6 graus', [0.1, 0.02, 0]],
    ['um tranco de 14 graus entre duas imagens', [-0.24, 0.05, 0.02]],
  ] as [string, Ponto][])('acha %s já na primeira imagem', (_, giro) => {
    const agora = mover(camera, giro, [0, 0, 0]);
    const r = comecar().seguir(foto(agora));
    expect(r.situacao).toBe('mexeu');
    if (r.situacao === 'mexeu') expect(graus(r.camera, agora)).toBeLessThan(0.35);
  });

  it('acompanha a câmera arrastada pela mesa, não só girada', () => {
    const s = comecar();
    let certa = camera;
    let achada = camera;
    for (let k = 0; k < 10; k++) {
      certa = mover(certa, [0.012, -0.002, 0], [0.012, 0.004, 0.006]);
      const r = s.seguir(foto(certa));
      if (r.situacao === 'mexeu') achada = r.camera;
      if (s.pedeNovaBase) s.fixar(foto(certa), achada, fundoDe(achada));
    }
    expect(cm(certa, camera)).toBeGreaterThan(12);
    expect(cm(achada, certa)).toBeLessThan(3);
    expect(graus(achada, certa)).toBeLessThan(0.6);
  });

  it('pessoa se mexendo na frente não arrasta o cenário', () => {
    const s = comecar({ gente: { x: 0.3, larg: 0.35, fase: 0 } });
    for (let k = 1; k < 8; k++) expect(s.seguir(foto(camera, { gente: { x: 0.3 + 0.02 * k, larg: 0.35, fase: k } })).situacao).toBe('parada');
  });

  it('com a pessoa na frente ainda percebe a câmera girando', () => {
    const s = comecar({ gente: { x: 0.3, larg: 0.3, fase: 0 } });
    const agora = mover(camera, [0.05, 0.01, 0], [0, 0, 0]);
    const r = s.seguir(foto(agora, { gente: { x: 0.33, larg: 0.3, fase: 1 } }));
    expect(r.situacao).toBe('mexeu');
    if (r.situacao === 'mexeu') expect(graus(r.camera, agora)).toBeLessThan(0.5);
  });

  it('lente tampada: diz que se perdeu e não chuta', () => {
    const s = comecar();
    const preta = new Uint8ClampedArray(LARG_SEGUE * ALT_SEGUE * 4).fill(12);
    expect(s.seguir(preta).situacao).toBe('perdida');
    expect(s.seguir(foto(camera)).situacao).toBe('parada');
  });

  it('é leve: cabe folgado entre dois quadros', () => {
    const s = comecar();
    const quadros = Array.from({ length: 10 }, (_, k) => foto(mover(camera, [0.004 * k, 0, 0], [0, 0, 0])));
    quadros.forEach((q) => s.seguir(q)); // aquece
    const t = performance.now();
    for (let v = 0; v < 5; v++) quadros.forEach((q) => s.seguir(q));
    expect((performance.now() - t) / 50).toBeLessThan(16);
  });
});
