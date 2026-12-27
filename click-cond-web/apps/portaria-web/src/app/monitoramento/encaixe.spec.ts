import { CameraCalibrada, noQuadroDaCamera } from './cena';
import { ParDePontos, chaoNoPonto, encaixarCamera } from './encaixe';

/** Sorteio sempre igual. */
const sorteio = (s: number) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const camera = (m: Partial<CameraCalibrada> = {}): CameraCalibrada => ({ foco: 800, distorcao: 0, posicao: [2, 3, 1], giro: 0.8, inclinacao: -0.5, rolagem: 0.02, alto: 720, ...m });
/** Quatro toques espalhados na metade de baixo da imagem, com a mão tremendo. */
const tocar = (c: CameraCalibrada, tremor = 0, r = sorteio(7), quais: [number, number][] = [[0.15, 0.92], [0.85, 0.9], [0.75, 0.5], [0.25, 0.48]]): ParDePontos[] =>
  quais.map(([u, v]) => ({ naImagem: [u + ((r() - 0.5) * 2 * tremor) / 1280, v + ((r() - 0.5) * 2 * tremor) / (c.alto ?? 720)], noChao: chaoNoPonto([u, v], c)! }));

describe('encaixe da câmera por pontos do chão', () => {
  it('o ponto do chão volta para o mesmo ponto da imagem, com lente curva também', () => {
    for (const c of [camera(), camera({ distorcao: -0.15, rolagem: 0.2 }), camera({ alto: 960, giro: -2.4 })]) {
      const q = chaoNoPonto([0.3, 0.7], c)!;
      const [u, v] = noQuadroDaCamera([q[0], 0, q[1]], c)!;
      expect(u).toBeCloseTo(0.3, 3);
      expect(v).toBeCloseTo(0.7, 3);
    }
    expect(chaoNoPonto([0.5, 0.01], camera({ inclinacao: -0.1 }))).toBeNull();
  });

  it.each([
    ['portaria', camera()],
    ['garagem, longe da origem da planta', camera({ posicao: [60, 3.5, -45], giro: -2.2, inclinacao: -0.35, foco: 1100 })],
    ['quase de cima', camera({ inclinacao: -1.3 })],
    ['4:3 e lente aberta', camera({ alto: 960, foco: 560, inclinacao: -0.7 })],
  ])('%s: toques exatos acham a câmera', (_, c) => {
    const e = encaixarCamera(tocar(c), c.alto);
    if (!e.ok) throw new Error(e.motivo);
    // A lente comum puxa um pouco: a conta é aproximada, o chão é que tem de bater.
    expect(e.erro).toBeLessThan(2);
    for (const p of [[0.5, 0.7], [0.3, 0.8], [0.6, 0.55]] as [number, number][]) {
      const [a, b] = [chaoNoPonto(p, c)!, chaoNoPonto(p, e.camera)!];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.1);
    }
  });

  it('com a mão tremendo 5 pontos, a pessoa cai a até 0,5 m do lugar, a até 10 m da câmera', () => {
    const r = sorteio(42);
    const erros: number[] = [];
    for (let i = 0; i < 150; i++) {
      const c = camera({ foco: 550 + r() * 700, posicao: [r() * 40, 2.4 + r() * 2, r() * 40], giro: r() * 6.28, inclinacao: -0.35 - r() * 0.5, rolagem: (r() - 0.5) * 0.08 });
      const pares = tocar(c, 5, r);
      if (pares.some((p) => Math.hypot(p.noChao[0] - c.posicao[0], p.noChao[1] - c.posicao[2]) > 14)) continue;
      const e = encaixarCamera(pares);
      if (!e.ok) throw new Error(`${e.motivo} ${JSON.stringify(c)}`);
      for (const q of [[0.5, 0.75], [0.35, 0.6], [0.65, 0.55]] as [number, number][]) {
        const [a, b] = [chaoNoPonto(q, c)!, chaoNoPonto(q, e.camera)!];
        if (Math.hypot(a[0] - c.posicao[0], a[1] - c.posicao[2]) <= 10) erros.push(Math.hypot(a[0] - b[0], a[1] - b[1]));
      }
    }
    expect(erros.length).toBeGreaterThan(150);
    expect(Math.max(...erros)).toBeLessThan(0.5);
  });

  it('recusa o que não dá para usar, dizendo por quê', () => {
    const c = camera();
    const bons = tocar(c);
    const motivo = (p: ParDePontos[]) => {
      const e = encaixarCamera(p);
      return e.ok ? 'aceitou' : e.motivo;
    };
    expect(motivo(bons.slice(0, 3))).toContain('Faltam 1');
    expect(motivo(tocar(c, 0, undefined, [[0.1, 0.9], [0.3, 0.9], [0.6, 0.9], [0.9, 0.9]]))).toContain('em linha');
    expect(motivo(bons.map((p) => ({ ...p, naImagem: bons[0].naImagem })))).toContain('muito juntos');
    const trocado = bons.map((p, i) => ({ ...p, noChao: bons[[1, 0, 2, 3][i]].noChao }));
    expect(motivo(trocado)).toContain('não combinam');
    const espelhado = bons.map((p) => ({ ...p, noChao: [-p.noChao[0], p.noChao[1]] as [number, number] }));
    expect(motivo(espelhado)).toContain('não combinam');
  });

  it('um 5º ponto ruim entre bons denuncia o erro', () => {
    const c = camera();
    const p = tocar(c, 0, undefined, [[0.15, 0.92], [0.85, 0.9], [0.75, 0.5], [0.25, 0.48], [0.5, 0.7]]);
    const bom = encaixarCamera(p);
    p[4] = { ...p[4], noChao: [p[4].noChao[0] + 1.5, p[4].noChao[1]] };
    const ruim = encaixarCamera(p);
    expect(bom.ok && bom.erro < 2).toBe(true);
    expect(!ruim.ok || ruim.erro > 10).toBe(true);
  });
});
