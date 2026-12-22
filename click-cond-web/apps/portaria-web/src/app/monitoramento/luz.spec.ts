import { REGIOES, corDaRoupa, ganhoDaCamera, ganhoPorRegiao, luzDaCena, realceDaPele, soCabelo } from './luz';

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

  it('camiseta clara sob luz avermelhada continua clara; roupa colorida mantém a cor', () => {
    const [r, , b] = corDaRoupa([[0.48, 0.34, 0.27]], [0.41, 0.15, 0.11]);
    expect(Math.abs(r - b)).toBeLessThan(0.08);
    const vermelha = corDaRoupa([[0.8, 0.1, 0.1]], [0.74, 0.58, 0.48]);
    expect(vermelha[0]).toBeGreaterThan(vermelha[1] * 5);
  });

  it('roupa cinza continua cinza mesmo com o rosto avermelhado', () => {
    const c = corDaRoupa([[0.3, 0.3, 0.3]], [0.41, 0.16, 0.115]);
    expect(Math.max(...c) - Math.min(...c)).toBeLessThan(0.01);
  });

  it('sem camisa, o corpo fica com a mesma cor do rosto', () => {
    const pele: [number, number, number] = [0.41, 0.16, 0.115];
    const f = realceDaPele(pele);
    corDaRoupa([pele], pele).forEach((v, k) => expect(v).toBeCloseTo(pele[k] * f[k]));
  });

  it('leitura do cabelo que cai na testa não conta', () => {
    expect(soCabelo([[0.4, 0.16, 0.11], [0.05, 0.03, 0.03], [0.6, 0.5, 0.2]], [0.41, 0.16, 0.115])).toEqual([[0.05, 0.03, 0.03]]);
  });

  it('a pele avermelhada pela tela volta ao tom natural sem ficar mais clara', () => {
    const pele = [0.41, 0.16, 0.115];
    const certa = realceDaPele([0.41, 0.16, 0.115]).map((v, k) => v * pele[k]);
    expect(certa[0] / certa[2]).toBeLessThan(2.6);
    expect(certa[0] + certa[1] + certa[2]).toBeCloseTo(0.685);
    expect(realceDaPele(null)).toEqual([1, 1, 1]);
  });
});
