import { ForbiddenException } from '@nestjs/common';
import { MobileAuthService } from './mobile-auth.service';
import { operadorComFake } from './testing/operador-com.fake';

/** F3-4 (11/12): funcionário do app sem a flag `apartamentos` não lê CPF/telefone/nascimento dos moradores. */
describe('F3-4 — leituras de dados pessoais pelo app exigem a flag', () => {
  const funcApp: any = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario', user: { id: 20 } };

  function build(flags: Parameters<typeof operadorComFake>[0], vinculoComApto = false) {
    const prisma: any = {
      isConnected: true,
      moradores: { findMany: jest.fn(async () => []) },
      apartamentos: { findUnique: jest.fn(async () => ({ id_condominio: 1 })) },
      apartamentos_Users: {
        findMany: jest.fn(async () => []),
        findFirst: jest.fn(async () => (vinculoComApto ? { id_apto: 3 } : null)),
      },
      users: { findMany: jest.fn(async () => []) },
    };
    const tenant: any = {
      assertCondominio: jest.fn(async () => undefined),
      assertEntidade: jest.fn(async () => undefined),
      ...operadorComFake(flags),
    };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, {} as any, {} as any, tenant);
    jest.spyOn(svc as any, 'assertAptoDoMorador').mockResolvedValue(undefined);
    return { svc, prisma };
  }

  it('getAllMoradores: 403 sem a flag, passa com ela', async () => {
    await expect(build({}).svc.getAllMoradores(1, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build({ apartamentos: true }).svc.getAllMoradores(1, funcApp)).resolves.toEqual([]);
  });

  it('getMoradoresApto de outra unidade: 403 sem a flag; da própria unidade passa', async () => {
    await expect(build({}).svc.getMoradoresApto(3, undefined, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build({}, true).svc.getMoradoresApto(3, undefined, funcApp)).resolves.toBeDefined();
    await expect(build({ apartamentos: true }).svc.getMoradoresApto(3, undefined, funcApp)).resolves.toBeDefined();
  });
});
