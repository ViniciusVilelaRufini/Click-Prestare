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
