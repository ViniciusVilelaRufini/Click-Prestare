import { TRACOS } from './cabeca';
import { Corpo, PontoCorpo } from './corpo';
import { comTracosFinos, lerComDetector } from './rosto-fino';

const [W, H] = [1280, 720];
/** Rosto de frente no meio da imagem, 1000 px por metro; a direita da pessoa fica à esquerda na imagem. */
const naImagem = (i: number) => ({ x: 640 - (TRACOS[i][0] * -1000), y: 360 - TRACOS[i][1] * 1000 });
const rosto = (dx = 0, dy = 0): PontoCorpo[] =>
  Array.from({ length: 33 }, (_, i) => {
    const q = i < 11 ? naImagem(i) : { x: 640, y: 600 };
    return { x: (q.x + dx) / W, y: (q.y + dy) / H, m: [0, 0, 0], visivel: 0.9 };
  });
const finos = { olhoEsquerdo: naImagem(2), olhoDireito: naImagem(5), nariz: naImagem(0), boca: { x: 640, y: 400 } };

describe('rosto fino', () => {
  it('pontos atrasados voltam para cima do rosto; o resto do corpo não muda', () => {
    const r = comTracosFinos(rosto(15, 6), finos, W, H);
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      expect(r[i].x * W).toBeCloseTo(naImagem(i).x, 3);
      expect(r[i].y * H).toBeCloseTo(naImagem(i).y, 3);
    }
    expect(r[11].x * W).toBeCloseTo(655);
  });

  it('rosto longe demais é de outra pessoa: fica como estava', () => {
    const p = rosto(200, 0);
    expect(comTracosFinos(p, finos, W, H)).toBe(p);
  });

  it('acha o rosto no recorte da cabeça e devolve na medida da imagem; sem rosto, o corpo volta igual', () => {
    const drawImage = jest.fn();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage, fillRect: jest.fn() } as any);
    let ha = true;
    const detect = () => {
      const [, x0, y0, lado] = drawImage.mock.calls.at(-1)!;
      const k = [finos.olhoDireito, finos.olhoEsquerdo, finos.nariz, finos.boca].map((q) => ({ x: (q.x - x0) / lado, y: (q.y - y0) / lado }));
      return { detections: ha ? [{ keypoints: k }] : [] };
    };
    const leitor = lerComDetector({ detect, close: jest.fn() } as any);
    const corpo = { pontos: rosto(12, -8), caixa: { esq: 0, dir: 1, topo: 0, base: 1 } } as Corpo;
    const imagem = Object.assign(document.createElement('canvas'), { width: W, height: H });
    expect(leitor.acertar(corpo, imagem).pontos[0].x * W).toBeCloseTo(640, 3);
    ha = false;
    expect(leitor.acertar(corpo, imagem)).toBe(corpo);
    jest.restoreAllMocks();
  });
});
