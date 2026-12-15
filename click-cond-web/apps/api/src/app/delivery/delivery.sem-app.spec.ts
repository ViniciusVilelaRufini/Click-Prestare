import { DeliveryService } from './delivery.service';

/** Fila da portaria: avisa quando ninguém da unidade tem o app (nenhum fcm_token). */
describe('DeliveryService — sem_app na lista da portaria', () => {
  const porteiro = { sub: 20, id_condominio: 1, nome: 'Portaria Dia' } as any;

  function montar(linhas: any[], vinculos: any[]) {
    const prisma: any = {
      isConnected: true,
      apartamentos_Users: { findMany: jest.fn(async () => vinculos) },
      deliveryAtendimentos: { findMany: jest.fn(async () => linhas) },
    };
    const tenant: any = { assertCondominio: jest.fn(), assertEntidade: jest.fn() };
    const service = new DeliveryService(prisma, { sendPushNotification: jest.fn() } as any, tenant, { exigirArquivoDoRegistro: jest.fn() } as any, undefined as any);
    return { service, prisma };
  }
  const linha = (id: number, id_apartamento: number, status: string) => ({ id, id_apartamento, status, eventos: [], pedidosPortao: [] });

  it.each(['ativos', 'hoje'])('escopo %s: uma consulta só, sem_app por unidade, só em AGUARDANDO_AUTORIZACAO', async (escopo) => {
    const { service, prisma } = montar(
      [linha(1, 10, 'AGUARDANDO_AUTORIZACAO'), linha(2, 20, 'AGUARDANDO_AUTORIZACAO'), linha(3, 10, 'CHEGOU'), linha(4, 30, 'AGUARDANDO_AUTORIZACAO')],
      [
        { id_apto: 10, user: { fcm_token: 'tok' } },
        { id_apto: 20, user: { fcm_token: null } },
        { id_apto: 20, user: { fcm_token: '' } },
      ],
    );
    const r: any[] = await service.listarAtendimentos(1, undefined, porteiro, { escopo });
    expect(r.find((a) => a.id === 1).sem_app).toBe(false);
    expect(r.find((a) => a.id === 2).sem_app).toBe(true);
    expect(r.find((a) => a.id === 4).sem_app).toBe(true); // unidade sem moradores vinculados
    expect('sem_app' in r.find((a) => a.id === 3)).toBe(false);
    expect(prisma.apartamentos_Users.findMany).toHaveBeenCalledTimes(1);
  });

  it('sem nenhum AGUARDANDO: não consulta vínculos', async () => {
    const { service, prisma } = montar([linha(3, 10, 'CHEGOU')], []);
    const r: any[] = await service.listarAtendimentos(1, undefined, porteiro, { escopo: 'ativos' });
    expect('sem_app' in r[0]).toBe(false);
    expect(prisma.apartamentos_Users.findMany).not.toHaveBeenCalled();
  });

  it('falha na consulta: a lista sai sem a chave', async () => {
    const { service, prisma } = montar([linha(1, 10, 'AGUARDANDO_AUTORIZACAO')], []);
    prisma.apartamentos_Users.findMany.mockRejectedValueOnce(new Error('db'));
    const r: any[] = await service.listarAtendimentos(1, undefined, porteiro, { escopo: 'ativos' });
    expect('sem_app' in r[0]).toBe(false);
  });
});
