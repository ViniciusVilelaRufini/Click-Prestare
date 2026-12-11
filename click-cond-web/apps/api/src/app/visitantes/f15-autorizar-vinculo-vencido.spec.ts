import { ForbiddenException } from '@nestjs/common';
import { VisitantesGlobalController } from './visitantes.controller';

/** F15 (11/12) — Autorizar/Negar pelo funcionário-morador confere o vencimento do vínculo com a unidade. */
describe('F15 — autorizar/negar exige vínculo VIGENTE do funcionário-morador', () => {
  const ENV = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeAll(() => { process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'; });
  afterAll(() => {
    if (ENV === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = ENV;
  });

  const funcionario: any = { sub: 9, nome: 'Inquilino', typeAccess: 'Funcionario', user: { id: 9 } };

  function build(vinculos: Array<{ vencimento: Date | null }>) {
    const prisma: any = {
      isConnected: true,
      visitas: { findUnique: jest.fn(async () => ({ id_condominio: 1, id_apartamento: 30 })) },
      apartamentos_Users: {
        findFirst: jest.fn(async () => vinculos[0] ?? null),
        findMany: jest.fn(async () => vinculos),
      },
    };
    const service: any = { autorizar: jest.fn(async () => ({ ok: true })), negar: jest.fn(async () => ({ ok: true })) };
    const ctrl = new VisitantesGlobalController(service, {} as any, prisma);
    return { ctrl, service };
  }

  it('vínculo vencido: 403 em autorizar e negar', async () => {
    const { ctrl, service } = build([{ vencimento: new Date('2020-01-01') }]);
    await expect(ctrl.autorizar(5, undefined, funcionario)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.negar(5, funcionario)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.autorizar).not.toHaveBeenCalled();
    expect(service.negar).not.toHaveBeenCalled();
  });

  it('vínculo sem vencimento ou futuro: passa', async () => {
    for (const venc of [null, new Date('2099-01-01')]) {
      const { ctrl, service } = build([{ vencimento: venc }]);
      await ctrl.autorizar(5, undefined, funcionario);
      expect(service.autorizar).toHaveBeenCalled();
    }
  });

  it('sem vínculo: 403', async () => {
    const { ctrl } = build([]);
    await expect(ctrl.negar(5, funcionario)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
