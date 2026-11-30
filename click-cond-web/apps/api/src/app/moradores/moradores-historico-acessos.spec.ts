import { MoradoresService } from './moradores.service';

describe('MoradoresService.atividade — histórico de acessos pela pessoa tipada', () => {
  function build(acessos: any[]) {
    const prisma: any = {
      isConnected: true,
      moradores: { findUnique: jest.fn(async () => ({ id: 5, id_user: 40, id_condominio: 1, apartamento: '', bloco: '' })) },
      visitantes: { findMany: jest.fn(async () => []) },
      encomendas: { findMany: jest.fn(async () => []) },
      ocorrencias: { findMany: jest.fn(async () => []) },
      acessos_Facial: { findMany: jest.fn(async () => acessos) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 3, nome: 'Portão', tipo: 'entrada' }]) },
    };
    const svc = new MoradoresService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { svc, prisma };
  }

  it('histórico do morador inclui evento com id_morador e tipo funcionario', async () => {
    const ev = { id: 1, id_device: 3, tipo_dispositivo: 'facial', evento: 'entrada', confianca: 0.9, timestamp: new Date('2026-11-25T09:00:00Z') };
    const { svc, prisma } = build([ev]);
    const r: any = await svc.atividade(5);
    const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
    expect(where.id_condominio).toBe(1);
    // Morador que também é funcionário (tipo_pessoa 'funcionario', id_morador preenchido) casa pela coluna.
    expect(where.OR[0]).toEqual({ id_morador: { in: [5] } });
    expect(where.OR[1]).toEqual({ id_morador: null, tipo_pessoa: { in: ['morador'] }, id_pessoa: { in: [5] } });
    expect(r.acessos).toHaveLength(1);
  });
});
