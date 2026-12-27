import { CameraCalibrada, noQuadroDaCamera } from '../cena';
import { Movimento, pesNoChao } from './movimento';

const [W, H] = [160, 90];
const camera: CameraCalibrada = { foco: 850, distorcao: 0, posicao: [0, 3, 5], giro: 0, inclinacao: -0.45, rolagem: 0, alto: 720 };
const chao = [{ x: 0, z: 0, larg: 14, fundo: 10 }];

let semente = 1;
const chiado = () => ((semente = (semente * 16807) % 2147483647) / 2147483647 - 0.5) * 8;
/** Piso cinza com chiado e luz; caixas em pé (altura e largura em metros) nos pontos dados. */
function quadro(coisas: { x: number; z: number; alt?: number; larg?: number }[], luz = 0): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let i = 0; i < W * H; i++) for (let k = 0; k < 3; k++) px[i * 4 + k] = 120 + luz + chiado() + ((i % W) / W) * 30;
  for (const { x, z, alt = 1.7, larg = 0.5 } of coisas) {
    const [pe, cab, e, d] = [[x, 0, z], [x, alt, z], [x, 0, z - larg / 2], [x, 0, z + larg / 2]].map((p) => noQuadroDaCamera(p as [number, number, number], camera)!);
    for (let y = Math.max(0, Math.round(cab[1] * H)); y < Math.min(H, pe[1] * H); y++) for (let q = Math.round(e[0] * W); q < d[0] * W; q++) if (q >= 0 && q < W) px.fill(40 + luz, (y * W + q) * 4, (y * W + q) * 4 + 3);
  }
  return px;
}

describe('movimento na câmera IP', () => {
  let m: Movimento;
  let t: number;
  const ler = (...a: Parameters<typeof quadro>) => pesNoChao(m.ler(quadro(...a), W, H, (t += 350)), camera, chao).map((a) => a.pe);
  beforeEach(() => {
    m = new Movimento();
    t = 0;
    for (let i = 0; i < 5; i++) expect(ler([])).toEqual([]);
  });

  it('acompanha quem anda, com erro menor que meio metro, e some quando sai', () => {
    for (let i = 0; i < 12; i++) {
      const [x, z] = [5 + i * 0.35, 3 + i * 0.3];
      const pes = ler([{ x, z }]);
      expect(pes).toHaveLength(1);
      expect(Math.hypot(pes[0][0] - x, pes[0][1] - z)).toBeLessThan(0.5);
    }
    expect(ler([])).toEqual([]);
  });

  it('duas pessoas são duas', () => expect(ler([{ x: 6, z: 3 }, { x: 8, z: 7 }])).toHaveLength(2));

  it('bicho e carro não viram gente', () => {
    expect(ler([{ x: 6, z: 4, alt: 0.4, larg: 0.6 }])).toEqual([]);
    expect(ler([{ x: 9, z: 5, alt: 1.5, larg: 4 }])).toEqual([]);
  });

  it('acender a luz não enche a cena de gente', () => {
    expect(ler([], 60)).toEqual([]);
    expect(ler([], 60)).toEqual([]);
    expect(ler([{ x: 6, z: 4 }], 60)).toHaveLength(1);
  });

  it('o que fica parado vira paisagem, e tirar de lá não deixa fantasma', () => {
    for (let i = 0; i < 40; i++) ler([{ x: 6, z: 4 }]);
    expect(ler([{ x: 6, z: 4 }])).toEqual([]);
    for (let i = 0; i < 40; i++) ler([]);
    expect(ler([])).toEqual([]);
    expect(ler([{ x: 7, z: 5 }])).toHaveLength(1);
  });

  it('fora do chão da câmera não conta', () => expect(pesNoChao([{ esq: 0.4, dir: 0.5, topo: 0.2, base: 0.21 }], camera, chao)).toEqual([]));
});
