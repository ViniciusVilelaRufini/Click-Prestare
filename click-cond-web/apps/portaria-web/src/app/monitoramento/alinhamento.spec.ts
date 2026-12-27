import { Alinhador, Confianca, Desvio, girar, medirDesvio, relevo } from './alinhamento';
import { CameraCalibrada, Ponto, baseDaCamera } from './cena';

const camera: CameraCalibrada = { foco: 980, distorcao: -0.28, posicao: [0, 1, 0], giro: 0.4, inclinacao: 0.1, rolagem: 0.02 };
const MEIO = 1.19;

/** Um cenário de manchas, dado pela direção do olhar. */
const cenario = (d: Ponto) => {
  const n = Math.hypot(...d);
  const [x, y, z] = d.map((v) => v / n);
  return 128 + 50 * Math.sign(Math.sin(9 * x + 4 * y)) + 40 * Math.sign(Math.sin(11 * y - 3 * z)) + 30 * Math.sign(Math.sin(13 * z + 5 * x * y));
};

function pintar(larg: number, alt: number, direcao: (x: number, y: number) => [number, number], c: CameraCalibrada) {
  const b = baseDaCamera(c);
  const px = new Uint8Array(larg * alt * 4);
  for (let y = 0; y < alt; y++) for (let x = 0; x < larg; x++) {
    const [u, v] = direcao(x, y);
    px.set([...new Array(3).fill(cenario([0, 1, 2].map((i) => b.frente[i] + b.direita[i] * u + b.cima[i] * v) as Ponto)), 255], (y * larg + x) * 4);
  }
  return relevo(px, larg, alt);
}
const doMolde = (c: CameraCalibrada) => pintar(120, 120, (x, y) => [((x + 0.5) / 60 - 1) * MEIO, ((y + 0.5) / 60 - 1) * MEIO], c);
const aoVivo = (c: CameraCalibrada) =>
  pintar(256, 144, (x, y) => {
    const [a, b] = [((x + 0.5) * 5 - 640) / c.foco, (360 - (y + 0.5) * 5) / c.foco];
    let [u, v] = [a, b];
    for (let i = 0; i < 12; i++) [u, v] = [a / (1 + c.distorcao * (u * u + v * v)), b / (1 + c.distorcao * (u * u + v * v))];
    return [u, v];
  }, c);

const sobra = (a: CameraCalibrada, b: CameraCalibrada) => Math.max(Math.abs(a.giro - b.giro), Math.abs(a.inclinacao - b.inclinacao), Math.abs(a.rolagem - b.rolagem));

describe('alinhamento da câmera', () => {
  it('girar e desfazer volta ao mesmo lugar', () => {
    const c = girar(girar(camera, [0.01, 0.02, -0.01]), [-0.01, -0.02, 0.01]);
    expect(sobra(c, camera)).toBeLessThan(0.001);
    expect(girar(camera, [0.05, 0, 0]).giro).toBeGreaterThan(camera.giro);
    expect(girar(camera, [0, 0.05, 0]).inclinacao).toBeGreaterThan(camera.inclinacao);
  });

  it.each<Desvio>([[0.02, 0.01, 0.015], [-0.03, 0.02, -0.02], [0.2, -0.08, 0]])('acha o giro de uma câmera empurrada (%f, %f, %f)', (...d) => {
    const agora = girar(camera, d);
    const m = medirDesvio(doMolde(camera), MEIO, aoVivo(agora), camera)!;
    expect(m.nota).toBeGreaterThan(m.antes);
    expect(sobra(girar(camera, m.desvio), agora)).toBeLessThan(0.02);
  });

  it('só mexe quando o mesmo desvio se repete', () => {
    const a = new Alinhador();
    const m = { desvio: [0.03, 0, 0] as Desvio, nota: 0.8, antes: 0.5 };
    expect(a.conferir(m)).toBeNull();
    expect(a.conferir(m)).toBeNull();
    expect(a.conferir(m)).toEqual([0.03, 0, 0]);
    expect(a.conferir(m)).toBeNull();
    expect(a.conferir({ ...m, desvio: [0.2, 0, 0] })).toBeNull();
    expect(a.conferir(m)).toBeNull();
  });

  it('câmera perdida: só desconfia depois de várias conferências ruins e volta para casa se ela explicar melhor', () => {
    const c = new Confianca();
    c.ler(0.1), c.ler(0.1), c.ler(0.7), c.ler(0.1), c.ler(0.1);
    expect(c.perdida).toBe(false);
    c.ler(0.1);
    expect(c.perdida).toBe(true);
    expect(c.volta(0.25, 0.3)).toBe(false);
    expect(c.perdida).toBe(true);
    expect(c.volta(0.7, 0.72)).toBe(false);
    expect(c.volta(0.1, 0.5)).toBe(true);
    expect(c.perdida).toBe(false);
  });

  it('imagem que não casa com o molde não tira a câmera do lugar', () => {
    const a = new Alinhador();
    for (let k = 0; k < 6; k++) expect(a.conferir({ desvio: [0.1, 0, 0], nota: 0.3, antes: 0 })).toBeNull();
  });
});
