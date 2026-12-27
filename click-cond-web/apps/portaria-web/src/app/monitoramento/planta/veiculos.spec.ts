import { CameraCalibrada } from '../cena';
import { Classe, Veiculos, caixaNaCamera, corDoVeiculo } from './veiculos';
import { Mancha } from './movimento';

// Garagem de 20 x 12 m, uma câmera de cada lado.
const cam = (posicao: [number, number, number], giro: number): CameraCalibrada => ({ foco: 700, distorcao: 0, posicao, giro, inclinacao: -0.35, rolagem: 0, alto: 720 });
const [A, B] = [cam([0, 3, -2], 0.6), cam([20, 3, 14], 0.6 + Math.PI)];
const chao = [{ x: 0, z: 0, larg: 20, fundo: 12 }];

let semente = 7;
const erro = () => ((semente = (semente * 16807) % 2147483647) / 2147483647 - 0.5) / 80; // meio ponto de uma imagem de 160
const ver = (classe: Classe, x: number, z: number, giro: number, c: CameraCalibrada): Mancha[] => {
  const m = caixaNaCamera({ classe, x, z, giro, escala: 1 }, c);
  return m ? [{ esq: m.esq + erro(), dir: m.dir + erro(), topo: m.topo + erro(), base: m.base + erro() }] : [];
};
/** Anda em linha reta a `veloz` m/s; cada câmera fotografa a cada 350 ms, fora de hora com a outra. */
function passar(v: Veiculos, classe: Classe, cameras: [string, CameraCalibrada][], veloz = 3, segundos = 3.5, giro = 0) {
  let fim = { x: 0, z: 0 };
  for (let i = 0; i < (segundos * 1000) / 175; i++) {
    const t = i * 0.175;
    fim = { x: 5 + veloz * t * Math.cos(giro), z: 6 + veloz * t * Math.sin(giro) };
    const qual = cameras[i % cameras.length];
    if (cameras.length === 1 && i % 2) continue;
    v.ler(qual[0], qual[1], chao, ver(classe, fim.x, fim.z, giro, qual[1]), 1000 + t * 1000);
    v.andar(1000 + t * 1000);
  }
  return fim;
}

