import { CameraCalibrada, Cena, baseDaCamera, pessoasNaCena, posicaoDoRosto } from './cena';

const cam = (x: number, giro = 0): CameraCalibrada => ({ foco: 1000, distorcao: 0, posicao: [x, 1.5, 0], giro, inclinacao: 0, rolagem: 0 });
const rosto = (cx: number, larg = 0.0625) => ({ esq: cx - larg / 2, topo: 0.45, larg, alt: 0.1, confianca: 0.9, giro: 0 });
const cena = (facial: CameraCalibrada, webcam: CameraCalibrada): Cena => ({
  nome: 't', sala: { min: [-5, 0, -5], max: [5, 3, 5] }, caixas: [], cameras: { facial, webcam }, molde: { malha: '', textura: '' },
});

describe('geometria da cena', () => {
  it('câmera nivelada olhando para +x tem +z à direita e +y para cima', () => {
    const b = baseDaCamera(cam(0));
    expect(b.frente).toEqual([1, 0, 0]);
    expect(b.direita[2]).toBeCloseTo(1);
    expect(b.cima[1]).toBeCloseTo(1);
  });

  it('rosto no centro com 80 px fica a 2 m, em frente à câmera', () => {
    const p = posicaoDoRosto(rosto(0.5), cam(0));
    expect(p[0]).toBeCloseTo(2);
    expect(p[1]).toBeCloseTo(1.5);
    expect(p[2]).toBeCloseTo(0);
  });

  it('a mesma pessoa vista pelas duas câmeras conta uma vez; duas pessoas na mesma câmera contam duas', () => {
    const c = cena(cam(4, Math.PI), cam(0));
    expect(pessoasNaCena({ facial: [rosto(0.5)], webcam: [rosto(0.5)] }, c)).toHaveLength(1);
    expect(pessoasNaCena({ facial: [], webcam: [rosto(0.5), rosto(0.6)] }, c)).toHaveLength(2);
  });
});
