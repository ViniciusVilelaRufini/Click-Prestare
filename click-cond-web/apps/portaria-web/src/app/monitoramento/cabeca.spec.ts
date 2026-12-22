import { TRACOS, encaixarCabeca, matrizDaCabeca } from './cabeca';
import { CameraCalibrada, Ponto } from './cena';
import { PontoCorpo } from './corpo';

const camera: CameraCalibrada = { foco: 950, distorcao: 0, posicao: [0, 1.2, 0], giro: 0, inclinacao: 0, rolagem: 0 };

/** Fotografa a cabeça média virada `giro` para o lado, a `z` metros da câmera, que olha para +x. */
function foto(giro: number, z: number, tamanho = 1, ruido = 0): PontoCorpo[] {
  const [c, s] = [Math.cos(giro), Math.sin(giro)];
  return TRACOS.map(([d, u, f], i) => {
    // De frente para a câmera, a direita da pessoa fica à esquerda do quadro.
    const x = tamanho * (-d * c + f * s);
    const prof = z + tamanho * (-f * c - d * s);
    const treme = ruido * (i % 2 ? 1 : -1);
    return { x: 0.5 + ((x / prof) * 950) / 1280 + treme, y: 0.5 - (((u * tamanho) / prof) * 950) / 720 - treme, m: [0, 0, 0], visivel: 1 };
  });
}
const angulo = (a: Ponto, b: Ponto) => (Math.acos(Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0))) * 180) / Math.PI;

describe('encaixe da cabeça', () => {
  it.each([0, 0.4, -0.7])('acha posição, giro e tamanho com a cabeça virada %s rad', (giro) => {
    const v = encaixarCabeca(foto(giro, 0.9, 1.1), camera, 0.9, 1)!;
    expect(v.tamanho).toBeCloseTo(1.1, 1);
    expect(v.centro[0]).toBeCloseTo(0.9, 2);
    expect(v.centro[1]).toBeCloseTo(1.2, 2);
    expect(angulo(v.frente, [-Math.cos(giro), 0, Math.sin(giro)])).toBeLessThan(3);
    expect(angulo(v.cima, [0, 1, 0])).toBeLessThan(3);
  });

  it('aguenta a tremida do detector', () => {
    const v = encaixarCabeca(foto(0.3, 0.9, 1, 0.002), camera, 0.9, 1)!;
    expect(angulo(v.frente, [-Math.cos(0.3), 0, Math.sin(0.3)])).toBeLessThan(12);
  });

  it('recusa pontos que não formam um rosto, rosto escondido ou cortado pelo quadro', () => {
    const certo = foto(0, 0.9);
    expect(encaixarCabeca(certo.map((p, i) => ({ ...p, y: i % 2 ? p.y + 0.12 : p.y })), camera, 0.9, 1)).toBeNull();
    expect(encaixarCabeca(certo.map((p) => ({ ...p, visivel: 0.2 })), camera, 0.9, 1)).toBeNull();
    expect(encaixarCabeca(certo.map((p) => ({ ...p, x: p.x - 0.5 })), camera, 0.9, 1)).toBeNull();
    expect(encaixarCabeca(certo.slice(0, 5), camera, 0.9, 1)).toBeNull();
  });

  it('a matriz leva o nariz da cabeça média ao nariz da cena', () => {
    const v = encaixarCabeca(foto(0, 0.9), camera, 0.9, 1)!;
    const m = matrizDaCabeca(v);
    const nariz = [0, 1, 2].map((i) => m[i] * TRACOS[0][0] + m[4 + i] * TRACOS[0][1] + m[8 + i] * TRACOS[0][2] + m[12 + i]);
    expect(nariz[0]).toBeCloseTo(0.9 - 0.118, 2);
  });
});
