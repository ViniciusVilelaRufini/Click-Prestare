import type { Malha } from './cena';
import { ABERTURAS, AberturaDaPorta, GANHO_DA_PORTA, separarPortas } from './portas';

type P = [number, number, number];

/** Molde com parede, porta (folha virada para +x e um lado fino dela), chão e cadeira, nesta ordem de triângulos. */
function molde(comPorta = true, comCadeira = true): Malha {
  const m: Malha = { pos: [], nor: [], uv: [], dono: [], idx: [] };
  const quadro = (cantos: P[], n: P, uv: number) => {
    const de = m.pos.length / 3;
    cantos.forEach((c, k) => {
      m.pos.push(...c);
      m.nor.push(...n);
      m.uv.push(uv + (k === 1 || k === 2 ? 0.1 : 0), k > 1 ? 0.2 : 0);
      m.dono.push(-1, 0, 0, 3);
    });
    m.idx.push(de, de + 1, de + 2, de, de + 2, de + 3);
  };
  quadro([[0, 0, 0], [0, 0, 4], [0, 3, 4], [0, 3, 0]], [1, 0, 0], 0); // parede: 0 e 1
  quadro([[0.04, 0, 1.8], [0.04, 0, 1], [0.04, 2, 1], [0.04, 2, 1.8]], [1, 0, 0], 0.3); // folha: 2 e 3
  quadro([[0, 0, 1], [0.04, 0, 1], [0.04, 2, 1], [0, 2, 1]], [0, 0, -1], 0.5); // lado fino: 4 e 5
  quadro([[0, 0, 0], [4, 0, 0], [4, 0, 4], [0, 0, 4]], [0, 1, 0], 0.6); // chão: 6 e 7
  quadro([[2, 0.5, 2], [2.5, 0.5, 2], [2.5, 0.5, 2.5], [2, 0.5, 2.5]], [0, 1, 0], 0.8); // cadeira: 8 e 9
  if (comPorta) m.portas = [{ nome: 'Entrada', partes: [2, 3, 4, 5], dobradica: [0, 1], abre: 1.5 }];
  if (comCadeira) m.cadeira = { de: 24, centro: [2.2, 2.2], giro: 0 };
  return m;
}

const vertice = (pos: number[], v: number) => pos.slice(v * 3, v * 3 + 3);
/** Cada triângulo pelos cantos, sem depender do número dos vértices. */
const cantos = (pos: number[], idx: number[]) => Array.from({ length: idx.length / 3 }, (_, t) => JSON.stringify([0, 1, 2].map((k) => vertice(pos, idx[t * 3 + k]))));
const soltos = (pos: number[]) => cantos(pos, Array.from({ length: pos.length / 3 }, (_, i) => i));
function normal(pos: number[], t: number): P {
  const [a, b, c] = [0, 1, 2].map((k) => vertice(pos, t * 3 + k));
  const [u, v] = [b, c].map((x) => x.map((w, i) => w - a[i]));
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return n.map((x) => x / Math.hypot(...n)) as P;
}

