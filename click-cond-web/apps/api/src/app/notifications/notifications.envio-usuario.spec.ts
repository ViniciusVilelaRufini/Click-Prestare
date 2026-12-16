import { NotificationsService } from './notifications.service';

/**
 * Entrega 3 da IA de diagnóstico: envio para um usuário (todos os aparelhos dele) e teste de aparelho
 * por aparelho pedido pelo operador. Token morto sai da tabela, senão o `podemTocar` seguinte contaria
 * um celular que não existe.
 */
const enviados: any[] = [];
const erros = new Map<string, any>();
const send = jest.fn(async (msg: any) => {
  const erro = erros.get(msg.token);
  if (erro) throw erro;
  enviados.push(msg);
  return `id-${msg.token}`;
});

jest.mock('firebase-admin', () => ({
  messaging: () => ({ send }),
  credential: { cert: jest.fn() },
  initializeApp: jest.fn(),
}));

const MORTO = { errorInfo: { code: 'messaging/registration-token-not-registered' }, message: 'not registered' };

function build(devices: Array<{ id_user: number; fcm_token: string; plataforma?: string | null }>, fcmDoUsuario: string | null) {
  const prisma: any = {
    isConnected: true,
    users_Devices: {
      findMany: jest.fn(async ({ where }: any) =>
        devices.filter((d) => d.id_user === where.id_user).map((d) => ({ fcm_token: d.fcm_token, plataforma: d.plataforma ?? null })),
      ),
      findUnique: jest.fn(async ({ where }: any) => devices.find((d) => d.fcm_token === where.fcm_token) ?? null),
      findFirst: jest.fn(async () => null),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
    users: {
      findUnique: jest.fn(async () => ({ fcm_token: fcmDoUsuario })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  };
  const svc = new NotificationsService(prisma);
  (svc as any).enabled = true;
  return { svc, prisma };
}

describe('NotificationsService — envio por usuário e teste de aparelhos', () => {
  beforeEach(() => {
    enviados.length = 0;
    erros.clear();
    send.mockClear();
  });

  it('enviarParaUsuario junta Users_Devices e fcm_token sem repetir', async () => {
    const { svc } = build(
      [
        { id_user: 7, fcm_token: 'tok-a', plataforma: 'android' },
        { id_user: 7, fcm_token: 'tok-b', plataforma: 'ios' },
        { id_user: 8, fcm_token: 'tok-vizinho' },
      ],
      'tok-a', // fcm_token do usuário repete o aparelho A
    );
    const r = await svc.enviarParaUsuario(7, 'Cond: teste', 'Corpo', { type: 'foto_refazer' });
    expect(enviados.map((m) => m.token).sort()).toEqual(['tok-a', 'tok-b']);
    expect(enviados[0].data).toEqual({ type: 'foto_refazer' });
    expect(r).toEqual({ aparelhos: 2, entregues: 2 });
  });

  it('enviarParaUsuario inclui o fcm_token que não está em Users_Devices', async () => {
    const { svc } = build([{ id_user: 7, fcm_token: 'tok-a' }], 'tok-antigo');
    const r = await svc.enviarParaUsuario(7, 'T', 'C');
    expect(enviados.map((m) => m.token).sort()).toEqual(['tok-a', 'tok-antigo']);
    expect(r).toEqual({ aparelhos: 2, entregues: 2 });
  });

  it('enviarParaUsuario com token morto apaga o token e não conta como entregue', async () => {
    const { svc, prisma } = build([{ id_user: 7, fcm_token: 'tok-a' }, { id_user: 7, fcm_token: 'tok-b' }], null);
    erros.set('tok-b', MORTO);
    const r = await svc.enviarParaUsuario(7, 'T', 'C');
    expect(r).toEqual({ aparelhos: 2, entregues: 1 });
    expect(prisma.users_Devices.deleteMany).toHaveBeenCalledWith({ where: { fcm_token: 'tok-b' } });
  });

  it('enviarParaUsuario sem aparelho nenhum devolve zero sem enviar', async () => {
    const { svc } = build([], null);
    expect(await svc.enviarParaUsuario(7, 'T', 'C')).toEqual({ aparelhos: 0, entregues: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('testarAparelhosDoUsuario apaga token morto e devolve morto', async () => {
    const { svc, prisma } = build(
      [
        { id_user: 7, fcm_token: 'tok-android', plataforma: 'android' },
        { id_user: 7, fcm_token: 'tok-iphone', plataforma: 'ios' },
      ],
      'tok-android',
    );
    erros.set('tok-iphone', MORTO);
    const r = await svc.testarAparelhosDoUsuario(7, 'Cond: teste de aviso', 'Se você recebeu, os avisos chegam.');
    expect(r).toEqual([
      { plataforma: 'android', resultado: 'ok' },
      { plataforma: 'ios', resultado: 'morto' },
    ]);
    expect(prisma.users_Devices.deleteMany).toHaveBeenCalledWith({ where: { fcm_token: 'tok-iphone' } });
    expect(prisma.users.updateMany).toHaveBeenCalledWith({ where: { fcm_token: 'tok-iphone' }, data: { fcm_token: null } });
    // Mesmo payload do diagnóstico (alerta com som, prioridade alta) + data.type.
    expect(enviados[0]).toMatchObject({
      token: 'tok-android',
      notification: { title: 'Cond: teste de aviso', body: 'Se você recebeu, os avisos chegam.' },
      data: { type: 'teste_aviso' },
      apns: { headers: { 'apns-priority': '10', 'apns-push-type': 'alert' } },
      android: { priority: 'high' },
    });
  });

  it('testarAparelhosDoUsuario: outra falha do FCM devolve falha e não apaga o token', async () => {
    const { svc, prisma } = build([{ id_user: 7, fcm_token: 'tok-a', plataforma: 'android' }], null);
    erros.set('tok-a', { errorInfo: { code: 'messaging/internal-error' }, message: 'boom' });
    expect(await svc.testarAparelhosDoUsuario(7, 'T', 'C')).toEqual([{ plataforma: 'android', resultado: 'falha' }]);
    expect(prisma.users_Devices.deleteMany).not.toHaveBeenCalled();
  });

  it('testarAparelhosDoUsuario com firebase desligado devolve desligado sem consultar', async () => {
    const { svc } = build(
      [
        { id_user: 7, fcm_token: 'tok-a', plataforma: 'android' },
        { id_user: 7, fcm_token: 'tok-b', plataforma: 'ios' },
      ],
      null,
    );
    (svc as any).enabled = false;
    const r = await svc.testarAparelhosDoUsuario(7, 'T', 'C');
    expect(r).toEqual([
      { plataforma: 'android', resultado: 'desligado' },
      { plataforma: 'ios', resultado: 'desligado' },
    ]);
    expect(send).not.toHaveBeenCalled();
  });
  it('falha de banco ao listar aparelhos sobe (não vira "sem aparelho")', async () => {
    const { svc, prisma } = build([], null);
    prisma.users_Devices.findMany.mockRejectedValue(new Error('banco caiu'));
    await expect(svc.enviarParaUsuario(7, 'T', 'C')).rejects.toThrow('banco caiu');
    await expect(svc.testarAparelhosDoUsuario(7, 'T', 'C')).rejects.toThrow('banco caiu');
    expect(send).not.toHaveBeenCalled();
  });

  it('banco desconectado também não é "sem aparelho": lança', async () => {
    const { svc, prisma } = build([{ id_user: 7, fcm_token: 'tok-a', plataforma: 'android' }], null);
    prisma.isConnected = false;
    await expect(svc.enviarParaUsuario(7, 'T', 'C')).rejects.toThrow();
    await expect(svc.testarAparelhosDoUsuario(7, 'T', 'C')).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
