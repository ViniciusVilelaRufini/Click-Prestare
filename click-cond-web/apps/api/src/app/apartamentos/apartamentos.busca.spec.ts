import { ApartamentosService } from './apartamentos.service';

describe('ApartamentosService.findAll — busca por bloco + apartamento', () => {
  const unidades = [
    { id: 1, bloco: 'Bloco A', apto: '106', fracao: null, qtd_vagas: 0, id_condominio: 1, users: [] },
    { id: 2, bloco: 'Bloco B', apto: '104', fracao: null, qtd_vagas: 0, id_condominio: 1, users: [] },
    { id: 3, bloco: 'Bloco C', apto: '104', fracao: null, qtd_vagas: 0, id_condominio: 1, users: [] },
  ];
  function build() {
    const prisma: any = { isConnected: true, apartamentos: { findMany: jest.fn(async () => unidades) } };
    const service = new ApartamentosService(prisma, {} as any, { registrar: jest.fn() } as any);
    return { service, prisma };
  }
  const ids = (r: any[]) => r.map((a) => a.id);

  it.each(['b 104', 'b104', 'Bloco B 104'])('"%s" acha só Bloco B · 104', async (t) => {
    expect(ids(await build().service.findAll(1, t))).toEqual([2]);
  });

  it('a 106 acha Bloco A · 106', async () => {
    expect(ids(await build().service.findAll(1, 'a 106'))).toEqual([1]);
  });

  it('% não devolve todas as unidades', async () => {
    expect(await build().service.findAll(1, '%')).toEqual([]);
  });

  it('termo é limitado a 100 caracteres', async () => {
    const r = await build().service.findAll(1, '1'.repeat(500));
    expect(r).toEqual([]);
  });

  it('sem busca devolve tudo', async () => {
    expect(ids(await build().service.findAll(1))).toEqual([1, 2, 3]);
  });
});

describe('ApartamentosService.findAll — busca pelo nome do morador', () => {
  const morador = (id_user: number, name: string | null) => ({ id_user, user: { name } });
  const unidades = [
    { id: 1, bloco: 'Bloco A', apto: '101', fracao: null, qtd_vagas: 0, id_condominio: 1, users: [morador(7, 'Vinícius Rufini'), morador(8, 'Ana Souza')] },
    { id: 2, bloco: 'Bloco B', apto: '104', fracao: null, qtd_vagas: 0, id_condominio: 1, users: [morador(9, 'Beatriz Vilela'), morador(10, null)] },
    { id: 3, bloco: 'Bloco C', apto: '201', fracao: null, qtd_vagas: 0, id_condominio: 1, users: [] },
  ];
  function build() {
    const prisma: any = { isConnected: true, apartamentos: { findMany: jest.fn(async () => unidades) } };
    return new ApartamentosService(prisma, {} as any, { registrar: jest.fn() } as any);
  }

  it('"vinicius" acha a unidade dele, sem acento e sem caixa, e devolve só o nome que casou', async () => {
    const r = await build().findAll(1, 'vinicius');
    expect(r.map((a: any) => a.id)).toEqual([1]);
    expect((r[0] as any).moradoresEncontrados).toEqual(['Vinícius Rufini']);
    expect(r[0].qtdMoradores).toBe(2);
  });

  it('cada palavra começa uma palavra do nome ("vi ru"); "vil" acha Vilela', async () => {
    const svc = build();
    expect((await svc.findAll(1, 'vi ru')).map((a: any) => a.id)).toEqual([1]);
    expect((await svc.findAll(1, 'vil')).map((a: any) => a.id)).toEqual([2]);
  });

  it('busca por bloco/apto não traz nomes', async () => {
    const r = await build().findAll(1, 'b 104');
    expect(r.map((a: any) => a.id)).toEqual([2]);
    expect((r[0] as any).moradoresEncontrados).toBeUndefined();
  });

  it('uma letra só ou termo com número não busca por nome', async () => {
    const svc = build();
    expect((await svc.findAll(1, 'v')).map((a: any) => a.id)).toEqual([]);
    expect((await svc.findAll(1, 'ana 1')).map((a: any) => a.id)).toEqual([]);
  });

  it('sem busca não devolve nomes', async () => {
    const r = await build().findAll(1);
    expect(r.every((a: any) => a.moradoresEncontrados === undefined)).toBe(true);
  });
});
