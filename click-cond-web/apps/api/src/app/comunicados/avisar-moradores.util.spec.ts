import { avisarMoradoresDoCondominio } from './avisar-moradores.util';

/**
 * J17 da revisão dos ciclos (jobs): o push do comunicado saía em série (um
 * await por morador — minutos num condomínio grande, e um deploy no meio
 * deixava parte sem aviso) e avisava o próprio autor do que ele publicou.
 */
describe('avisarMoradoresDoCondominio', () => {
  function deps(n: number, push: (token: string) => Promise<unknown>) {
    const users = Array.from({ length: n }, (_, i) => ({ fcm_token: `t${i}` }));
    const prisma: any = { users: { findMany: jest.fn(async () => users) } };
    const notifications: any = { sendPushNotification: jest.fn((token: string) => push(token)) };
    const logger: any = { error: jest.fn() };
    return { prisma, notifications, logger };
  }
  const aviso = { titulo: 'Novo comunicado', corpo: 'X', data: { type: 'comunicado', id: '1' } };

  it('conta como enviado só push com retorno não nulo e sem erro (FCM desligado devolve null)', async () => {
    const d = deps(4, async (t) => (t === 't0' ? 'id-0' : t === 't1' ? null : t === 't2' ? Promise.reject(new Error('x')) : 'id-3'));
    await expect(avisarMoradoresDoCondominio(d, 1, aviso)).resolves.toBe(2);
  });

  it('exclui o autor da consulta', async () => {
    const d = deps(0, async () => 'ok');
    await avisarMoradoresDoCondominio(d, 1, { ...aviso, excluirUserId: 42 });
    expect(d.prisma.users.findMany.mock.calls[0][0].where.id).toEqual({ not: 42 });
  });

  it('o data do push leva o id_condominio (o app abre no condomínio certo)', async () => {
    const d = deps(1, async () => 'ok');
    await avisarMoradoresDoCondominio(d, 3, aviso);
    expect(d.notifications.sendPushNotification).toHaveBeenCalledWith(
      't0', 'Novo comunicado', 'X', { type: 'comunicado', id: '1', id_condominio: '3' },
    );
  });

  it('sem autor conhecido (porteiro), a consulta não filtra id', async () => {
    const d = deps(0, async () => 'ok');
    await avisarMoradoresDoCondominio(d, 1, { ...aviso, excluirUserId: null });
    expect(d.prisma.users.findMany.mock.calls[0][0].where.id).toBeUndefined();
  });

  it('idsApto: só contas com vínculo nessas unidades (comunicado por bloco ou unidade)', async () => {
    const d = deps(0, async () => 'ok');
    await avisarMoradoresDoCondominio(d, 1, { ...aviso, idsApto: [3, 7] });
    expect(d.prisma.users.findMany.mock.calls[0][0].where.apartamentosUsers).toEqual({
      some: { id_apto: { in: [3, 7] }, apartamento: { id_condominio: 1 } },
    });
  });

  it('idsApto vazio não avisa ninguém (nem consulta)', async () => {
    const d = deps(2, async () => 'ok');
    await avisarMoradoresDoCondominio(d, 1, { ...aviso, idsApto: [] });
    expect(d.prisma.users.findMany).not.toHaveBeenCalled();
    expect(d.notifications.sendPushNotification).not.toHaveBeenCalled();
  });

  it('somenteProprietarios: inquilino e membro (vínculo mais alto) não recebem; sem tipo conta como proprietário', async () => {
    const users = [
      { fcm_token: 'prop', apartamentosUsers: [{ tipo: 'Proprietário' }] },
      { fcm_token: 'inq', apartamentosUsers: [{ tipo: 'inquilino' }] },
      { fcm_token: 'membro', apartamentosUsers: [{ tipo: 'dependente' }] },
      { fcm_token: 'semtipo', apartamentosUsers: [{ tipo: null }] },
      { fcm_token: 'dois', apartamentosUsers: [{ tipo: 'inquilino' }, { tipo: 'proprietario' }] },
    ];
    const prisma: any = { users: { findMany: jest.fn(async () => users) } };
    const notifications: any = { sendPushNotification: jest.fn(async () => 'ok') };
    await avisarMoradoresDoCondominio({ prisma, notifications, logger: { error: jest.fn() } as any }, 1, { ...aviso, somenteProprietarios: true });
    const tokens = notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0]).sort();
    expect(tokens).toEqual(['dois', 'prop', 'semtipo']);
    expect(prisma.users.findMany.mock.calls[0][0].select.apartamentosUsers).toBeDefined();
  });

  it('envia em paralelo com teto de 5 em voo, e uma falha não para as outras', async () => {
    let emVoo = 0;
    let pico = 0;
    const d = deps(23, async (token) => {
      emVoo++;
      pico = Math.max(pico, emVoo);
      await new Promise((r) => setTimeout(r, 5));
      emVoo--;
      if (token === 't3') throw new Error('FCM fora');
      return 'ok';
    });
    await avisarMoradoresDoCondominio(d, 1, aviso);
    expect(d.notifications.sendPushNotification).toHaveBeenCalledTimes(23);
    expect(pico).toBeGreaterThan(1);
    expect(pico).toBeLessThanOrEqual(5);
    expect(d.logger.error).toHaveBeenCalledTimes(1);
  });
});
