import { ConflitoIdNoAparelhoError, FacialDeviceClientService, FacialDeviceConfig } from './facial-device-client.service';

describe('FacialDeviceClientService — credencial (PIN/cartão) no comando do agente', () => {
  const dev = (fabricante: string): FacialDeviceConfig => ({
    id: 7, ip: '192.168.1.50', porta: 80, api_user: 'admin', api_password: 'x', fabricante,
  });
  const agente = (online = true) => ({
    isOnline: () => online,
    enqueue: jest.fn(async (..._a: any[]) => ({ ok: true, faceId: '123456' })),
  });
  const credencial = { senha: '123456', cartao: '987654321012', modo: 'id_e_senha' as const };

  it('enroll enfileira credencial intacta e sem fotoBase64', async () => {
    const a = agente();
    await new FacialDeviceClientService(a as any).enrollPerson(dev('intelbras'), {
      externalId: '123456', nome: 'X', credencial,
    });
    const cmd = a.enqueue.mock.calls[0][1];
    expect(cmd.type).toBe('enroll');
    expect(cmd.credencial).toEqual(credencial);
    expect(cmd.fotoBase64).toBeUndefined();
  });

  it('enroll com foto e credencial leva os dois', async () => {
    const a = agente();
    await new FacialDeviceClientService(a as any).enrollPerson(dev('intelbras'), {
      externalId: '123456', nome: 'X', fotoBase64: 'AAA', credencial: { senha: '123456', modo: 'so_pin' },
    });
    const cmd = a.enqueue.mock.calls[0][1];
    expect(cmd.fotoBase64).toBe('AAA');
    expect(cmd.credencial).toEqual({ senha: '123456', modo: 'so_pin' });
  });

  it('enroll sem foto e sem credencial continua recusado', async () => {
    const a = agente();
    await expect(
      new FacialDeviceClientService(a as any).enrollPerson(dev('intelbras'), { externalId: '1', nome: 'X' }),
    ).rejects.toThrow(/foto/i);
    expect(a.enqueue).not.toHaveBeenCalled();
  });

  it('update leva a credencial', async () => {
    const a = agente();
    await new FacialDeviceClientService(a as any).updatePerson(dev('intelbras'), '123456', { nome: 'X', credencial });
    expect(a.enqueue.mock.calls[0][1].credencial).toEqual(credencial);
  });

  it('sem agente, só credencial (sem foto) falha com mensagem clara e não chama o aparelho', async () => {
    const a = agente(false);
    const client = new FacialDeviceClientService(a as any);
    const send = jest.spyOn(client as any, 'send');
    await expect(
      client.enrollPerson(dev('intelbras'), { externalId: '1', nome: 'X', credencial }),
    ).rejects.toThrow(/Agente Local/);
    expect(send).not.toHaveBeenCalled();
  });

  it('sem agente, update só com credencial (sem foto) também falha antes de falar com o aparelho', async () => {
    const a = agente(false);
    const client = new FacialDeviceClientService(a as any);
    const send = jest.spyOn(client as any, 'send');
    const http = jest.spyOn(client as any, 'http');
    await expect(
      client.updatePerson(dev('intelbras'), '123456', { externalId: '123456', nome: 'X', credencial }),
    ).rejects.toThrow(/Agente Local/);
    expect(send).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it('sem agente, foto + credencial também falha: o HTTP direto nunca grava o PIN como ID', async () => {
    const a = agente(false);
    const client = new FacialDeviceClientService(a as any);
    const send = jest.spyOn(client as any, 'send');
    const http = jest.spyOn(client as any, 'http');
    await expect(
      client.enrollPerson(dev('intelbras'), { externalId: '123456', nome: 'X', fotoBase64: 'AAA', credencial }),
    ).rejects.toThrow(/Agente Local/);
    await expect(
      client.updatePerson(dev('intelbras'), '123456', { nome: 'X', fotoBase64: 'AAA', credencial }),
    ).rejects.toThrow(/Agente Local/);
    expect(send).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });

  it('erro nunca contém a senha nem o cartão', async () => {
    const a = agente(false);
    const err = await new FacialDeviceClientService(a as any)
      .enrollPerson(dev('control_id'), { externalId: '1', nome: 'X', credencial })
      .catch((e) => String(e.message));
    expect(err).not.toContain('123456');
    expect(err).not.toContain('987654321012');
  });

  describe('Task 9: nova, cartoesAntigos, conflito e cartão', () => {
    it('nova e cartoesAntigos vão intactos ao agente (enroll e update)', async () => {
      const a = agente();
      const c = { ...credencial, nova: true, cartoesAntigos: ['111111111111'] };
      const client = new FacialDeviceClientService(a as any);
      await client.enrollPerson(dev('intelbras'), { externalId: '123456', nome: 'X', credencial: c });
      await client.updatePerson(dev('intelbras'), '123456', { nome: 'X', credencial: { ...c, nova: false } });
      expect(a.enqueue.mock.calls[0][1].credencial).toEqual(c);
      expect(a.enqueue.mock.calls[1][1].credencial).toEqual({ ...c, nova: false });
    });

    it('{ok:false, conflito:true} vira ConflitoIdNoAparelhoError (sem o PIN na mensagem)', async () => {
      const a = agente();
      a.enqueue.mockResolvedValue({ ok: false, conflito: true, error: 'id ja existe no aparelho' } as any);
      const client = new FacialDeviceClientService(a as any);
      const e1 = await client.enrollPerson(dev('hikvision'), { externalId: '123456', nome: 'X', credencial }).catch((e) => e);
      expect(e1).toBeInstanceOf(ConflitoIdNoAparelhoError);
      expect(String(e1.message)).not.toContain('123456');
      const e2 = await client.updatePerson(dev('hikvision'), '123456', { nome: 'X', credencial }).catch((e) => e);
      expect(e2).toBeInstanceOf(ConflitoIdNoAparelhoError);
    });

    it('falha comum continua Error comum (não conflito)', async () => {
      const a = agente();
      a.enqueue.mockResolvedValue({ ok: false, error: 'timeout' } as any);
      const e = await new FacialDeviceClientService(a as any)
        .enrollPerson(dev('hikvision'), { externalId: '123456', nome: 'X', credencial })
        .catch((x) => x);
      expect(e).not.toBeInstanceOf(ConflitoIdNoAparelhoError);
    });

    it('cartao gravado/nao_gravado do agente volta no resultado do enroll e do update', async () => {
      const a = agente();
      a.enqueue.mockResolvedValueOnce({ ok: true, faceId: '123456', cartao: 'nao_gravado' } as any);
      a.enqueue.mockResolvedValueOnce({ ok: true, cartao: 'gravado' } as any);
      const client = new FacialDeviceClientService(a as any);
      const r1 = await client.enrollPerson(dev('intelbras'), { externalId: '123456', nome: 'X', credencial });
      expect(r1).toEqual({ faceId: '123456', cartao: 'nao_gravado' });
      const r2 = await client.updatePerson(dev('intelbras'), '123456', { nome: 'X', credencial });
      expect(r2).toEqual({ cartao: 'gravado' });
    });

    it('cartao com valor desconhecido é ignorado', async () => {
      const a = agente();
      a.enqueue.mockResolvedValueOnce({ ok: true, faceId: '123456', cartao: 'talvez' } as any);
      const r = await new FacialDeviceClientService(a as any).enrollPerson(dev('intelbras'), { externalId: '123456', nome: 'X', credencial });
      expect(r).toEqual({ faceId: '123456' });
    });
  });
});
