import {
  Destino,
  Unidade,
  normalizarBloco,
  resumoDestinos,
  unidadesDestinatarias,
  unidadesDoUsuarioNoRecorte,
} from './destinatarios.util';

const U = (id_apto: number, bloco: string | null, apto = String(id_apto)): Unidade => ({ id_apto, bloco, apto });
const unidades: Unidade[] = [U(1, 'A'), U(2, 'A'), U(3, 'B'), U(4, null)];
const dBloco = (bloco: string): Destino => ({ bloco, id_apto: null });
const dApto = (id_apto: number): Destino => ({ bloco: null, id_apto });
const ids = (l: Unidade[]) => l.map((u) => u.id_apto);

describe('normalizarBloco', () => {
  it('apara e põe em minúsculas; vazio vira string vazia', () => {
    expect(normalizarBloco('  Bloco A ')).toBe('bloco a');
    expect(normalizarBloco(null)).toBe('');
    expect(normalizarBloco(undefined)).toBe('');
    expect(normalizarBloco('   ')).toBe('');
    expect(normalizarBloco('Bloco   A')).toBe('bloco a');
  });
});

describe('unidadesDestinatarias', () => {
  it("'todos' devolve todas as unidades", () => {
    expect(ids(unidadesDestinatarias('todos', [], unidades))).toEqual([1, 2, 3, 4]);
  });
  it("'blocos' com \"a \" casa com o bloco \"A\"", () => {
    expect(ids(unidadesDestinatarias('blocos', [dBloco('a ')], unidades))).toEqual([1, 2]);
  });
  it("'unidades' ignora id_apto que não existe mais", () => {
    expect(ids(unidadesDestinatarias('unidades', [dApto(3), dApto(99)], unidades))).toEqual([3]);
  });
  it('alvo desconhecido é tratado como todos', () => {
    expect(ids(unidadesDestinatarias('xyz' as any, [dBloco('A')], unidades))).toEqual([1, 2, 3, 4]);
  });
  it("'blocos' não casa unidade sem bloco", () => {
    expect(ids(unidadesDestinatarias('blocos', [dBloco('')], unidades))).toEqual([]);
  });
});

describe('recortes vazios', () => {
  it("'blocos' sem destinos ou só com bloco vazio não tem destinatárias", () => {
    expect(unidadesDestinatarias('blocos', [], unidades)).toEqual([]);
    expect(unidadesDestinatarias('blocos', [dBloco('')], unidades)).toEqual([]);
    expect(resumoDestinos('blocos', [], unidades)).toBe('Nenhum bloco');
    expect(resumoDestinos('blocos', [dBloco('')], unidades)).toBe('Nenhum bloco');
  });
  it("'unidades' com 0 existentes", () => {
    expect(resumoDestinos('unidades', [dApto(99)], unidades)).toBe('0 unidades');
  });
  it('usuário sem unidade no recorte devolve []', () => {
    expect(unidadesDoUsuarioNoRecorte('blocos', [dBloco('A')], [U(3, 'B')])).toEqual([]);
  });
});

describe('unidadesDoUsuarioNoRecorte', () => {
  it('conta com unidade dentro e fora devolve só a de dentro', () => {
    const minhas = [U(2, 'A'), U(3, 'B')];
    expect(ids(unidadesDoUsuarioNoRecorte('blocos', [dBloco('A')], minhas))).toEqual([2]);
    expect(ids(unidadesDoUsuarioNoRecorte('unidades', [dApto(3)], minhas))).toEqual([3]);
    expect(ids(unidadesDoUsuarioNoRecorte('todos', [], minhas))).toEqual([2, 3]);
  });
});

describe('resumoDestinos', () => {
  it('todos', () => {
    expect(resumoDestinos('todos', [], unidades)).toBe('Todo o condomínio');
    expect(resumoDestinos('xyz' as any, [], unidades)).toBe('Todo o condomínio');
  });
  it('blocos, como cadastrados na unidade e sem repetir', () => {
    expect(resumoDestinos('blocos', [dBloco('a'), dBloco('A '), dBloco('b')], unidades)).toBe('Blocos A, B');
    expect(resumoDestinos('blocos', [dBloco('b')], unidades)).toBe('Bloco B');
  });
  it('unidades', () => {
    expect(resumoDestinos('unidades', [dApto(1), dApto(2), dApto(3)], unidades)).toBe('3 unidades');
    expect(resumoDestinos('unidades', [dApto(1), dApto(99)], unidades)).toBe('1 unidade');
  });
});
