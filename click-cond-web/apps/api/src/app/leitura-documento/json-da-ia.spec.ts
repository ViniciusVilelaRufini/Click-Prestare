import { jsonDaIa, textoLido } from './json-da-ia';

describe('jsonDaIa', () => {
  it('aceita puro, em cerca e no meio de frase', () => {
    expect(jsonDaIa('{"a":1}')).toEqual({ a: 1 });
    expect(jsonDaIa('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(jsonDaIa('Segue: {"a":[1,2]} pronto')).toEqual({ a: [1, 2] });
    expect(jsonDaIa('Lista: [1,2].')).toEqual([1, 2]);
    expect(jsonDaIa('Lista: [{"a":1},{"a":2}] fim')).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it('sem JSON inteiro -> null', () => {
    for (const t of ['', 'nada', '{"a":', '5', 'null', undefined as any]) expect(jsonDaIa(t)).toBeNull();
  });
});

describe('textoLido', () => {
  it('apara, aceita número e descarta marcador de ausente', () => {
    expect(textoLido('  x ')).toBe('x');
    expect(textoLido(12)).toBe('12');
    for (const v of ['', 'null', 'N/A', 'ilegível', '--', 'não informado', null, {}, true]) expect(textoLido(v)).toBeNull();
  });
});
