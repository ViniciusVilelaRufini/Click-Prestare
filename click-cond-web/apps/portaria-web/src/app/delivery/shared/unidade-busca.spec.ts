import { buscarUnidades } from './unidade-busca';
import { UnidadeDelivery } from '../delivery.model';

const unidades: UnidadeDelivery[] = [
  { id: 1, bloco: 'Bloco A', apto: '106' },
  { id: 2, bloco: 'Bloco B', apto: '106' },
  { id: 3, bloco: 'Bloco B', apto: '101' },
  { id: 4, bloco: 'Bloco Condominio', apto: '01' },
  { id: 5, bloco: null, apto: '7' },
];

const ids = (t: string, u = unidades) => buscarUnidades(t, u).map((x) => x.id);

describe('buscarUnidades', () => {
  it('aceita bloco e número em qualquer ordem', () => {
    expect(ids('a106')).toEqual([1]);
    expect(ids('106a')).toEqual([1]);
    expect(ids('A 106')).toEqual([1]);
    expect(ids('bloco a 106')).toEqual([1]);
  });
  it('só número casa em todos os blocos', () => expect(ids('106')).toEqual([1, 2]));
  it('número digitado é prefixo do apto', () => expect(ids('b10')).toEqual([2, 3]));
  it('ignora zeros à esquerda e aceita prefixo do bloco', () => {
    expect(ids('condominio 1')).toEqual([4]);
    expect(ids('cond 1')).toEqual([4]);
  });
  it('unidade sem bloco', () => expect(ids('7')).toEqual([5]));
  it('texto vazio devolve nada', () => {
    expect(ids('')).toEqual([]);
    expect(ids('  ')).toEqual([]);
  });
  it('respeita o limite', () => {
    const c = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, bloco: 'Bloco C', apto: String(101 + i) }));
    expect(buscarUnidades('1', c)).toHaveLength(8);
  });
  it('igualdade exata vem primeiro', () => {
    const u = [
      { id: 1, bloco: 'Bloco A', apto: '1061' },
      { id: 2, bloco: 'Bloco A', apto: '106' },
    ];
    expect(ids('a106', u)).toEqual([2, 1]);
  });
});
