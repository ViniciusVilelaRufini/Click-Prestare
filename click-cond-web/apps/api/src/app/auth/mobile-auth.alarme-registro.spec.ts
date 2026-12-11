import { UsersMobileController } from './mobile-auth.controller';
import { MobileAuthService } from './mobile-auth.service';

/** Alarme de plantão: o app novo informa no registro do aparelho a versão do alarme e se está pronto. */
describe('MobileAuthService — registro do aparelho para o alarme de plantão', () => {
  function build() {
    const prisma: any = {
      isConnected: true,
      users_Devices: {
        upsert: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 0 })),
        deleteMany: jest.fn(async () => ({ count: 0 })),
        findFirst: jest.fn(async () => null),
      },
      users: {
        updateMany: jest.fn(async () => ({ count: 0 })),
        update: jest.fn(async () => ({})),
      },
    };
    const svc = new MobileAuthService(
      prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      undefined, undefined,
    );
    return { svc, prisma };
  }
  const reg = (svc: MobileAuthService, alarme?: { versao?: unknown; pronto?: unknown; critico?: unknown }) =>
    svc.updateFcmToken(1, 'fcm-x', 'android', undefined, false, undefined, undefined, undefined, 4, alarme);
  const args = (prisma: any) => prisma.users_Devices.upsert.mock.calls[0][0];

  it('grava alarme_versao, alarme_pronto e alarme_critico no create e no update', async () => {
    const { svc, prisma } = build();
    await reg(svc, { versao: 1, pronto: 1, critico: 0 });
    const a = args(prisma);
    for (const lado of [a.create, a.update]) {
      expect(lado.alarme_versao).toBe(1);
      expect(lado.alarme_pronto).toBe(1);
      expect(lado.alarme_critico).toBe(0);
      expect(lado.interfone_versao).toBe(4);
    }
  });

  it('pronto/crítico aceitam booleano (true → 1, false → 0)', async () => {
    const { svc, prisma } = build();
    await reg(svc, { versao: 1, pronto: false, critico: true });
    expect(args(prisma).update).toMatchObject({ alarme_pronto: 0, alarme_critico: 1 });
  });

  it('app antigo (sem os campos) não mexe em nada do alarme', async () => {
    const { svc, prisma } = build();
    await reg(svc);
    const a = args(prisma);
    for (const campo of ['alarme_versao', 'alarme_pronto', 'alarme_critico']) {
      expect(campo in a.update).toBe(false);
      expect(campo in a.create).toBe(false);
    }
  });

  it('valores inválidos são ignorados campo a campo', async () => {
    for (const ruim of [-1, 100, '1', 1.5, null, 2, 'sim']) {
      const { svc, prisma } = build();
      await reg(svc, { versao: ruim, pronto: ruim, critico: ruim });
      const a = args(prisma);
      for (const campo of ['alarme_versao', 'alarme_pronto', 'alarme_critico']) {
        // 2 é versão válida, mas não é 0/1.
        if (ruim === 2 && campo === 'alarme_versao') continue;
        expect(campo in a.update).toBe(false);
        expect(campo in a.create).toBe(false);
      }
    }
    const { svc, prisma } = build();
    await reg(svc, { versao: 0, pronto: 'x' });
    expect(args(prisma).update.alarme_versao).toBe(0);
    expect('alarme_pronto' in args(prisma).update).toBe(false);
  });

  it('o controller repassa os campos do corpo ao serviço', () => {
    const service = { updateFcmToken: jest.fn(async () => ({ success: true })) };
    const c = new UsersMobileController(service as any);
    c.updateFcmToken({ sub: 1 } as any, {
      fcm_token: 'fcm-x', plataforma: 'android', interfone_versao: 4, alarme_versao: 1, alarme_pronto: 1, alarme_critico: 0,
    });
    expect(service.updateFcmToken).toHaveBeenCalledWith(
      1, 'fcm-x', 'android', undefined, false, undefined, undefined, undefined, 4, { versao: 1, pronto: 1, critico: 0 },
    );
  });
});
