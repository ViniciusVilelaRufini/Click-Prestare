import { FacialDeviceClientService, FacialDeviceConfig, RemocaoParcialError, soIdsDaPrestare } from './facial-device-client.service';

/**
 * Listagem que alimenta a varredura de fantasmas (o único ponto que APAGA biometria sozinho) e a
 * contagem da remoção em lote. Desde que o agente lista a Dahua/Intelbras de verdade (recordFinder
 * AccessUserInfo), TODO UserID do aparelho chega aqui — inclusive os que o instalador criou ("1",
 * "admin", "zelador"). Só os nossos podem virar candidatos a fantasma.
 */
describe('FacialDeviceClientService — listagem só com ids da Prestare', () => {
  const dev = (fabricante: string): FacialDeviceConfig => ({
    id: 7, ip: '192.168.1.50', porta: 80, api_user: 'admin', api_password: 'x', fabricante,
  });
  const agente = (resposta: any, online = true) => ({
    isOnline: () => online,
    enqueue: jest.fn(async (..._a: any[]) => resposta),
  });
  const NO_APARELHO = [
    '1', 'admin', 'zelador', 'FFFFFF', '12345', '0123456', 'morador_', 'morador_abc',
    'morador_772', 'pessoa_2000018', 'visitante_9', 'prestador_servico_3', '123456',
  ];
  const NOSSOS = ['morador_772', 'pessoa_2000018', 'visitante_9', 'prestador_servico_3', '123456'];

  it.each(['intelbras', 'dahua', 'hikvision'])('%s via agente: usuário do instalador nunca é listado', async (fab) => {
    const a = agente({ ok: true, userIds: NO_APARELHO });
    const ids = await new FacialDeviceClientService(a as any).listUserIds(dev(fab));
    expect(ids).toEqual(NOSSOS);
    for (const alheio of ['1', 'admin', 'zelador']) expect(ids).not.toContain(alheio);
  });

  it('Control iD via agente: ids internos passam (o filtro lá é o registration, no driver)', async () => {
    const a = agente({ ok: true, userIds: ['100', '101'] });
    expect(await new FacialDeviceClientService(a as any).listUserIds(dev('control_id'))).toEqual(['100', '101']);
  });

  it('Dahua direto (RPC2): mesmo filtro', async () => {
    const client = new FacialDeviceClientService(agente(null, false) as any);
    jest.spyOn(client as any, 'send').mockImplementation(async (...args: any[]) => {
      const body = args[3];
      if (body.method === 'UserInfo.getCount') return { status: 200, data: { params: { Count: NO_APARELHO.length } } };
      return { status: 200, data: { params: { UserList: NO_APARELHO.map((UserID) => ({ UserID })) } } };
    });
    expect(await client.listUserIds(dev('intelbras'))).toEqual(NOSSOS);
  });

  it('soIdsDaPrestare: formato nosso ou credencial de 6 dígitos (sem zero à esquerda)', () => {
    expect(soIdsDaPrestare([' morador_1 ', 42, '999999', '100000', '099999', null, 'pessoa_2'])).toEqual([
      'morador_1', '999999', '100000', 'pessoa_2',
    ]);
  });

  describe('removeUsers devolve quantos saíram', () => {
    it('agente ok com removidos', async () => {
      const a = agente({ ok: true, removidos: 2 });
      await expect(new FacialDeviceClientService(a as any).removeUsers(dev('intelbras'), ['morador_1', 'morador_2', 'morador_3']))
        .resolves.toEqual({ removidos: 2 });
    });

    it('agente ok sem contagem (agente antigo) → todos', async () => {
      const a = agente({ ok: true });
      await expect(new FacialDeviceClientService(a as any).removeUsers(dev('intelbras'), ['morador_1', 'morador_2']))
        .resolves.toEqual({ removidos: 2 });
    });

    it('agente ok:false com removidos → RemocaoParcialError com a contagem', async () => {
      const a = agente({ ok: false, removidos: 4, error: 'prazo; o restante fica para a próxima rodada' });
      const err = await new FacialDeviceClientService(a as any)
        .removeUsers(dev('intelbras'), ['morador_1', 'morador_2', 'morador_3', 'morador_4', 'morador_5'])
        .catch((e) => e);
      expect(err).toBeInstanceOf(RemocaoParcialError);
      expect(err.removidos).toBe(4);
      expect(err.message).toContain('prazo');
    });

    it('agente ok:false sem contagem → removidos 0', async () => {
      const a = agente({ ok: false, error: 'aparelho recusou' });
      const err = await new FacialDeviceClientService(a as any).removeUsers(dev('intelbras'), ['morador_1']).catch((e) => e);
      expect(err.removidos).toBe(0);
    });

    it('contagem maior que o pedido é limitada ao pedido', async () => {
      const a = agente({ ok: true, removidos: 50 });
      await expect(new FacialDeviceClientService(a as any).removeUsers(dev('intelbras'), ['morador_1'])).resolves.toEqual({ removidos: 1 });
    });

    it('lista vazia não chama o agente', async () => {
      const a = agente({ ok: true });
      await expect(new FacialDeviceClientService(a as any).removeUsers(dev('intelbras'), [])).resolves.toEqual({ removidos: 0 });
      expect(a.enqueue).not.toHaveBeenCalled();
    });
  });
});
