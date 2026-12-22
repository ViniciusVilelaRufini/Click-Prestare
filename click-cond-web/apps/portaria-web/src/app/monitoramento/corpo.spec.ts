import { CameraCalibrada, Cena, Ponto, baseDaCamera } from './cena';
import { Corpo, LeituraCorpos, alturaNaPessoa, assentar, corposNaCena, posicaoDoCorpo, raioNoQuadro } from './corpo';

const camera = (muda: Partial<CameraCalibrada> = {}): CameraCalibrada => ({
  foco: 900, distorcao: -0.12, posicao: [0, 1.5, 0], giro: 0, inclinacao: -0.1, rolagem: 0, ...muda,
});

/** Esqueleto em metros a partir do quadril, nos eixos da câmera (y para baixo). */
const FORMA: Ponto[] = [[0, -0.65, -0.05], [-0.2, -0.45, 0], [0.2, -0.45, 0.02], [-0.1, 0, 0], [0.1, 0, 0], [-0.12, 0.45, 0.05], [0.12, 0.45, -0.05]];

/** O que a câmera veria com o quadril em `p`. */
function corpoEm(p: Ponto, c: CameraCalibrada, visivel = 0.9): Corpo {
  const { frente, direita, cima } = baseDaCamera(c);
  const d = p.map((v, i) => v - c.posicao[i]);
  const em = (b: Ponto) => d[0] * b[0] + d[1] * b[1] + d[2] * b[2];
  const t: Ponto = [em(direita), -em(cima), em(frente)];
  const pontos = FORMA.map((m) => {
    const z = m[2] + t[2];
    const [a, b] = [(m[0] + t[0]) / z, (m[1] + t[1]) / z];
    const k = 1 + c.distorcao * (a * a + b * b);
    return { x: 0.5 + (c.foco * a * k) / 1280, y: 0.5 + (c.foco * b * k) / 720, m, visivel };
  });
  const [xs, ys] = [pontos.map((q) => q.x), pontos.map((q) => q.y)];
  return { pontos, caixa: { esq: Math.min(...xs), dir: Math.max(...xs), topo: Math.min(...ys), base: Math.max(...ys) } };
}

const leitura = (...corpos: Corpo[]): LeituraCorpos => ({ corpos, mascara: new Uint8Array(1), larg: 1, alt: 1 });

describe('corpo na cena', () => {
  it('desfaz a distorção da lente', () => {
    const c = camera();
    const [u, v] = [0.4, -0.2];
    const k = 1 + c.distorcao * (u * u + v * v);
    const [a, b] = raioNoQuadro(0.5 + (c.foco * u * k) / 1280, 0.5 + (c.foco * v * k) / 720, c);
    expect(a).toBeCloseTo(u, 3);
    expect(b).toBeCloseTo(v, 3);
  });

  it('acha a pessoa pelo esqueleto, sem depender do rosto', () => {
    const c = camera();
    const p = posicaoDoCorpo(corpoEm([3, 0.95, 0.4], c), c)!;
    expect(p[0]).toBeCloseTo(3, 1);
    expect(p[1]).toBeCloseTo(0.95, 1);
    expect(p[2]).toBeCloseTo(0.4, 1);
  });

  it('sem pontos à vista não inventa posição', () => {
    const c = camera();
    expect(posicaoDoCorpo(corpoEm([3, 0.95, 0], c, 0.2), c)).toBeNull();
  });

  const sala = { sala: { min: [0, 0, -3] as Ponto, max: [6, 3, 3] as Ponto }, caixas: [] as Cena['caixas'] };

  it('não deixa a silhueta atravessar o piso', () => {
    const c = camera();
    const p: Ponto = [3, 0.95, 0];
    const corpo = corpoEm(p, c);
    corpo.caixa.base = 0.98;
    const k = assentar(corpo, p, c, sala);
    expect(k).toBeLessThan(1);
    const q = p.map((v, i) => c.posicao[i] + (v - c.posicao[i]) * k) as Ponto;
    expect(alturaNaPessoa((corpo.caixa.esq + corpo.caixa.dir) / 2, corpo.caixa.base, q, c)!).toBeGreaterThan(-0.05);
  });

  it('tira a pessoa de dentro do móvel, na linha em que a câmera a vê', () => {
    const c = camera();
    const p: Ponto = [3, 0.6, 0];
    const cama = { nome: 'Cama', min: [2.8, 0, -1] as Ponto, max: [5, 0.7, 1] as Ponto };
    const k = assentar(corpoEm(p, c), p, c, { ...sala, caixas: [cama] });
    expect(3 * k).toBeLessThan(2.71);
    expect(assentar(corpoEm(p, c), p, c, sala)).toBeCloseTo(1, 1);
  });

  it('perto do móvel a distância muda aos poucos, sem degrau', () => {
    const c = camera();
    const cama = { nome: 'Cama', min: [2.8, 0, -1] as Ponto, max: [5, 0.7, 1] as Ponto };
    const onde = (x: number) => x * assentar(corpoEm([x, 0.6, 0], c), [x, 0.6, 0], c, { ...sala, caixas: [cama] });
    const xs = Array.from({ length: 40 }, (_, i) => onde(2.9 + i * 0.002)); // anda de 2 em 2 mm
    expect(Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i])))).toBeLessThan(0.01);
  });

  it('a mesma pessoa nas duas câmeras conta uma vez; pessoas diferentes contam as duas', () => {
    const facial = camera();
    const webcam = camera({ posicao: [6, 1.5, 0], giro: Math.PI });
    const cena = { sala: { min: [0, 0, -3], max: [6, 3, 3] }, caixas: [], cameras: { facial, webcam } } as unknown as Cena;
    const p: Ponto = [3, 0.95, 0];
    expect(corposNaCena({ facial: leitura(corpoEm(p, facial)), webcam: leitura(corpoEm(p, webcam)) }, cena)).toHaveLength(1);
    expect(corposNaCena({ facial: leitura(corpoEm(p, facial)), webcam: leitura(corpoEm([3.4, 0.95, 1.1], webcam)) }, cena)).toHaveLength(2);
    expect(corposNaCena({ facial: null, webcam: null }, cena)).toEqual([]);
  });

  it('nas duas câmeras vale a webcam, que é muito mais rápida, e a do facial vai junto; se ela vê pouco, vale o facial', () => {
    const facial = camera();
    const webcam = camera({ posicao: [6, 1.5, 0], giro: Math.PI });
    const cena = { sala: { min: [0, 0, -3], max: [6, 3, 3] }, caixas: [], cameras: { facial, webcam } } as unknown as Cena;
    const p: Ponto = [3, 0.95, 0];
    const naWebcam = corpoEm(p, webcam);
    naWebcam.pontos.slice(5).forEach((q) => (q.visivel = 0));
    const ver = (noFacial: Corpo) => corposNaCena({ facial: leitura(noFacial), webcam: leitura(naWebcam) }, cena)[0];
    const doFacial = corpoEm(p, facial);
    expect(ver(doFacial)).toMatchObject({ de: 'webcam', outra: { de: 'facial' } }); // 5 pontos contra 7
    expect(ver({ ...doFacial, pontos: [...doFacial.pontos, ...doFacial.pontos] })).toMatchObject({ de: 'facial' }); // 5 contra 14
  });
});