// Vários chiados diferentes: passar com um só pode ser sorte.
describe.each([7, 11, 23, 42, 99, 1234, 5555, 777777])('Veiculos, chiado %s', (chiado) => {
  beforeEach(() => (semente = chiado));

  it.each(['carro', 'moto'] as const)('com duas câmeras, %s aparece uma vez só, no lugar e na direção certos', (classe) => {
    const v = new Veiculos();
    const fim = passar(v, classe, [['a', A], ['b', B]], 2.6);
    expect(v.lista).toHaveLength(1);
    const [c] = v.lista;
    expect(c.classe).toBe(classe);
    expect(Math.hypot(c.x - fim.x, c.z - fim.z)).toBeLessThan(0.6);
    // A moto é estreita: a direção dela se lê pior que a do carro.
    expect(Math.abs(Math.sin(c.giro))).toBeLessThan(classe === 'moto' ? 0.35 : 0.15);
    expect(Math.hypot(...c.v)).toBeGreaterThan(1.8);
  });

  it('com uma câmera só também aparece, com menos precisão', () => {
    const v = new Veiculos();
    const fim = passar(v, 'carro', [['a', A]], 2.6);
    expect(v.lista).toHaveLength(1);
    expect(v.lista[0].classe).toBe('carro');
    expect(Math.hypot(v.lista[0].x - fim.x, v.lista[0].z - fim.z)).toBeLessThan(1.5);
  });

  it('gente andando em dupla não vira moto', () => {
    const v = new Veiculos();
    passar(v, 'moto', [['a', A], ['b', B]], 1.3, 6);
    expect(v.lista).toEqual([]);
  });

  it('estacionou: continua no 3D depois de virar paisagem; quem sai andando some', () => {
    const v = new Veiculos();
    const fim = passar(v, 'carro', [['a', A], ['b', B]], 2.6);
    for (let t = 4600; t < 9000; t += 175) {
      const [nome, c] = (t / 175) % 2 < 1 ? (['a', A] as const) : (['b', B] as const);
      v.ler(nome, c, chao, ver('carro', fim.x, fim.z, 0, c), t);
      v.andar(t);
    }
    expect(v.lista[0].parado).toBe(true);
    for (let t = 9000; t < 60_000; t += 200) v.andar(t);
    expect(v.lista).toHaveLength(1);
    expect(v.lista[0].presenca).toBe(1);
    v.andar(200_000); // a tela ficou escondida: não dá para saber se ele ainda está lá
    expect(v.lista).toEqual([]);

    const w = new Veiculos();
    passar(w, 'carro', [['a', A], ['b', B]], 2.6);
    for (let t = 4600; t < 9000; t += 100) w.andar(t);
    expect(w.lista).toEqual([]);
  });

  it.each([['parado', 12], ['que acabou de frear', 0]])('a moto passa na frente do carro %s numa das câmeras: ele não sai do lugar', (_, espera) => {
    const v = new Veiculos();
    const fim = passar(v, 'carro', [['a', A], ['b', B]], 2.6);
    let [t, tirou] = [4600, 0];
    for (let i = 0; i < 50 + espera; i++, t += 175) {
      const x = i < espera ? 0 : 19 - 3 * 0.175 * (i - espera);
      const [nome, c] = i % 2 ? (['a', A] as const) : (['b', B] as const);
      const ms = [...ver('carro', fim.x, fim.z, 0, c), ...(x > 1 ? ver('moto', x, 2.5, Math.PI, c) : [])];
      const [p, q] = ms;
      // Encostados na imagem, viram uma mancha só.
      const junta = q && Math.min(p.dir, q.dir) > Math.max(p.esq, q.esq) && Math.min(p.base, q.base) > Math.max(p.topo, q.topo);
      if (junta) tirou++;
      v.ler(nome, c, chao, junta ? [{ esq: Math.min(p.esq, q.esq), dir: Math.max(p.dir, q.dir), topo: Math.min(p.topo, q.topo), base: Math.max(p.base, q.base) }] : ms, t);
      v.andar(t);
      const carro = v.lista.find((r) => r.classe === 'carro')!;
      const longe = Math.hypot(carro.x - fim.x, carro.z - fim.z);
      if (espera && i >= espera) expect(longe).toBeLessThan(0.5);
      // Cruzando bem na freada (de 2,6 m/s a zero de uma vez), pode errar por instantes, mas volta.
      if (i > 45 + espera) expect(longe).toBeLessThan(0.7);
    }
    expect(tirou).toBeGreaterThan(3); // o caso aconteceu de verdade
  });

  it('na curva, o carro vira junto', () => {
    const v = new Veiculos();
    const [raio, veloz] = [4, 2.6];
    let [x, z, giro] = [0, 0, 0];
    for (let i = 0; i < 30; i++) {
      const anda = veloz * 0.175 * i;
      giro = Math.min(Math.PI / 2, Math.max(0, (anda - 5) / raio));
      const depois = Math.max(0, anda - 5 - (raio * Math.PI) / 2);
      [x, z] = [4 + Math.min(anda, 5) + raio * Math.sin(giro), 3 + raio * (1 - Math.cos(giro)) + depois];
      const [nome, c] = i % 2 ? (['b', B] as const) : (['a', A] as const);
      v.ler(nome, c, chao, ver('carro', x, z, giro, c), 1000 + i * 175);
      v.andar(1000 + i * 175);
    }
    expect(v.lista).toHaveLength(1);
    expect(Math.hypot(v.lista[0].x - x, v.lista[0].z - z)).toBeLessThan(1);
    expect(Math.cos(v.lista[0].giro - giro)).toBeGreaterThan(0.8);
  });

  it('a mancha do veículo não é contada como gente', () => {
    const v = new Veiculos();
    const fim = passar(v, 'moto', [['a', A], ['b', B]], 2.6);
    const m = ver('moto', fim.x + 0.4, fim.z, 0, A);
    expect(v.ler('a', A, chao, m, 4700).has(m[0])).toBe(true);
  });

  it('lê a cor da lataria', () => {
    const px = new Uint8ClampedArray(160 * 90 * 4).fill(255);
    for (let i = 0; i < 160 * 90; i++) px.set([200, 30, 30], i * 4);
    const [r, g] = corDoVeiculo(px, 160, 90, { esq: 0.2, dir: 0.6, topo: 0.3, base: 0.6 })!;
    expect(r).toBeGreaterThan(g * 10);
  });
});
