import { RitmoDoDesenho } from './ritmo-desenho';

describe('RitmoDoDesenho', () => {
  const contar = (r: RitmoDoDesenho, passo: number, gente: boolean, de = 0) => {
    let n = 0;
    for (let t = de; t < de + 3_000; t += passo) if (r.desenhar(t, gente)) n++;
    return n / 3;
  };

  it('com gente desenha a cada atualização; vazia, 30 por segundo', () => {
    expect(contar(new RitmoDoDesenho(), 16.67, true)).toBeGreaterThan(58);
    expect(contar(new RitmoDoDesenho(), 16.67, false)).toBeLessThan(32);
  });

  it('monitor de 144 Hz não faz desenhar à toa', () => {
    expect(contar(new RitmoDoDesenho(), 6.94, true)).toBeLessThan(75);
  });

  it('placa fraca: desiste do ritmo cheio por um tempo e tenta de novo', () => {
    const r = new RitmoDoDesenho();
    contar(r, 45, true);
    expect(contar(r, 16.67, true, 3_000)).toBeLessThan(32);
    expect(contar(r, 16.67, true, 30_000)).toBeGreaterThan(55);
  });
});
