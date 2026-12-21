import { MobileAuthService } from './mobile-auth.service';

/**
 * Feed de notificações: o recorte filtra depois de buscar; se os 100 mais novos
 * são quase todos de outro bloco, busca mais páginas até juntar 20 (teto de 5).
 */
describe('MobileAuthService — getNotificacoes() junta 20 comunicados visíveis em várias páginas', () => {
  function build(total: number, visivel: (i: number) => boolean) {
    const todos = Array.from({ length: total }, (_, i) => ({
      id: i + 1, id_condominio: 1, titulo: `C${i + 1}`, descricao: 'x',
      alvo: visivel(i) ? 'todos' : 'blocos',
      created_at: new Date(Date.now() - i * 1000),
      destinos: visivel(i) ? [] : [{ bloco: 'Z', id_apto: null }],
    }));
    const prisma: any = {
      isConnected: true,
      users: { findUnique: jest.fn(async () => ({ notif_encomendas: 0, notif_comunicados: 1, notif_ocorrencias: 0, notif_visitantes: 0 })) },
      moradores: { findMany: jest.fn(async () => []) },
      apartamentos_Users: { findMany: jest.fn(async () => [{ id_apto: 8, apartamento: { id_condominio: 1, bloco: 'B', apto: '201' } }]) },
      comunicados: {
        findMany: jest.fn(async ({ skip = 0, take }: any) => todos.slice(skip, skip + take)),
      },
      ocorrencias: { findMany: jest.fn(async () => []) },
      encomendas: { findMany: jest.fn(async () => []) },
      visitantes: { findMany: jest.fn(async () => []) },
      visitas: { findMany: jest.fn(async () => []) },
      financeiro: { findMany: jest.fn(async () => []) },
      areas_Sociais_Agendamentos: { findMany: jest.fn(async () => []) },
    };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    jest.spyOn(svc as any, 'getMeusEventos').mockResolvedValue([]);
    return { svc, prisma };
  }
  const comunicadosDe = (itens: any[]) => itens.filter((i) => i.tipo === 'comunicado');

  it('os 100 mais novos são de outro bloco: busca a página seguinte e chega a 20', async () => {
    // 0..99 invisíveis; 100..139 visíveis.
    const { svc, prisma } = build(140, (i) => i >= 100);
    const itens: any[] = await svc.getNotificacoes(9);
    expect(comunicadosDe(itens)).toHaveLength(20);
    expect(prisma.comunicados.findMany).toHaveBeenCalledTimes(2);
  });

  it('para quando junta 20 (não busca páginas a mais)', async () => {
    const { svc, prisma } = build(300, () => true);
    const itens: any[] = await svc.getNotificacoes(9);
    expect(comunicadosDe(itens)).toHaveLength(20);
    expect(prisma.comunicados.findMany).toHaveBeenCalledTimes(1);
  });

  it('para quando acabam os comunicados', async () => {
    const { svc, prisma } = build(130, (i) => i % 10 === 0);
    const itens: any[] = await svc.getNotificacoes(9);
    expect(comunicadosDe(itens)).toHaveLength(13);
    expect(prisma.comunicados.findMany).toHaveBeenCalledTimes(2);
  });

  it('teto de 5 páginas', async () => {
    const { svc, prisma } = build(1000, () => false);
    const itens: any[] = await svc.getNotificacoes(9);
    expect(comunicadosDe(itens)).toHaveLength(0);
    expect(prisma.comunicados.findMany).toHaveBeenCalledTimes(5);
  });

  it('comunicado novo entre duas páginas desliza os itens: sem id repetido', async () => {
    const { svc, prisma } = build(120, (i) => i % 2 === 0 ? false : true);
    const orig = prisma.comunicados.findMany.getMockImplementation()!;
    // Segunda página volta com o último item da primeira de novo (deslize de 1).
    prisma.comunicados.findMany.mockImplementation(async (a: any) => orig({ ...a, skip: a.skip ? a.skip - 1 : 0 }));
    const itens: any[] = await svc.getNotificacoes(9);
    const ids = comunicadosDe(itens).map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(20);
  });
});
