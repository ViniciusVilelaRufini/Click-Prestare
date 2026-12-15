import { buscarUnidades, unidadeExata } from './unidade-busca';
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

  it('ignora ap/apartamento, inclusive colado', () => {
    expect(ids('ap 106')).toEqual([1, 2]);
    expect(ids('ap106')).toEqual([1, 2]);
    expect(ids('apartamento 106')).toEqual([1, 2]);
  });
  it('ignora bl/blc com ponto', () => {
    expect(ids('Bl A 106')).toEqual([1]);
    expect(ids('bl. a 106')).toEqual([1]);
    expect(ids('blc a 106')).toEqual([1]);
  });
  it('bloco numérico: o último número é o apto', () => {
    const u = [
      { id: 1, bloco: 'Bloco 1', apto: '101' },
      { id: 2, bloco: 'Bloco 2', apto: '101' },
    ];
    expect(ids('1 101', u)).toEqual([1]);
    expect(ids('bloco 1 101', u)).toEqual([1]);
  });
  it('apto com letra: 101a casa 101A', () => {
    const u = [{ id: 9, bloco: 'Bloco 1', apto: '101A' }];
    expect(ids('101a', u)).toEqual([9]);
    expect(ids('106a')).toEqual([1]);
  });
  it('bloco guardado só como "A"', () => {
    expect(ids('a 106', [{ id: 1, bloco: 'A', apto: '106' }])).toEqual([1]);
  });
  it('acento e maiúscula nos dados', () => {
    expect(ids('condominio 1', [{ id: 4, bloco: 'BLOCO CONDOMÍNIO', apto: '01' }])).toEqual([4]);
  });
  it('bloco digitado não casa unidade sem bloco', () => {
    expect(ids('a 7')).toEqual([]);
  });
  it('aceita hífen: b-101', () => expect(ids('b-101')).toEqual([3]));
  it('"0" sozinho não quebra', () => {
    expect(() => buscarUnidades('0', unidades)).not.toThrow();
  });
});

describe('unidadeExata', () => {
  const blocoA: UnidadeDelivery[] = [
    { id: 1, bloco: 'Bloco A', apto: '1' },
    ...[10, 11, 12, 13, 14].map((n) => ({ id: n, bloco: 'Bloco A', apto: String(n) })),
  ];

  it('acha a única unidade com bloco e número iguais ao digitado', () => {
    expect(unidadeExata('a1', blocoA)?.id).toBe(1);
    expect(unidadeExata('A 01', blocoA)?.id).toBe(1);
    expect(unidadeExata('a106', unidades)?.id).toBe(1);
    expect(unidadeExata('7', unidades)?.id).toBe(5);
  });

  it('sem número, sem bloco quando o prédio tem blocos, ou com mais de uma: nada', () => {
    expect(unidadeExata('a', blocoA)).toBeNull();
    expect(unidadeExata('106', unidades)).toBeNull();
    expect(unidadeExata('a2', blocoA)).toBeNull();
    expect(unidadeExata('', blocoA)).toBeNull();
  });
});
