import { Ponto } from './cena';
import { JUNTA, TOTAL_JUNTAS } from './esqueleto';
import { OSSOS, posar } from './manequim';

/** Pessoa em pé, de frente para +x, com os ossos fora de medida como o detector às vezes entrega. */
function emPe(): Ponto[] {
  const j: Ponto[] = Array.from({ length: TOTAL_JUNTAS }, () => [0, 1, 0]);
  const par = (i: number, x: number, y: number, z: number) => { j[i] = [x, y, -z]; j[i + 1] = [x, y, z]; };
  j[JUNTA.cabeca] = [0, 1.62, 0]; j[JUNTA.nariz] = [0.12, 1.62, 0]; j[JUNTA.topo] = [0, 1.74, 0];
  par(JUNTA.ombro, 0, 1.4, 0.2); par(JUNTA.cotovelo, 0, 1.0, 0.2); par(JUNTA.punho, 0.5, 1.0, 0.2); par(JUNTA.mao, 0.55, 1.0, 0.2); par(JUNTA.polegar, 0.53, 1.02, 0.18);
  par(JUNTA.quadril, 0, 0.9, 0.1); par(JUNTA.joelho, 0, 0.5, 0.1); par(JUNTA.tornozelo, 0, 0.08, 0.1); par(JUNTA.pe, 0.17, 0.03, 0.1);
  return j;
}
const longe = (a: Ponto, b: Ponto) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('posar', () => {
  it('mantém o tamanho dos ossos mesmo com a leitura esticada, e a direção de cada um', () => {
    const r = posar({ juntas: emPe(), escala: 1 });
    for (const s of [0, 1]) {
      expect(longe(r[JUNTA.ombro + s], r[JUNTA.cotovelo + s])).toBeCloseTo(OSSOS.braco);
      expect(longe(r[JUNTA.cotovelo + s], r[JUNTA.punho + s])).toBeCloseTo(OSSOS.antebraco);
      expect(longe(r[JUNTA.quadril + s], r[JUNTA.joelho + s])).toBeCloseTo(OSSOS.coxa);
      expect(r[JUNTA.punho + s][0] - r[JUNTA.cotovelo + s][0]).toBeCloseTo(OSSOS.antebraco); // antebraço para a frente
    }
    expect(longe(r[JUNTA.ombro], r[JUNTA.ombro + 1])).toBeCloseTo(OSSOS.ombros);
  });

  it('acompanha o tamanho da pessoa dentro do razoável', () => {
    const braco = (escala: number) => { const r = posar({ juntas: emPe(), escala }); return longe(r[JUNTA.ombro], r[JUNTA.cotovelo]); };
    expect(braco(0.7)).toBeCloseTo(OSSOS.braco * 0.7);
    expect(braco(3)).toBeCloseTo(OSSOS.braco * 1.2);
  });

  it('em pé encosta a sola no chão; deitado fica na altura em que foi visto', () => {
    expect(posar({ juntas: emPe(), escala: 1 })[JUNTA.tornozelo][1]).toBeCloseTo(0.075);
    const deitado = emPe().map(([x, y, z]) => [y, 0.6 + x, z] as Ponto);
    const r = posar({ juntas: deitado, escala: 1 });
    expect(r[JUNTA.tornozelo][1]).toBeCloseTo(0.6);
    expect(r[JUNTA.ombro][1]).toBeCloseTo(0.6);
  });

  it('juntas no mesmo ponto não geram número inválido', () => {
    const r = posar({ juntas: Array.from({ length: TOTAL_JUNTAS }, () => [1, 1, 1] as Ponto), escala: 1 });
    expect(r.flat().every(Number.isFinite)).toBe(true);
  });
});
