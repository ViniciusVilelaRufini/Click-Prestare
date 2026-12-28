import { Rastro } from './rastros';
import { Sincronia } from './sincronia';

/** Sorteio que se repete. */
const sorteio = (semente: number) => () => (semente = (semente * 16807) % 2147483647) / 2147483647;

/** Alguém sentado: fica parado, mexe-se por um instante, para de novo. Um valor de velocidade por leitura. */
function jeito(r: () => number, leituras: number): [number, number, number][] {
  const v: [number, number, number][] = [];
  while (v.length < leituras) {
    for (let k = 3 + Math.floor(r() * 12); k > 0; k--) v.push([0, 0, 0]);
    const d: [number, number, number] = [(r() - 0.5) * 0.9, (r() - 0.5) * 0.5, (r() - 0.5) * 0.4];
    for (let k = 1 + Math.floor(r() * 4); k > 0; k--) v.push(d.map((q) => q * (0.6 + 0.8 * r())) as [number, number, number]);
  }
  return v.slice(0, leituras);
}

/** O que uma câmera mede desse jeito: vista de outro lado, com tremida do detector, falhas e atraso. */
function camera(id: number, v: [number, number, number][], r: () => number, atraso = 0): Rastro[] {
  const [a, larg] = [r() * 6.28, 0.05 + r() * 0.1];
  const c = { x: 0.5, y: 0.5, larg };
  let vistoEm = 0;
  return v.map((_, i) => {
    const [x, y, z] = v[i - atraso] ?? [0, 0, 0];
    c.x += (x * Math.cos(a) + z * Math.sin(a)) * larg;
    c.y += y * larg;
    const t = () => (r() - 0.5) * 0.06 * larg;
    if (r() > 0.08) vistoEm = (i + 1) * 300;
    return { id, camera: 'webcam', rosto: null, cabeca: { x: c.x + t(), y: c.y + t(), larg: larg * (1 + (z * Math.cos(a) - x * Math.sin(a)) * 0.3) + t() }, desde: 0, vistoEm, leituras: 9 } as Rastro;
  });
}

function rodar(semente: number, mesma: boolean, atraso = 0, leituras = 60) {
  const r = sorteio(semente);
  const v = jeito(r, leituras);
  const [a, b] = [camera(1, v, r), camera(2, mesma ? v : jeito(r, leituras), r, atraso)];
  const s = new Sincronia();
  a.forEach((x, i) => s.anotar([x, b[i]]));
  return s.comparar(1, 2);
}
const quantas = (mesma: boolean, atraso = 0) => {
  const l = Array.from({ length: 400 }, (_, i) => rodar(1000 + i * 77, mesma, atraso));
  return { juntos: l.filter((x) => x === 'juntos').length / 4, separados: l.filter((x) => x === 'separados').length / 4 };
};

describe('movimento junto', () => {
  it('a mesma pessoa em duas câmeras se mexe junto, mesmo com uma imagem atrasada; duas pessoas, não', () => {
    expect(quantas(true).juntos).toBeGreaterThan(70);
    expect(quantas(true, 3).juntos).toBeGreaterThan(60);
    expect(quantas(true).separados).toBeLessThan(2);
    expect(quantas(false).juntos).toBeLessThan(2);
  });

  it('parados não provam nada; um que se mexe e outro parado são duas pessoas', () => {
    const r = sorteio(5);
    const parado = Array.from({ length: 60 }, () => [0, 0, 0] as [number, number, number]);
    const nota = (a: [number, number, number][], b: [number, number, number][]) => {
      const [x, y, s] = [camera(1, a, r), camera(2, b, r), new Sincronia()];
      x.forEach((k, i) => s.anotar([k, y[i]]));
      return s.comparar(1, 2);
    };
    expect(nota(parado, parado)).toBeNull();
    const inquieto = parado.map((_, i) => (i % 8 < 2 ? [0.3, 0.1, 0] : [0, 0, 0]) as [number, number, number]);
    expect(nota(inquieto, parado)).toBe('separados');
  });

  it('antes de 8 segundos não arrisca, e esquece quem saiu', () => {
    expect(rodar(9, true, 0, 20)).toBeNull();
    const s = new Sincronia();
    s.anotar(camera(1, [[0, 0, 0]], sorteio(3)));
    s.anotar([]);
    expect(s.comparar(1, 1)).toBeNull();
  });
});
