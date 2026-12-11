import { NotificationsService } from './notifications.service';

const enviados: any[] = [];
let erro: any = null;

jest.mock('firebase-admin', () => ({
  messaging: () => ({
    send: jest.fn(async (msg: any) => {
      if (erro) throw erro;
      enviados.push(msg);
      return 'id';
    }),
  }),
  credential: { cert: jest.fn() },
  initializeApp: jest.fn(),
}));

function montar(ligado = true) {
  const prisma: any = {
    isConnected: true,
    users_Devices: {
      findUnique: jest.fn(async () => ({ id_user: 5 })),
      findMany: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
    users: { updateMany: jest.fn(async () => ({ count: 1 })) },
  };
  const svc = new NotificationsService(prisma);
  (svc as any).enabled = ligado;
  (svc as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { svc, prisma };
}

const carga = { tipo: 'alarme' as const, id: 9, titulo: 'Pânico', corpo: 'x', motivo: 'alarme' as const, criadoEm: new Date(0), passo: 0 };

describe('NotificationsService.enviarAlarme / enviarDados com ttl', () => {
  beforeEach(() => {
    enviados.length = 0;
    erro = null;
  });

  it('manda a carga do alarme para um aparelho só (sem fan-out)', async () => {
    const { svc, prisma } = montar();
    expect(await svc.enviarAlarme('tok-a', 'android', carga, { ttlMs: 30_000 })).toBe('ok');
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toEqual(expect.objectContaining({ token: 'tok-a', android: { priority: 'high', ttl: 30_000 } }));
    expect(prisma.users_Devices.findMany).not.toHaveBeenCalled();
  });

  it('Firebase desligado → desligado; token morto → morto e esquece o token', async () => {
    expect(await montar(false).svc.enviarAlarme('tok', 'ios', carga)).toBe('desligado');
    const { svc, prisma } = montar();
    erro = { errorInfo: { code: 'messaging/registration-token-not-registered' } };
    expect(await svc.enviarAlarme('tok', 'ios', carga)).toBe('morto');
    expect(prisma.users_Devices.deleteMany).toHaveBeenCalledWith({ where: { fcm_token: 'tok' } });
    erro = new Error('rede');
    expect(await svc.enviarAlarme('tok', 'ios', carga)).toBe('falha');
  });

  it('enviarDados mantém 5 min por padrão e aceita outro ttl', async () => {
    const { svc } = montar();
    await svc.enviarDados('t', { a: '1' });
    await svc.enviarDados('t', { a: '1' }, 12_000);
    expect(enviados.map((m) => m.android.ttl)).toEqual([300_000, 12_000]);
  });
});
