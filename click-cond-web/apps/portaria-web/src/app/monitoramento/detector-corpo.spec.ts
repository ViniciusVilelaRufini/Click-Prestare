import { dePontaCabeca, embrulhar, juntarSilhuetas } from './detector-corpo';
import { CAMERA_DE_PROVA, POSES, pessoaDeProva } from './poses-de-prova';

describe('juntarSilhuetas', () => {
  it('une as pessoas e mede cada uma', () => {
    const a = new Uint8Array(16);
    const b = new Uint8Array(16);
    a[5] = 255; // x 1, y 1
    a[9] = 200; // x 1, y 2
    b[3] = 255; // x 3, y 0
    const r = juntarSilhuetas([a, b, new Uint8Array(16)], 4, 4);
    expect([r.mascara[5], r.mascara[9], r.mascara[3], r.mascara[0]]).toEqual([255, 200, 255, 0]);
    expect(r.caixas).toEqual([{ esq: 0.25, dir: 0.5, topo: 0.25, base: 0.75 }, { esq: 0.75, dir: 1, topo: 0, base: 0.25 }, null]);
  });

  it('a mesma pessoa achada duas vezes conta uma; quem está atrás dela na fila continua contando', () => {
    const [L, A] = [40, 40];
    const bloco = (x0: number, x1: number, y0: number, y1: number) => Uint8Array.from({ length: L * A }, (_, i) => (i % L >= x0 && i % L < x1 && Math.floor(i / L) >= y0 && Math.floor(i / L) < y1 ? 255 : 0));
    const [frente, pedaco, atras] = [bloco(5, 25, 10, 40), bloco(8, 24, 22, 38), bloco(24, 32, 8, 30)];
    const { caixas } = juntarSilhuetas([pedaco, frente, atras], L, A);
    expect(caixas.map((c) => !!c)).toEqual([false, true, true]);
  });
});

describe('dePontaCabeca', () => {
  const metros = (pose = POSES['parado'], vira = 1) => pessoaDeProva(pose, CAMERA_DE_PROVA).corpo.pontos.map(({ m }) => ({ x: m[0] * vira, y: m[1] * vira, z: m[2] }));

  it.each(Object.keys(POSES))('gente em pose de gente passa: %s', (nome) => expect(dePontaCabeca(metros(POSES[nome]))).toBe(false));
  it('deitada com a cabeça para o lado da câmera passa', () => {
    expect(dePontaCabeca(pessoaDeProva({ bacia: [0, 0.7, 0], inclina: [Math.PI / 2, 0], tornozelos: [[-0.1, 0.7, -0.8], [0.1, 0.7, -0.8]] }, CAMERA_DE_PROVA).corpo.pontos.map(({ m }) => ({ x: m[0], y: m[1], z: m[2] })))).toBe(false);
  });
  it('alongando, com as mãos no chão, passa', () => {
    expect(dePontaCabeca(metros({ bacia: [0, 0.9, 0], inclina: [2.7, 0] }))).toBe(false);
  });
  it('microfone lido de cabeça para baixo não é gente', () => expect(dePontaCabeca(metros(POSES['parado'], -1))).toBe(true));
});

describe('embrulhar', () => {
  it('entrega junto a imagem em que achou os pontos, sem encolher; sem ninguém à vista, não copia', () => {
    const drawImage = jest.fn();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as any);
    let pessoas = 0;
    const lista = (v: any) => Array(pessoas).fill(v);
    const pose = { detectForVideo: () => ({ landmarks: lista([{ x: 0.5, y: 0.5 }]), worldLandmarks: lista([{ x: 0, y: 0, z: 0 }]), segmentationMasks: lista({ getAsUint8Array: () => new Uint8Array(4).fill(255) }), close: jest.fn() }), close: jest.fn() };
    const d = embrulhar(pose as any, { larg: 2, alt: 2, pessoas: 1, silhuetaMs: 90 });
    const fonte = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    expect(d.analisar(fonte, 0)!.quadro).toBeUndefined();
    pessoas = 1;
    d.analisar(fonte, 33);
    const { quadro } = d.analisar(fonte, 66)!;
    expect([quadro!.width, quadro!.height]).toEqual([1280, 720]);
    expect(drawImage).toHaveBeenLastCalledWith(quadro, 0, 0, 2, 2); // os pontos saem da mesma imagem
    jest.restoreAllMocks();
  });

  it('uma pessoa: esqueleto em toda leitura, silhueta só de vez em quando; muda o número de pessoas, busca na hora', () => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: jest.fn() } as any);
    let pessoas = 1;
    const buscar = jest.fn(() => new Uint8Array(4).fill(255));
    const lista = (v: any) => Array(pessoas).fill(v);
    const pose = { detectForVideo: () => ({ landmarks: lista([{ x: 0.5, y: 0.5 }]), worldLandmarks: lista([{ x: 0, y: 0, z: 0 }]), segmentationMasks: lista({ getAsUint8Array: buscar }), close: jest.fn() }), close: jest.fn() };
    const d = embrulhar(pose as any, { larg: 2, alt: 2, pessoas: 1, silhuetaMs: 90 });
    const fonte = document.createElement('canvas');
    const ns = [0, 33, 66, 99].map((t) => d.analisar(fonte, t)!.corpos.length);
    expect(ns).toEqual([1, 1, 1, 1]);
    expect(buscar).toHaveBeenCalledTimes(2);
    pessoas = 0;
    expect(d.analisar(fonte, 110)!.corpos).toHaveLength(0);
    pessoas = 1;
    expect(d.analisar(fonte, 120)!.corpos).toHaveLength(1);
    jest.restoreAllMocks();
  });
});
