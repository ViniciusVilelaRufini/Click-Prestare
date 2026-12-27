import { noQuadroDaCamera } from '../cena';
import { Area, CameraNaPlanta, Desenho, areaEm, chaoDaCamera, desenhoVazio, grudar, idNovo, limites, medir, retangulo, semAndar } from './desenho';

const area = (id: string, x: number, z: number, larg: number, fundo: number, andar = 0): Area => ({ id, nome: id, andar, x, z, larg, fundo });
const camera = { foco: 850, distorcao: 0, posicao: [1, 3, 1] as [number, number, number], giro: 0.6, inclinacao: -0.5, rolagem: 0, alto: 720 };
const encaixe = (chao: [number, number][], andar = 0): CameraNaPlanta => ({ andar, camera, pontos: chao.map((noChao) => ({ naImagem: [0.5, 0.5], noChao })) });
const com = (m: Partial<Desenho>): Desenho => ({ ...desenhoVazio(), ...m });

describe('desenho do condomínio', () => {
  it('retângulo sai igual para qualquer canto em que se comece', () => {
    expect(retangulo([4, 5], [1, 2.004])).toEqual({ x: 1, z: 2, larg: 3, fundo: 3 });
  });

  it('id novo não repete o de área que ficou', () => {
    expect(idNovo([area('a2', 0, 0, 1, 1)])).toBe('a3');
    expect(idNovo([area('a2', 0, 0, 1, 1), area('a3', 0, 0, 1, 1)])).toBe('a4');
  });

  it('câmera com pontos nos cantos de uma sala não pinta a sala vizinha', () => {
    const d = com({ areas: [area('hall', 0, 0, 5, 4), area('garagem', 5, 0, 9, 9)] });
    expect(chaoDaCamera(d, encaixe([[0, 0], [5, 0], [5, 4], [0, 4]]))).toEqual([d.areas[0]]);
    expect(chaoDaCamera(d, encaixe([[1, 1], [4, 1], [8, 3], [8, 1]]))).toHaveLength(2);
    expect(chaoDaCamera(com({}), encaixe([[1, 1], [4, 1], [4, 3], [1, 3]]))).toEqual([{ x: 0, z: 0, larg: 5, fundo: 4 }]);
  });

  it('medir acerta o andar inteiro sem desmontar as câmeras dele', () => {
    const d = com({
      andares: [{ nome: 'T', planta: { id: 'p', larg: 30, alto: 20 } }, { nome: '1º', planta: null }],
      areas: [area('a1', 2, 2, 4, 4), area('a2', 2, 2, 4, 4, 1)],
      encaixes: { 7: encaixe([[2, 2], [6, 2], [6, 6], [2, 6]]) },
    });
    const m = medir(d, 0, [0, 0], [1.6, 0], 0.8)!;
    expect(m.andares[0].planta).toMatchObject({ larg: 15, alto: 10 });
    expect(m.areas.map((a) => a.larg)).toEqual([2, 4]);
    const [antes, depois] = [d, m].map((x) => noQuadroDaCamera([x.encaixes[7].pontos[2].noChao[0], 0, x.encaixes[7].pontos[2].noChao[1]], x.encaixes[7].camera)!);
    expect(depois[0]).toBeCloseTo(antes[0], 9);
    expect(depois[1]).toBeCloseTo(antes[1], 9);
    expect(medir(d, 0, [1, 1], [1, 1], 0.8)).toBeNull();
    expect(medir(d, 0, [1, 1], [1.0001, 1], 100)).toBeNull();
  });

  it('o toque gruda no canto e na parede, e só de perto', () => {
    const a = [area('a', 0, 0, 5, 4)];
    expect(grudar([5.1, 3.9], a, 0.2)).toEqual([5, 4]);
    expect(grudar([2.5, 0.1], a, 0.2)).toEqual([2.5, 0]);
    expect(grudar([2.5, 2], a, 0.2)).toEqual([2.5, 2]);
  });

  it('área de um ponto: a menor, no andar certo', () => {
    const d = com({ areas: [area('patio', 0, 0, 20, 20), area('guarita', 1, 1, 3, 3), area('sala', 0, 0, 20, 20, 1)] });
    expect(areaEm(d, 0, [2, 2])?.id).toBe('guarita');
    expect(areaEm(d, 0, [30, 2])).toBeNull();
  });

  it('tirar um andar leva o que é dele e desce os de cima', () => {
    const d = com({ andares: ['S', 'T', '1'].map((nome) => ({ nome, planta: null })), areas: [area('a', 0, 0, 1, 1, 0), area('b', 0, 0, 1, 1, 1), area('c', 0, 0, 1, 1, 2)], encaixes: { 1: encaixe([[0, 0]], 1), 2: encaixe([[0, 0]], 2) } });
    const r = semAndar(d, 1);
    expect(r.areas.map((a) => [a.id, a.andar])).toEqual([['a', 0], ['c', 1]]);
    expect(Object.entries(r.encaixes).map(([k, e]) => [k, e.andar])).toEqual([['2', 1]]);
  });

  it('andar vazio tem chão para começar', () => expect(limites(desenhoVazio(), 0)).toEqual({ x: 0, z: 0, larg: 30, fundo: 20 }));
});
