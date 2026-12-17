import { CadastroRosto, chavePar, lerCadastros, nomeNormalizado, saoMesmaPessoa } from './vinculo-cadastros';

function cad(p: Partial<CadastroRosto> & Pick<CadastroRosto, 'tipo' | 'id'>): CadastroRosto {
  return {
    nome: 'Fulano',
    doc: null,
    nascimento: null,
    idUser: null,
    bloco: null,
    apartamento: null,
    tipoTexto: p.tipo === 'morador' ? 'morador' : p.tipo === 'prestador' ? 'prestador' : 'visitante',
    ...p,
  };
}

describe('vinculo-cadastros: quando NÃO é duplicado', () => {
  it('nomeNormalizado: sem acento, minúsculas, espaços colapsados', () => {
    expect(nomeNormalizado('  José   DA Silva ')).toBe('jose da silva');
    expect(nomeNormalizado('Conceição\tAraújo')).toBe('conceicao araujo');
    expect(nomeNormalizado(null)).toBe('');
    expect(nomeNormalizado(undefined)).toBe('');
  });

  it('mesmo cadastro → true', () => {
    const a = cad({ tipo: 'pessoa', id: 7, nome: 'Ana' });
    expect(saoMesmaPessoa(a, { ...a, nome: 'Outra' })).toBe(true);
    // Mesmo id em tabelas diferentes não é o mesmo cadastro.
    expect(saoMesmaPessoa(cad({ tipo: 'pessoa', id: 7, nome: 'Ana' }), cad({ tipo: 'visitante', id: 7, nome: 'Bia' }))).toBe(false);
  });

  it('mesmo CPF com e sem máscara (morador × pessoa) → true; documento com menos de 5 dígitos não conta', () => {
    const m = cad({ tipo: 'morador', id: 1, nome: 'Ana Souza', doc: '45346648853' });
    const p = cad({ tipo: 'pessoa', id: 2, nome: 'Ana S.', doc: '453.466.488-53' });
    expect(saoMesmaPessoa(m, p)).toBe(true);
    const curtoA = cad({ tipo: 'pessoa', id: 3, nome: 'Carlos', doc: '1234' });
    const curtoB = cad({ tipo: 'visitante', id: 4, nome: 'Daniel', doc: '12-34' });
    expect(saoMesmaPessoa(curtoA, curtoB)).toBe(false);
    // Documentos diferentes não juntam (e não impedem a regra do nome).
    expect(saoMesmaPessoa(cad({ tipo: 'pessoa', id: 5, nome: 'Eva', doc: '11111' }), cad({ tipo: 'pessoa', id: 6, nome: 'Ivo', doc: '22222' }))).toBe(false);
  });

  it('moradores com o mesmo id_user em unidades diferentes → true', () => {
    const a = cad({ tipo: 'morador', id: 10, nome: 'Paulo', idUser: 55, bloco: 'A', apartamento: '11' });
    const b = cad({ tipo: 'morador', id: 11, nome: 'Paulo Henrique', idUser: 55, bloco: 'B', apartamento: '22' });
    expect(saoMesmaPessoa(a, b)).toBe(true);
    expect(saoMesmaPessoa(a, { ...b, idUser: 56 })).toBe(false);
  });

  it('mesmo id_user na MESMA unidade com nomes diferentes → false (Users reaproveitado por e-mail: casal)', () => {
    const a = cad({ tipo: 'morador', id: 10, nome: 'Paulo Souza', idUser: 55, bloco: 'A', apartamento: '11' });
    const b = cad({ tipo: 'morador', id: 11, nome: 'Carla Souza', idUser: 55, bloco: ' a ', apartamento: '11' });
    expect(saoMesmaPessoa(a, b)).toBe(false);
    // Na mesma unidade, documento e nome continuam decidindo.
    expect(saoMesmaPessoa(a, { ...b, doc: '12345678' })).toBe(false);
    expect(saoMesmaPessoa({ ...a, doc: '12345678' }, { ...b, doc: '12.345.678' })).toBe(true);
    expect(saoMesmaPessoa(a, { ...b, nome: 'paulo  souza' })).toBe(true);
  });

  it('mesmo nome normalizado ("José  da Silva" × "jose da silva") sem data de nascimento num dos lados → true', () => {
    const a = cad({ tipo: 'morador', id: 1, nome: 'José  da Silva', nascimento: '1980-01-02', idUser: 9 });
    const b = cad({ tipo: 'pessoa', id: 2, nome: 'jose da silva' });
    expect(saoMesmaPessoa(a, b)).toBe(true);
    // Review Focus 1: visitante legado com uma linha por visita, mesma foto, sem documento.
    expect(saoMesmaPessoa(cad({ tipo: 'visitante', id: 3, nome: 'Rita Lee' }), cad({ tipo: 'visitante', id: 4, nome: 'RITA LEE' }))).toBe(true);
    // Review Focus 1: Prestadores_servico × Pessoas tipo prestador com o mesmo nome.
    expect(saoMesmaPessoa(cad({ tipo: 'prestador', id: 5, nome: 'João Eletricista' }), cad({ tipo: 'pessoa', id: 6, nome: 'Joao Eletricista', tipoTexto: 'prestador' }))).toBe(true);
  });

  it('mesmo nome e mesma data de nascimento → true; mesmo nome e datas diferentes → false', () => {
    const a = cad({ tipo: 'morador', id: 1, nome: 'Maria Lima', nascimento: '1990-05-06', idUser: 1 });
    const b = cad({ tipo: 'morador', id: 2, nome: 'maria lima', nascimento: '1990-05-06', idUser: 2 });
    expect(saoMesmaPessoa(a, b)).toBe(true);
    expect(saoMesmaPessoa(a, { ...b, nascimento: '2015-05-06' })).toBe(false);
  });

  it('nomes diferentes, sem documento e sem conta em comum → false (o caso principal do aviso)', () => {
    const a = cad({ tipo: 'morador', id: 1, nome: 'Pedro Alves', idUser: 3 });
    const b = cad({ tipo: 'pessoa', id: 9, nome: 'Lucas Prado' });
    expect(saoMesmaPessoa(a, b)).toBe(false);
    // Nome vazio nos dois lados não junta.
    expect(saoMesmaPessoa(cad({ tipo: 'pessoa', id: 1, nome: '' }), cad({ tipo: 'pessoa', id: 2, nome: '  ' }))).toBe(false);
  });

  it('chavePar(b, a) === chavePar(a, b)', () => {
    const a = { tipo: 'pessoa', id: 7 };
    const b = { tipo: 'morador', id: 12 };
    expect(chavePar(a, b)).toBe('morador:12|pessoa:7');
    expect(chavePar(b, a)).toBe(chavePar(a, b));
    expect(chavePar({ tipo: 'pessoa', id: 3 }, { tipo: 'pedido', id: 40 })).toBe('pedido:40|pessoa:3');
    // Ordem lexicográfica da ponta inteira (texto), não numérica.
    expect(chavePar({ tipo: 'pessoa', id: 10 }, { tipo: 'pessoa', id: 9 })).toBe('pessoa:10|pessoa:9');
  });

  it('lerCadastros: filtra por id_condominio; tipoTexto da pessoa vem de tipo_pessoa; prestador sem doc; ausente fica fora do mapa', async () => {
    const tabela = (linhas: any[]) => ({ findMany: jest.fn(async () => linhas) });
    const prisma: any = {
      moradores: tabela([
        { id: 1, nome: 'Ana', documento: '453.466.488-53', data_nascimento: new Date('1980-02-03T00:00:00.000Z'), id_user: 44, bloco: 'A', apartamento: '12' },
      ]),
      pessoas: tabela([
        { id: 2, nome: 'Bruno', doc_identificacao: '12.345.678-9', tipo_pessoa: 'prestador' },
        { id: 3, nome: 'Clara', doc_identificacao: null, tipo_pessoa: 'visitante' },
      ]),
      prestadores_servico: tabela([{ id: 4, nome: 'Davi' }]),
      visitantes: tabela([
        { id: 5, nome: 'Edu', doc_identificacao: '', is_prestador: 1 },
        { id: 6, nome: 'Fabi', doc_identificacao: '999', is_prestador: 0 },
      ]),
    };
    const mapa = await lerCadastros(prisma, 77, [
      { tipo: 'morador', id: 1 },
      { tipo: 'pessoa', id: 2 },
      { tipo: 'pessoa', id: 3 },
      { tipo: 'pessoa', id: 99 },
      { tipo: 'prestador', id: 4 },
      { tipo: 'visitante', id: 5 },
      { tipo: 'visitante', id: 6 },
      { tipo: 'visitante', id: 6 },
    ]);
    // Uma consulta por tabela, sempre com o condomínio e só os ids pedidos.
    expect(prisma.moradores.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.moradores.findMany.mock.calls[0][0].where).toEqual({ id: { in: [1] }, id_condominio: 77 });
    expect(prisma.pessoas.findMany.mock.calls[0][0].where).toEqual({ id: { in: [2, 3, 99] }, id_condominio: 77 });
    expect(prisma.prestadores_servico.findMany.mock.calls[0][0].where).toEqual({ id: { in: [4] }, id_condominio: 77 });
    expect(prisma.visitantes.findMany.mock.calls[0][0].where).toEqual({ id: { in: [5, 6] }, id_condominio: 77 });
    // Nunca lê a foto.
    for (const t of ['moradores', 'pessoas', 'prestadores_servico', 'visitantes']) {
      const select = prisma[t].findMany.mock.calls[0][0].select;
      expect(select).toBeDefined();
      expect(Object.keys(select).some((k) => k.startsWith('foto'))).toBe(false);
    }

    expect(mapa.get('morador:1')).toEqual({
      tipo: 'morador', id: 1, nome: 'Ana', doc: '45346648853', nascimento: '1980-02-03', idUser: 44, bloco: 'A', apartamento: '12', tipoTexto: 'morador',
    });
    expect(mapa.get('pessoa:2')).toMatchObject({ doc: '123456789', tipoTexto: 'prestador', idUser: null, nascimento: null, bloco: null });
    expect(mapa.get('pessoa:3')).toMatchObject({ doc: null, tipoTexto: 'visitante' });
    expect(mapa.has('pessoa:99')).toBe(false);
    expect(mapa.get('prestador:4')).toMatchObject({ doc: null, tipoTexto: 'prestador', idUser: null });
    expect(mapa.get('visitante:5')).toMatchObject({ doc: null, tipoTexto: 'prestador' });
    expect(mapa.get('visitante:6')).toMatchObject({ doc: '999', tipoTexto: 'visitante' });
    expect(mapa.size).toBe(6);
  });

  it('lerCadastros: tabela sem chave não é consultada; lista vazia não consulta nada', async () => {
    const prisma: any = {
      moradores: { findMany: jest.fn(async () => []) },
      pessoas: { findMany: jest.fn(async () => []) },
      prestadores_servico: { findMany: jest.fn(async () => []) },
      visitantes: { findMany: jest.fn(async () => []) },
    };
    await expect(lerCadastros(prisma, 1, [])).resolves.toEqual(new Map());
    await lerCadastros(prisma, 1, [{ tipo: 'pessoa', id: 1 }]);
    expect(prisma.pessoas.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.moradores.findMany).not.toHaveBeenCalled();
    expect(prisma.prestadores_servico.findMany).not.toHaveBeenCalled();
    expect(prisma.visitantes.findMany).not.toHaveBeenCalled();
  });
});
