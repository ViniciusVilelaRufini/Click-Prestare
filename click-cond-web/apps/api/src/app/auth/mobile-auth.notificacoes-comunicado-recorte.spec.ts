import { MobileAuthService } from './mobile-auth.service';

/**
 * Comunicado por bloco ou unidade (Task 4, fix C-1): o feed de notificações
 * do app usa a mesma regra de visibilidade do ComunicadosService — morador
 * fora do recorte não vê título nem texto; 'todos' segue como sempre.
 */
describe('MobileAuthService — getNotificacoes() respeita o recorte do comunicado', () => {
  const comunicados = [
    { id: 1, id_condominio: 1, titulo: 'Geral', descricao: 'Para todos', alvo: 'todos', created_at: new Date(), destinos: [] },
    { id: 2, id_condominio: 1, titulo: 'Só A', descricao: 'Bloco A', alvo: 'blocos', created_at: new Date(), destinos: [{ bloco: 'A', id_apto: null }] },
    { id: 3, id_condominio: 1, titulo: 'Só B', descricao: 'Bloco B', alvo: 'blocos', created_at: new Date(), destinos: [{ bloco: ' b ', id_apto: null }] },
    { id: 4, id_condominio: 1, titulo: 'Só 101', descricao: 'Unidade', alvo: 'unidades', created_at: new Date(), destinos: [{ bloco: null, id_apto: 7 }] },
    // Mesmo bloco "B" de outro condomínio não serve para o recorte do condomínio 2.
    { id: 5, id_condominio: 2, titulo: 'Só B do 2', descricao: 'x', alvo: 'blocos', created_at: new Date(), destinos: [{ bloco: 'B', id_apto: null }] },
  ];

  function build() {
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn(async () => ({ notif_encomendas: 0, notif_comunicados: 1, notif_ocorrencias: 0, notif_visitantes: 0 })),
      },
      moradores: { findMany: jest.fn(async () => []) },
      // Morador do Bloco B no condomínio 1 e do Bloco A no condomínio 2.
      apartamentos_Users: {
        findMany: jest.fn(async () => [
          { id_apto: 8, apartamento: { id_condominio: 1, bloco: 'B', apto: '201' } },
          { id_apto: 20, apartamento: { id_condominio: 2, bloco: 'A', apto: '1' } },
        ]),
      },
      comunicados: {
        findMany: jest.fn(async ({ where }: any) => comunicados.filter((c) => where.id_condominio.in.includes(c.id_condominio))),
      },
      ocorrencias: { findMany: jest.fn(async () => []) },
      encomendas: { findMany: jest.fn(async () => []) },
      visitantes: { findMany: jest.fn(async () => []) },
      visitas: { findMany: jest.fn(async () => []) },
      financeiro: { findMany: jest.fn(async () => []) },
      areas_Sociais_Agendamentos: { findMany: jest.fn(async () => []) },
    };
    const svc = new MobileAuthService(
      prisma, {} as any, {} as any, {} as any, {} as any, {} as any,
      {} as any, {} as any, {} as any, {} as any,
    );
    jest.spyOn(svc as any, 'getMeusEventos').mockResolvedValue([]);
    return { svc, prisma };
  }

  it("morador do Bloco B não vê o comunicado só do Bloco A; vê o 'todos' e o do bloco dele", async () => {
    const { svc, prisma } = build();
    const itens: any[] = await svc.getNotificacoes(9);
    const ids = itens.filter((i) => i.tipo === 'comunicado').map((i) => i.id).sort();
    expect(ids).toEqual(['comunicado-1', 'comunicado-3']);
    // O feed carrega o recorte junto (nada de consulta por comunicado).
    expect(prisma.comunicados.findMany.mock.calls[0][0].include).toEqual({ destinos: { select: { bloco: true, id_apto: true } } });
  });
});
