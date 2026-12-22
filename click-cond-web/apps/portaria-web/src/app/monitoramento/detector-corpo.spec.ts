import { embrulhar, juntarSilhuetas } from './detector-corpo';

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
});

describe('embrulhar', () => {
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
