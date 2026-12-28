import { QuemVe } from './quem-ve';

const caixa = (l: number) => ({ esq: 0.4, dir: 0.4 + l, topo: 0.2, base: 0.8 });
const achado = (x: number, detalhe = 0) => ({ lugar: [x, 0] as [number, number], caixa: caixa(0.1), detalhe });

describe('QuemVe', () => {
  it('abre a câmera que mostra a pessoa maior e fica nela enquanto a vir', () => {
    const q = new QuemVe();
    q.viu(1, 'portao', caixa(0.1), 0);
    q.viuTambem(1, 'garagem', caixa(0.3), 0);
    expect(q.de(1, 100)?.camera).toBe('garagem');
    expect(q.de(1, 100, 'portao')?.camera).toBe('portao');
    q.viu(1, 'garagem', caixa(0.3), 2_000);
    expect(q.de(1, 2_100, 'portao')?.camera).toBe('garagem'); // saiu do portão: a imagem vai junto
  });

  it('ninguém a vê agora: diz a última câmera, sem marcar ninguém na imagem', () => {
    const q = new QuemVe();
    q.viu(1, 'portao', caixa(0.1), 0);
    expect(q.de(1, 5_000)).toEqual({ camera: 'portao', caixa: null });
    q.soVivos(new Set());
    expect(q.de(1, 5_000)).toBeNull();
  });

  it('a mesma pessoa em duas câmeras: só uma diz o lugar, a outra só mostra', () => {
    const q = new QuemVe();
    q.viu(1, 'a', caixa(0.1), 0);
    const pessoas = [{ id: 1, lugar: [0, 0] as [number, number] }];
    expect(q.soDela('b', [achado(0.4), achado(3)], pessoas, 100).map((a) => a.lugar[0])).toEqual([3]);
    expect(q.de(1, 100, 'b')?.camera).toBe('b');
    expect(q.soDela('b', [achado(0.2), achado(0.5)], pessoas, 100)).toHaveLength(1); // são duas pessoas juntas
    expect(q.soDela('b', [achado(0.4, 1)], pessoas, 100)).toHaveLength(1); // esta lê o corpo: passa a mandar
    expect(q.soDela('b', [achado(0.4)], pessoas, 1_000)).toHaveLength(1); // a primeira parou de ver
  });

  it('a câmera saiu do lugar: diz quem só ela via há pouco, e poupa quem outra também vê ou já tinha sumido', () => {
    const q = new QuemVe();
    q.viu(1, 'a', caixa(0.1), 9_000);
    q.viu(2, 'a', caixa(0.1), 9_000);
    q.viuTambem(2, 'b', caixa(0.1), 9_500);
    q.viu(3, 'a', caixa(0.1), 1_000);
    q.viu(4, 'b', caixa(0.1), 9_000);
    expect(q.soPor('a', 10_000)).toEqual([1]);
  });
});