describe('separar as portas do molde', () => {
  it('todo triângulo continua existindo uma vez: no local ou na porta', () => {
    const m = molde();
    const { idx, pecas } = separarPortas(m);
    expect(pecas).toHaveLength(1);
    const daPorta = soltos(pecas[0].pos).slice(0, 4);
    expect([...cantos(m.pos, idx), ...daPorta].sort()).toEqual(cantos(m.pos, m.idx).sort());
    expect(daPorta).toEqual(cantos(m.pos, m.idx).slice(2, 6));
  });

  it('a de correr não ganha costas e continua presa à parede', () => {
    const m = molde();
    m.portas = [{ ...m.portas![0], abre: 0, corre: [0.8, 0] }];
    const { pecas } = separarPortas(m);
    expect(pecas[0].pos).toHaveLength(4 * 9);
    expect(pecas[0].dono.slice(0, 4)).toEqual([-1, 0, 0, 3]);
  });

  it('não altera o molde recebido', () => {
    const m = molde();
    separarPortas(m);
    expect(m).toEqual(molde());
  });

  it('a cadeira continua sendo a mesma, com o início corrigido', () => {
    const m = molde();
    const { idx, cadeiraDe } = separarPortas(m);
    expect(cadeiraDe).toBe(12);
    expect(cantos(m.pos, idx.slice(cadeiraDe!))).toEqual(cantos(m.pos, m.idx.slice(m.cadeira!.de)));
  });

  it('sem portas ou sem cadeira, nada muda', () => {
    const m = molde(false);
    expect(separarPortas(m)).toEqual({ idx: m.idx, cadeiraDe: 24, pecas: [] });
    expect(separarPortas(molde(true, false)).cadeiraDe).toBeNull();
  });

  it('as costas cobrem a folha, atrás dela e viradas para trás', () => {
    const [p] = separarPortas(molde()).pecas;
    expect(p.pos.length / 9).toBe(6); // 4 da porta e 2 das costas: o lado fino não ganha costas
    for (const t of [4, 5]) {
      expect(p.nor.slice(t * 9, t * 9 + 3)[0]).toBeCloseTo(-1);
      expect(normal(p.pos, t)[0]).toBeCloseTo(-Math.sign(normal(p.pos, 0)[0])); // o desenho some se a volta dos cantos estiver errada
      for (let k = 0; k < 3; k++) expect(vertice(p.pos, t * 3 + k)[0]).toBeLessThan(0.04);
    }
    const area = (de: number, ate: number) => [1, 2].map((e) => { const l = p.pos.filter((_, i) => i % 3 === e && i >= de * 9 && i < ate * 9); return [Math.min(...l), Math.max(...l)]; });
    expect(area(4, 6)).toEqual(area(0, 2));
  });

  it('as listas da peça têm o mesmo número de vértices, e ela não some junto com a parede', () => {
    const [p] = separarPortas(molde()).pecas;
    const n = p.pos.length / 3;
    expect([p.nor.length / 3, p.uv.length / 2, p.dono.length / 4]).toEqual([n, n, n]);
    expect(p.dono.every((v) => v === 0)).toBe(true);
    // A cor das costas sai de dentro da própria folha.
    for (let v = 12; v < n; v++) {
      expect(p.uv[v * 2]).toBeGreaterThanOrEqual(0.3);
      expect(p.uv[v * 2]).toBeLessThanOrEqual(0.4);
    }
  });
});

describe('abertura da porta', () => {
  /** Notas em que `melhor` ganha de todas as outras por `ganho`. */
  const notas = (melhor: number, ganho = 0.1) => ABERTURAS.map((aberta) => ({ aberta, nota: 0.4 + (aberta === melhor ? ganho : 0) }));

  it('só muda na segunda leitura seguida', () => {
    const p = new AberturaDaPorta();
    expect(p.ler(notas(0.65))).toBeNull();
    expect(p.aberta).toBe(0);
    expect(p.ler(notas(0.65))).toBe(0.65);
    expect(p.aberta).toBe(0.65);
    expect(p.ler(notas(0.65))).toBeNull(); // já está assim
    expect([p.ler(notas(0)), p.ler(notas(0))]).toEqual([null, 0]);
  });

  it('uma leitura diferente no meio recomeça a conta', () => {
    const p = new AberturaDaPorta();
    p.ler(notas(1));
    p.ler(notas(0));
    expect(p.ler(notas(1))).toBeNull();
    const q = new AberturaDaPorta();
    q.ler(notas(0.25));
    expect(q.ler(notas(1))).toBeNull(); // discordam muito entre si
    expect(q.aberta).toBe(0);
  });

  it('ganho pequeno não mexe na porta', () => {
    const p = new AberturaDaPorta();
    for (let k = 0; k < 5; k++) expect(p.ler(notas(0.65, GANHO_DA_PORTA / 2))).toBeNull();
    expect(p.aberta).toBe(0);
  });
});
