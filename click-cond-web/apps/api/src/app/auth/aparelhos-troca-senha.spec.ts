import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { MobileAuthService } from './mobile-auth.service';
import { apagarAparelhosDaConta } from './aparelhos-da-conta.util';

/**
 * Seg-pessoas (11/12), achado 8: trocar/redefinir a senha derruba os tokens, mas o celular perdido seguia
 * recebendo o push do interfone (CallKit) e o card ao vivo. Agora os aparelhos da conta saem junto.
 */
describe('Troca de senha apaga os aparelhos (Users_Devices) da conta', () => {
  it('app: updatePassword', async () => {
    const hash = await bcrypt.hash('atual', 4);
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn(async () => ({ id: 9, password: hash })),
        update: jest.fn(async () => ({
          id: 9, login: 'm@t', photo: null, sindicos: [], moradores: [{ nome: 'M' }], funcionarios: [], sindicosCondominios: [],
        })),
      },
      users_Devices: { deleteMany: jest.fn(async () => ({ count: 2 })) },
    };
    const svc = new MobileAuthService(prisma, { sign: jest.fn(() => 't') } as any, {} as any, {} as any, {} as any, {} as any);
    await svc.updatePassword(9, 'nova-senha', 'Morador', 'atual', 'tok-deste-celular');
    // Regressão 11/12 (I1): o aparelho que trocou a senha fica; os outros saem.
    expect(prisma.users_Devices.deleteMany).toHaveBeenCalledWith({
      where: { id_user: 9, fcm_token: { not: 'tok-deste-celular' } },
    });
  });

  it('app antigo (sem fcm_token): não apaga nenhum aparelho — quem trocou não fica sem push', async () => {
    const hash = await bcrypt.hash('atual', 4);
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn(async () => ({ id: 9, password: hash })),
        update: jest.fn(async () => ({
          id: 9, login: 'm@t', photo: null, sindicos: [], moradores: [{ nome: 'M' }], funcionarios: [], sindicosCondominios: [],
        })),
      },
      users_Devices: { deleteMany: jest.fn(async () => ({ count: 2 })) },
    };
    const svc = new MobileAuthService(prisma, { sign: jest.fn(() => 't') } as any, {} as any, {} as any, {} as any, {} as any);
    await svc.updatePassword(9, 'nova-senha', 'Morador', 'atual');
    expect(prisma.users_Devices.deleteMany).not.toHaveBeenCalled();
  });

  it('console: changePassword', async () => {
    const hash = await bcrypt.hash('atual', 4);
    const prisma: any = {
      isConnected: true,
      users: { findUnique: jest.fn(async () => ({ id: 42, password: hash })), update: jest.fn(async () => ({})) },
      users_Devices: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    };
    const svc = new AuthService(prisma, { sign: jest.fn(() => 'x'), decode: jest.fn(() => ({})) } as any, {} as any);
    await svc.changePassword(42, 'atual', 'nova-senha', 'Sindico', { sub: 42, nome: 'S', id_condominio: 7, typeAccess: 'Sindico', iat: 1, exp: 2 } as any);
    expect(prisma.users_Devices.deleteMany).toHaveBeenCalledWith({ where: { id_user: 42 } });
  });

  it('falha ao apagar não derruba a troca (nunca lança)', async () => {
    const logger = { warn: jest.fn() };
    await expect(
      apagarAparelhosDaConta({ users_Devices: { deleteMany: jest.fn(async () => { throw new Error('fora'); }) } }, 9, logger),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});
