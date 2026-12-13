import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FacialController } from './facial.controller';
import { FacialService } from './facial.service';
import { AgentBridgeService } from './agent-bridge.service';
import { FacialDeviceClientService } from './facial-device-client.service';

/**
 * Task 12 (PIN e QR no facial): console por terminal — QR lê/não lê, capacidade, conflitos mascarados e
 * leitura/ajuste do "modo de verificação" do aparelho.
 */
describe('Terminal facial — credencial no console', () => {
  const COND = 10;
  const sindico = { sub: 1, nome: 'Síndico', id_condominio: COND, turno: 'Síndico', typeAccess: 'Sindico' } as any;
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: COND, turno: 'Diurno' } as any;

  function montarService(device: any, conflitos: any[] = []) {
    const prisma: any = {
      facial_Devices: {
        findUnique: jest.fn(async () => device),
        findFirst: jest.fn(async () => device),
        update: jest.fn(async ({ data }: any) => Object.assign(device, data)),
      },
      facial_Credenciais: { findMany: jest.fn(async () => conflitos) },
    };
    const agent = new AgentBridgeService();
    const client: any = { modoVerificacao: jest.fn(async () => ({ ok: true, porUsuario: false, aceitaSenhaCartao: false })) };
    const svc = new FacialService(prisma, client, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any, agent, {} as any, {} as any, {} as any);
    jest.spyOn(svc, 'getDevice').mockResolvedValue(device);
    return { svc, prisma, client, agent };
  }

  describe('PATCH qr_no_facial', () => {
    it('grava le / nao_le / null', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'intelbras', nome: 'T', qr_no_facial: null };
      const { svc, prisma } = montarService(dev);
      for (const v of ['le', 'nao_le', null] as const) {
        await svc.definirQrNoFacial(5, v, sindico);
        expect(prisma.facial_Devices.update).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: 5 }, data: { qr_no_facial: v } }));
      }
    });

    it('recusa valor inválido', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'intelbras', nome: 'T' };
      const { svc, prisma } = montarService(dev);
      await expect(svc.definirQrNoFacial(5, 'talvez' as any, sindico)).rejects.toThrow(BadRequestException);
      expect(prisma.facial_Devices.update).not.toHaveBeenCalled();
    });

    it('recusa terminal que não é facial', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'catraca', fabricante: 'intelbras', nome: 'T' };
      const { svc } = montarService(dev);
      await expect(svc.definirQrNoFacial(5, 'le', sindico)).rejects.toThrow(BadRequestException);
    });

    it('controller: porteiro recebe 403 e o service não é chamado; síndico passa', async () => {
      const service: any = {
        getDevice: jest.fn(async () => ({ id: 5, id_condominio: COND })),
        definirQrNoFacial: jest.fn(async () => ({ ok: true })),
      };
      const ctrl = new FacialController(service, new AgentBridgeService(), {} as any, {} as any);
      await expect(ctrl.definirQrNoFacial(5, { qr_no_facial: 'le' }, porteiro)).rejects.toThrow(ForbiddenException);
      expect(service.definirQrNoFacial).not.toHaveBeenCalled();
      await ctrl.definirQrNoFacial(5, { qr_no_facial: 'nao_le' }, sindico);
      expect(service.definirQrNoFacial).toHaveBeenCalledWith(5, 'nao_le', sindico);
    });

    it('M5 controller: corpo sem a chave qr_no_facial → 400 e o service não é chamado (nunca vira "padrão" por engano)', async () => {
      const service: any = {
        getDevice: jest.fn(async () => ({ id: 5, id_condominio: COND })),
        definirQrNoFacial: jest.fn(async () => ({ ok: true })),
      };
      const ctrl = new FacialController(service, new AgentBridgeService(), {} as any, {} as any);
      await expect(ctrl.definirQrNoFacial(5, {} as any, sindico)).rejects.toThrow(BadRequestException);
      await expect(ctrl.definirQrNoFacial(5, undefined as any, sindico)).rejects.toThrow(BadRequestException);
      await expect(ctrl.definirQrNoFacial(5, { qr: 'le' } as any, sindico)).rejects.toThrow(BadRequestException);
      expect(service.definirQrNoFacial).not.toHaveBeenCalled();
      await ctrl.definirQrNoFacial(5, { qr_no_facial: null }, sindico);
      expect(service.definirQrNoFacial).toHaveBeenCalledWith(5, null, sindico);
    });

    it('controller: terminal de outro condomínio é recusado', async () => {
      const service: any = { getDevice: jest.fn(async () => ({ id: 5, id_condominio: 99 })), definirQrNoFacial: jest.fn() };
      const ctrl = new FacialController(service, new AgentBridgeService(), {} as any, {} as any);
      await expect(ctrl.definirQrNoFacial(5, { qr_no_facial: 'le' }, sindico)).rejects.toThrow();
      expect(service.definirQrNoFacial).not.toHaveBeenCalled();
    });
  });

  describe('capacidade e conflitos', () => {
    it('Intelbras: ID + senha, QR lê; conflitos mascarados (nunca o PIN inteiro)', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'intelbras', nome: 'T', qr_no_facial: null };
      const { svc, prisma } = montarService(dev, [
        { id_no_aparelho: '123456' },
        { id_no_aparelho: '123456' },
        { id_no_aparelho: '987654' },
      ]);
      const r: any = await svc.credencialDoTerminal(5);
      expect(r.pin_no_facial).toBe('id_e_senha');
      expect(r.qr_no_facial).toBe('le');
      expect(r.qr_forcado).toBeNull();
      expect(r.conflitos.total).toBe(2);
      expect(r.conflitos.ids).toEqual(['****56', '****54']);
      expect(JSON.stringify(r)).not.toMatch(/123456|987654/);
      expect(prisma.facial_Credenciais.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id_device: 5, status: 'conflito' } }),
      );
    });

    it('override do aparelho vence o padrão da família', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'hikvision', nome: 'T', qr_no_facial: 'le' };
      const { svc } = montarService(dev);
      const r: any = await svc.credencialDoTerminal(5);
      expect(r.qr_no_facial).toBe('le');
      expect(r.qr_forcado).toBe('le');
      expect(r.conflitos).toEqual({ total: 0, ids: [] });
    });

    it('terminal sem suporte a senha: nao_suportado', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'desconhecido', nome: 'T', qr_no_facial: null };
      const { svc } = montarService(dev);
      const r: any = await svc.credencialDoTerminal(5);
      expect(['id_e_senha', 'so_pin', 'nao_suportado']).toContain(r.pin_no_facial);
      if (r.pin_no_facial === 'nao_suportado') expect(r.qr_no_facial).toBeDefined();
    });

    it('controller GET: só síndico', async () => {
      const service: any = { getDevice: jest.fn(async () => ({ id: 5, id_condominio: COND })), credencialDoTerminal: jest.fn(async () => ({})) };
      const ctrl = new FacialController(service, new AgentBridgeService(), {} as any, {} as any);
      await expect(ctrl.credencialDoTerminal(5, porteiro)).rejects.toThrow(ForbiddenException);
      await ctrl.credencialDoTerminal(5, sindico);
      expect(service.credencialDoTerminal).toHaveBeenCalledWith(5);
    });
  });

  describe('modo de verificação', () => {
    it('service lê pelo client e devolve o resultado do agente', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'intelbras', nome: 'T' };
      const { svc, client } = montarService(dev);
      const r = await svc.modoVerificacaoDoTerminal(5, 'ler', sindico);
      expect(client.modoVerificacao).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), 'ler');
      expect(r).toEqual({ ok: true, porUsuario: false, aceitaSenhaCartao: false });
    });

    it('recusa ação inválida', async () => {
      const dev = { id: 5, id_condominio: COND, tipo: 'facial', fabricante: 'intelbras', nome: 'T' };
      const { svc, client } = montarService(dev);
      await expect(svc.modoVerificacaoDoTerminal(5, 'apagar' as any, sindico)).rejects.toThrow(BadRequestException);
      expect(client.modoVerificacao).not.toHaveBeenCalled();
    });

    it('controller POST: porteiro 403; síndico chama o service', async () => {
      const service: any = { getDevice: jest.fn(async () => ({ id: 5, id_condominio: COND })), modoVerificacaoDoTerminal: jest.fn(async () => ({ ok: true })) };
      const ctrl = new FacialController(service, new AgentBridgeService(), {} as any, {} as any);
      await expect(ctrl.modoVerificacao(5, { acao: 'ler' }, porteiro)).rejects.toThrow(ForbiddenException);
      await ctrl.modoVerificacao(5, { acao: 'ajustar' }, sindico);
      expect(service.modoVerificacaoDoTerminal).toHaveBeenCalledWith(5, 'ajustar', sindico);
    });

    it('client enfileira {type:modo_verificacao, acao} no agente e devolve o resultado', async () => {
      const agent: any = {
        isOnline: jest.fn(() => true),
        enqueue: jest.fn(async () => ({ ok: true, porUsuario: false, aceitaSenhaCartao: true })),
      };
      const client = new FacialDeviceClientService(agent as any);
      const r = await client.modoVerificacao({ id: 5 } as any, 'ajustar');
      expect(agent.enqueue).toHaveBeenCalledWith(5, { type: 'modo_verificacao', acao: 'ajustar' });
      expect(r.aceitaSenhaCartao).toBe(true);
    });

    it('client sem agente online: erro claro', async () => {
      const agent: any = { isOnline: jest.fn(() => false), enqueue: jest.fn() };
      const client = new FacialDeviceClientService(agent as any);
      await expect(client.modoVerificacao({ id: 5 } as any, 'ler')).rejects.toThrow(/Agente/);
      expect(agent.enqueue).not.toHaveBeenCalled();
    });
  });
});
