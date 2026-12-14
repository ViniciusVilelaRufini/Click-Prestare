import { MobileAuthService } from './mobile-auth.service';

/**
 * 14/12: um usuário pode ter vários aparelhos. Registrar o tablet (ou um segundo
 * celular, ou o emulador) não pode apagar o celular de verdade — ele deixava de
 * receber o interfone, o card ao vivo e o alarme sem aviso nenhum.
 */
describe('MobileAuthService — vários aparelhos por usuário', () => {
  function build(maisRecentes: { id: number }[] = []) {
    const prisma: any = {
      isConnected: true,
      users_Devices: {
        upsert: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 0 })),
        deleteMany: jest.fn(async () => ({ count: 0 })),
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => maisRecentes),
      },
      users: {
        updateMany: jest.fn(async () => ({ count: 0 })),
        update: jest.fn(async () => ({})),
      },
    };
    const svc = new MobileAuthService(
      prisma,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
    );
    return { svc, prisma };
  }
  const CARD = 'ffeeddccbbaa99887766554433221100';

  it('registrar um aparelho não apaga os outros aparelhos do usuário', async () => {
    const { svc, prisma } = build();
    await svc.updateFcmToken(1, 'fcm-tablet', 'android');
    for (const [args] of prisma.users_Devices.deleteMany.mock.calls) {
      expect(args.where).not.toEqual({ id_user: 1, fcm_token: { not: 'fcm-tablet' } });
      // Nenhuma remoção ampla por usuário: só por id (o teto de aparelhos).
      expect(args.where.id).toBeDefined();
    }
  });

  it('o token de abertura do card sai de outros registros (o iPhone não recebe o card duas vezes)', async () => {
    const { svc, prisma } = build();
    await svc.updateFcmToken(1, 'fcm-x', 'iOS', CARD);
    expect(prisma.users_Devices.updateMany).toHaveBeenCalledWith({
      where: { card_token_inicio: CARD, fcm_token: { not: 'fcm-x' } },
      data: { card_token_inicio: null },
    });
  });

  it('sem token de card válido não mexe nos outros registros', async () => {
    const { svc, prisma } = build();
    await svc.updateFcmToken(1, 'fcm-x', 'iOS');
    await svc.updateFcmToken(1, 'fcm-x', 'iOS', 'lixo!');
    const doCard = prisma.users_Devices.updateMany.mock.calls.filter(([a]: any) => 'card_token_inicio' in a.where);
    expect(doCard).toHaveLength(0);
  });

  it('teto: apaga só os aparelhos além dos 5 mais recentes do usuário', async () => {
    const { svc, prisma } = build([{ id: 40 }, { id: 41 }]);
    await svc.updateFcmToken(1, 'fcm-x', 'android');
    expect(prisma.users_Devices.findMany).toHaveBeenCalledWith({
      where: { id_user: 1 },
      orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
      skip: 5,
      select: { id: true },
    });
    expect(prisma.users_Devices.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [40, 41] } } });
  });

  it('teto: até 5 aparelhos, nada é apagado', async () => {
    const { svc, prisma } = build([]);
    await svc.updateFcmToken(1, 'fcm-x', 'android');
    expect(prisma.users_Devices.deleteMany).not.toHaveBeenCalled();
  });

  it('falha no teto não impede o registro', async () => {
    const { svc, prisma } = build();
    prisma.users_Devices.findMany.mockRejectedValueOnce(new Error('banco fora'));
    await expect(svc.updateFcmToken(1, 'fcm-x', 'android')).resolves.toEqual({ success: true });
    expect(prisma.users.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { fcm_token: 'fcm-x' } });
  });
});
