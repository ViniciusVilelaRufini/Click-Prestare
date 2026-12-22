import { juntarSilhuetas } from './detector-corpo';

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
