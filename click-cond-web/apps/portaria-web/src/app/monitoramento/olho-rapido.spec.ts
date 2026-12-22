import { OlhoRapido } from './olho-rapido';

const leitura = (n: number) => ({ corpos: Array(n).fill({}) }) as any;

describe('OlhoRapido', () => {
  let t: number;
  let gente: number;
  let custo: number;
  const det = (max: number) => ({ analisar: jest.fn(() => { t += custo; return leitura(Math.min(max, gente)); }), fechar: jest.fn() });
  const montar = () => { const [um, todos] = [det(1), det(4)]; return { um, todos, olho: new OlhoRapido(um, todos, () => t) }; };
  /** Câmera a 30 por segundo durante `ms`. Devolve quantas leituras saíram. */
  const rodar = (olho: OlhoRapido, ms: number) => {
    let n = 0;
    for (const fim = t + ms, passo = 1000 / 30; t < fim; ) {
      const antes = t;
      if (olho.ler({} as any) !== undefined) n++;
      t = Math.max(t, antes + passo);
    }
    return n;
  };
  beforeEach(() => ([t, gente, custo] = [1_000, 1, 11]));

  it('com uma pessoa lê quase toda imagem da câmera', () => {
    const { olho, todos } = montar();
    expect(rodar(olho, 2_000)).toBeGreaterThanOrEqual(55);
    expect(todos.analisar.mock.calls.length).toBeLessThanOrEqual(3); // só confere se chegou mais alguém
  });

  it('a conferência não entra no movimento: os dois detectores divergem e o manequim daria um tranco', () => {
    const { olho, todos } = montar();
    const outra = leitura(1);
    rodar(olho, 100);
    todos.analisar.mockReturnValue(outra);
    const vistas: unknown[] = [];
    for (let i = 0; i < 60; i++, t += 33) vistas.push(olho.ler({} as any));
    expect(todos.analisar).toHaveBeenCalledTimes(3);
    expect(vistas).not.toContain(outra);
  });

  it('chegou a segunda pessoa: passa a ler todas; saiu: volta ao rápido', () => {
    const { olho, um } = montar();
    rodar(olho, 500);
    gente = 2;
    rodar(olho, 1_100);
    um.analisar.mockClear();
    let r: any;
    while ((r = olho.ler({} as any)) === undefined) t += 33;
    expect(r.corpos).toHaveLength(2);
    expect(um.analisar).not.toHaveBeenCalled();
    gente = 1;
    rodar(olho, 1_000);
    expect(um.analisar.mock.calls.length).toBeGreaterThan(15);
  });

  it('sem ninguém, descansa', () => {
    const { olho } = montar();
    gente = 0;
    expect(rodar(olho, 2_000)).toBeLessThan(25);
  });

  it('computador lento: não passa de metade do tempo analisando', () => {
    const { olho, um, todos } = montar();
    custo = 80;
    rodar(olho, 4_000);
    expect((um.analisar.mock.calls.length + todos.analisar.mock.calls.length) * custo).toBeLessThan(2_300);
  });
});
