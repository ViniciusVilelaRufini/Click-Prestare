import { FinanceiroService } from './financeiro.service';

/** F5 (11/12) — o expurgo de unidades fantasma revoga o que os moradores vinculados a elas cadastraram. */
describe('F5 — adminLimparCobrancasZeradas revoga acessos da unidade expurgada', () => {
  it('chama a revogação para cada vínculo da unidade fantasma', async () => {
    const prisma: any = {
      isConnected: true,
      apartamentos: {
        findMany: jest.fn(async () => [
          { id: 40, apto: '000', bloco: 'Condominio' },
          { id: 41, apto: '101', bloco: 'A' },
        ]),
        deleteMany: jest.fn(async () => ({ count: 1 })),
      },
      financeiro: { findMany: jest.fn(async () => []), deleteMany: jest.fn(async () => ({ count: 0 })) },
      apartamentos_Users: {
        findMany: jest.fn(async () => [{ id_user: 7, id_apto: 40 }]),
        deleteMany: jest.fn(async () => ({ count: 1 })),
      },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };
    const revogador: any = { revogarUnidadesPerdidas: jest.fn(async () => null) };
    const tenant: any = { assertCondominio: jest.fn(async () => undefined) };
    const svc = new FinanceiroService(
      prisma, {} as any, {} as any, {} as any, { registrar: jest.fn(async () => undefined) } as any, {} as any, tenant,
      { get: jest.fn(() => revogador) } as any,
    );
    await svc.adminLimparCobrancasZeradas(1, 'op', { sub: 1, typeAccess: 'Sindico' } as any);
    expect(prisma.apartamentos_Users.findMany).toHaveBeenCalledWith({ where: { id_apto: { in: [40] } }, select: { id_user: true, id_apto: true } });
    expect(revogador.revogarUnidadesPerdidas).toHaveBeenCalledWith(7, 1, [40], 'unidade fantasma expurgada');
  });
});
