import { CameraCalibrada, Ponto } from './cena';
import { PontoCorpo } from './corpo';
import { Esqueleto, TOTAL_JUNTAS } from './esqueleto';
import { tirarMedidas } from './medidas';

const camera: CameraCalibrada = { foco: 900, distorcao: 0, posicao: [0, 1, 0], giro: 0, inclinacao: 0, rolagem: 0 };
const [LARG, ALT, LONGE] = [640, 360, 2];

/** Braço direito aberto na horizontal, a 2 m, com a meia largura dada (metros). */
function braco(meia: number, encostado = false) {
  const px = (m: number) => (m * 900) / LONGE; // no quadro de 1280 x 720
  const mascara = new Uint8Array(LARG * ALT);
  for (let y = 0; y < ALT; y++) for (let x = 0; x < LARG; x++) if (Math.abs(y * 2 + 1 - 360) <= px(encostado ? 0.4 : meia) && x > 200 && x < 520) mascara[y * LARG + x] = 255;
  const pontos: PontoCorpo[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, m: [0, 0, 0], visivel: 0 }));
  pontos[11] = { x: 0.4, y: 0.5, m: [0, 0, 0], visivel: 1 };
  pontos[13] = { x: 0.6, y: 0.5, m: [0, 0, 0], visivel: 1 };
  const juntas = Array.from({ length: TOTAL_JUNTAS }, () => [LONGE, 1, 0] as Ponto);
  const e: Esqueleto = { juntas, visto: juntas.map(() => 1), escala: 1, cos: 0 };
  return tirarMedidas({ mascara, larg: LARG, alt: ALT }, pontos, e, camera);
}

describe('tirarMedidas', () => {
  it('braço fino e braço padrão saem com a medida de cada um', () => {
    // Folga de um pixel da silhueta.
    expect(Math.abs((braco(0.056).braco ?? 0) - 1)).toBeLessThan(0.05);
    expect(Math.abs((braco(0.044).braco ?? 0) - 0.786)).toBeLessThan(0.05);
  });

  it('braço encostado no corpo não é medido', () => {
    expect(braco(0.05, true).braco).toBeUndefined();
  });

  it('o que não aparece fica de fora', () => {
    expect(Object.keys(braco(0.056))).toEqual(['braco']);
  });
});
