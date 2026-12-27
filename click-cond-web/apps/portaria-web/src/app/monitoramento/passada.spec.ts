import { Ponto } from './cena';
import { Esqueleto, JUNTA, emPe } from './esqueleto';
import { posar } from './manequim';
import { Passada } from './passada';

const QUADRO_MS = 1000 / 60;
/** Anda por `segundos` na direção dada e devolve o boneco desenhado em cada quadro. */
function andar(p: Passada, veloz: [number, number], segundos: number, de = 0, muda: (e: Esqueleto) => Esqueleto = (e) => e): Ponto[][] {
  return Array.from({ length: Math.round((segundos * 1000) / QUADRO_MS) }, (_, i) => {
    const t = (i * QUADRO_MS) / 1000;
    return posar(p.mexer(muda(emPe([veloz[0] * t, 1.62, veloz[1] * t])), de + i * QUADRO_MS));
  });
}
const frenteDe = (q: Ponto[]) => Math.atan2(q[JUNTA.nariz][2] - q[JUNTA.cabeca][2], q[JUNTA.nariz][0] - q[JUNTA.cabeca][0]);

describe('Passada', () => {
  it('andando, dá passos: um pé vai enquanto o outro fica no chão', () => {
    const q = andar(new Passada(), [1.2, 0], 4).slice(90);
    const abre = q.map((j) => j[JUNTA.tornozelo][0] - j[JUNTA.tornozelo + 1][0]);
    expect(Math.max(...abre)).toBeGreaterThan(0.4);
    expect(Math.min(...abre)).toBeLessThan(-0.4);
    for (const j of q) expect(Math.min(j[JUNTA.tornozelo][1], j[JUNTA.tornozelo + 1][1])).toBeCloseTo(0.075, 1);
  });

  it('o pé plantado não escorrega', () => {
    const q = andar(new Passada(), [1.2, 0], 4).slice(90);
    let [apoiado, escorrega] = [0, 0];
    for (let i = 1; i < q.length; i++)
      for (const s of [0, 1]) {
        const [a, b] = [q[i - 1][JUNTA.tornozelo + s], q[i][JUNTA.tornozelo + s]];
        if (a[1] > 0.085 || b[1] > 0.085) continue;
        apoiado++;
        escorrega += Math.abs(b[0] - a[0]);
      }
    expect(apoiado).toBeGreaterThan(60);
    // Quem só desliza anda 2 cm por quadro.
    expect(escorrega / apoiado).toBeLessThan(0.006);
  });

  it('olha para onde anda e não muda ao parar', () => {
    const p = new Passada();
    const q = andar(p, [0, -1.2], 2);
    expect(frenteDe(q[q.length - 1])).toBeCloseTo(-Math.PI / 2, 1);
    const parado = Array.from({ length: 120 }, (_, i) => posar(p.mexer(emPe([0, 1.62, -2.4]), 2000 + i * QUADRO_MS)));
    expect(frenteDe(parado[119])).toBeCloseTo(-Math.PI / 2, 1);
    expect(Math.abs(parado[119][JUNTA.tornozelo][2] - parado[119][JUNTA.tornozelo + 1][2])).toBeLessThan(0.06);
  });

  it('parado, com a tremida da leitura, não marcha no lugar', () => {
    const p = new Passada();
    const q = Array.from({ length: 300 }, (_, i) => posar(p.mexer(emPe([0.01 * Math.sin(i * 0.9), 1.62, 0.01 * Math.cos(i * 0.7)]), i * QUADRO_MS))).slice(60);
    for (const j of q) expect(Math.abs(j[JUNTA.tornozelo][0] - j[JUNTA.tornozelo + 1][0])).toBeLessThan(0.05);
  });

  it('nada dá salto de um quadro para o outro, nem ao começar e parar', () => {
    const p = new Passada();
    const lugar = (t: number) => (t < 1 ? 0 : t < 3 ? 1.3 * (t - 1) : 2.6);
    let antes: Ponto[] | null = null;
    for (let i = 0; i < 300; i++) {
      const j = posar(p.mexer(emPe([lugar((i * QUADRO_MS) / 1000), 1.62, 0]), i * QUADRO_MS));
      if (antes) j.forEach((a, k) => expect(Math.hypot(...a.map((v, x) => v - antes![k][x]))).toBeLessThan(0.1));
      antes = j;
    }
  });

  it('o que a câmera vê não é mexido, e sentado ninguém anda', () => {
    const visto = (e: Esqueleto) => ({ ...e, visto: e.visto.map(() => 1) });
    const p = new Passada();
    for (let i = 0; i < 120; i++) {
      const e = visto(emPe([i * 0.02, 1.62, 0]));
      const r = p.mexer(e, i * QUADRO_MS);
      r.juntas.forEach((j, k) => j.forEach((v, x) => expect(v).toBeCloseTo(e.juntas[k][x], 3)));
    }
    const s = new Passada();
    for (let i = 0; i < 60; i++) {
      const e = emPe([i * 0.02, 1.2, 0]);
      expect(s.mexer(e, i * QUADRO_MS).juntas[JUNTA.joelho][1]).toBeCloseTo(e.juntas[JUNTA.joelho][1], 5);
    }
  });

  it('joelho lido para trás é desvirado', () => {
    const e = emPe([0, 1.62, 0]);
    e.visto.fill(1);
    e.juntas[JUNTA.joelho][0] = -0.15;
    expect(new Passada().mexer(e, 0).juntas[JUNTA.joelho][0]).toBeGreaterThan(-0.01);
  });
});
