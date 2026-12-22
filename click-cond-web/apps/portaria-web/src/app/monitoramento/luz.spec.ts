import { REGIOES, ganhoDaCamera, ganhoPorRegiao, luzDaCena } from './luz';

const imagem = (lado: number, cor: (i: number) => [number, number, number]) => {
  const v = new Uint8Array(lado * lado * 4);
  for (let i = 0; i < lado * lado; i++) v.set([...cor(i), 255], i * 4);
  return v;
};

describe('luz da cena', () => {
  const lado = REGIOES * 4;
  const molde = imagem(lado, () => [100, 100, 100]);

  it('mede o quanto a câmera clareia, sem se enganar com um objeto novo', () => {
    const vista = imagem(lado, (i) => (i % 5 === 0 ? [10, 10, 10] : [150, 120, 100]));
    const g = ganhoDaCamera(vista, molde)!;
    expect([g[0], g[1], g[2]].map((v) => +v.toFixed(2))).toEqual([1.5, 1.2, 1]);
  });

  it('sem o que comparar, não inventa', () => {
    expect(ganhoDaCamera(new Uint8Array(molde.length), molde)).toBeNull();
  });

  it('a região clara tem ganho maior que a escura', () => {
    const vista = imagem(lado, (i) => (i % lado < lado / 2 ? [80, 80, 80] : [130, 130, 130]));
    const r = ganhoPorRegiao(vista, molde, [1, 1, 1]);
    expect(r).toHaveLength(REGIOES * REGIOES);
    expect(r[0][0]).toBeLessThan(0.9);
    expect(r[REGIOES - 1][0]).toBeGreaterThan(1.2);
  });

  it('sem câmera, o molde fica como nas fotos', () => {
    expect(luzDaCena([null, null])).toEqual([1, 1, 1]);
    expect(luzDaCena([[0.5, 0.5, 0.5], null])[0]).toBeCloseTo(0.5);
  });
});
