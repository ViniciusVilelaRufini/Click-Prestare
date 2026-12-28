import { CameraCalibrada, Ponto, noQuadroDaCamera } from './cena';
import type { Corpo } from './corpo';
import { JUNTA, TOTAL_JUNTAS } from './esqueleto';
import { ProvaDaPessoa } from './prova-da-pessoa';

const certa: CameraCalibrada = { foco: 950, distorcao: -0.1, posicao: [0, 1, 0], giro: 0.5, inclinacao: 0.1, rolagem: 0 };
const pessoa = (x: number, z: number): Ponto[] => {
  const j = Array.from({ length: TOTAL_JUNTAS }, () => [x, 1, z] as Ponto);
  j[JUNTA.nariz] = [x, 1.5, z];
  j[JUNTA.ombro] = [x, 1.3, z - 0.2];
  j[JUNTA.ombro + 1] = [x, 1.3, z + 0.2];
  return j;
};
const vistaPor = (c: CameraCalibrada, j: Ponto[]): Corpo => {
  const pontos = Array.from({ length: 33 }, () => ({ x: 0, y: 0, m: [0, 0, 0] as Ponto, visivel: 0 }));
  for (const [a, b] of [[JUNTA.nariz, 0], [JUNTA.ombro, 11], [JUNTA.ombro + 1, 12]]) {
    const q = noQuadroDaCamera(j[a], c)!;
    pontos[b] = { x: q[0], y: q[1], m: [0, 0, 0], visivel: 1 };
  }
  return { pontos, caixa: { esq: 0, dir: 1, topo: 0, base: 1 } };
};
/** A distância até a pessoa sai errada em `erro`. */
function provar(n = 6, erro = 1): ProvaDaPessoa {
  const p = new ProvaDaPessoa();
  for (let i = 0; i < n; i++) {
    const [x, z] = [2 + 0.05 * i, 1.1 - 0.05 * i];
    p.viu('facial', pessoa(x * erro, z * erro), vistaPor(certa, pessoa(x, z)), i * 1000);
  }
  return p;
}

describe('ProvaDaPessoa', () => {
  it('aprova o lugar de onde a pessoa é vista ali, mesmo com a distância errada em 25 %', () => {
    expect(provar().de('facial', 6000)!(certa)).toBe(true);
    expect(provar(6, 1.25).de('facial', 6000)!(certa)).toBe(true);
  });

  it('reprova quem ficaria de costas para ela ou a veria em outro canto', () => {
    const serve = provar().de('facial', 6000)!;
    expect(serve({ ...certa, giro: certa.giro + Math.PI })).toBe(false);
    expect(serve({ ...certa, giro: certa.giro + 0.7 })).toBe(false);
    expect(serve({ ...certa, inclinacao: certa.inclinacao - 0.6 })).toBe(false);
  });

  it('poucas amostras, ou velhas: não diz nada', () => {
    expect(provar(3).de('facial', 3000)).toBeNull();
    expect(provar().de('facial', 60_000)).toBeNull();
    expect(provar().de('webcam', 6000)).toBeNull();
    const p = provar();
    p.esquecer('facial');
    expect(p.de('facial', 6000)).toBeNull();
  });

  it('ponto escondido ou na beira do quadro não vira amostra', () => {
    const p = new ProvaDaPessoa();
    const c = vistaPor(certa, pessoa(2, 1.1));
    c.pontos.forEach((q) => (q.visivel = 0.2));
    for (let i = 0; i < 8; i++) p.viu('facial', pessoa(2, 1.1), c, i * 1000);
    expect(p.de('facial', 8000)).toBeNull();
  });
});
