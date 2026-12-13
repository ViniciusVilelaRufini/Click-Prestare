import { AgentBridgeService } from './agent-bridge.service';
import { FacialService } from './facial.service';

/**
 * C1 (revisão final do PIN/QR no facial): nuvem nova + Agente Local antigo. O agente novo declara
 * `credencial_facial` no poll; a ponte guarda por condomínio o que o último agente declarou. Sem a
 * declaração, o terminal é tratado como "só rosto" — um agente antigo ignoraria a credencial e
 * gravaria o usuário com ID = PIN.
 */
describe('C1 — capacidade credencial_facial do Agente Local', () => {
  describe('ponte', () => {
    it('sem poll nenhum: desconhecido (null); poll com/sem a capacidade: true/false', async () => {
      const bridge = new AgentBridgeService();
      expect(await bridge.agenteFalaCredencial(7)).toBeNull();
      await bridge.marcarCapacidadeCredencial(7, true);
      expect(await bridge.agenteFalaCredencial(7)).toBe(true);
      await bridge.marcarCapacidadeCredencial(7, false);
      expect(await bridge.agenteFalaCredencial(7)).toBe(false);
      expect(await bridge.agenteFalaCredencial(8)).toBeNull();
    });
  });

  describe('poll do condomínio', () => {
    function montarPoll() {
      const { AgentController } = require('./agent.controller');
      const devices = [
        { id: 11, id_condominio: 7, nome: 'Facial', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.11', porta: 80, api_user: 'admin', api_password: 'x', ultima_sincr: new Date() },
      ];
      const service: any = {
        resolveAgente: jest.fn(async () => ({ idCondominio: 7 })),
        getActiveDevices: jest.fn(async () => devices.map((d) => ({ ...d }))),
        syncAllForCondominio: jest.fn(async () => undefined),
      };
      const bridge = new AgentBridgeService();
      const descoberta: any = { consumirPedido: jest.fn(async () => false) };
      const ctrl = new AgentController(service, bridge, {} as any, descoberta);
      return { ctrl, bridge };
    }

    it('agente antigo (sem credencial_facial) fica marcado como sem a capacidade', async () => {
      const { ctrl, bridge } = montarPoll();
      await ctrl.condoPoll('tok', 'guarita,rotacao_token');
      expect(await bridge.agenteFalaCredencial(7)).toBe(false);
    });

    it('agente novo (com credencial_facial) fica marcado com a capacidade', async () => {
      const { ctrl, bridge } = montarPoll();
      await ctrl.condoPoll('tok', 'guarita,rotacao_token,credencial_facial');
      expect(await bridge.agenteFalaCredencial(7)).toBe(true);
    });
  });

  describe('console do terminal', () => {
    async function montar(declara: boolean | null) {
      const device = { id: 5, id_condominio: 10, tipo: 'facial', fabricante: 'intelbras', nome: 'T', qr_no_facial: null };
      const prisma: any = {
        facial_Devices: { findUnique: jest.fn(async () => device), findFirst: jest.fn(async () => device) },
        facial_Credenciais: { findMany: jest.fn(async () => []) },
      };
      const agent = new AgentBridgeService();
      if (declara !== null) await agent.marcarCapacidadeCredencial(10, declara);
      const svc = new FacialService(prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any, agent, {} as any, {} as any, {} as any);
      jest.spyOn(svc, 'getDevice').mockResolvedValue(device as any);
      return svc;
    }

    it('agente sem a capacidade: aviso "Atualize o Agente Local para usar PIN/QR no facial"', async () => {
      const r: any = await (await montar(false)).credencialDoTerminal(5);
      expect(r.aviso_agente).toBe('Atualize o Agente Local para usar PIN/QR no facial');
      expect(r.agente_credencial).toBe(false);
    });

    it('agente com a capacidade: sem aviso', async () => {
      const r: any = await (await montar(true)).credencialDoTerminal(5);
      expect(r.aviso_agente).toBeNull();
      expect(r.agente_credencial).toBe(true);
    });
  });
});
