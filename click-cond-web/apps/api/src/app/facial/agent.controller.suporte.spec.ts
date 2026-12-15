import { NotFoundException } from '@nestjs/common';
import { AgentBridgeService } from './agent-bridge.service';
import { AgentController } from './agent.controller';

/**
 * Suporte remoto (fase 1a): canal de nível de agente. O poll do condomínio ganha `suporte`
 * (pedidos pendentes) só para o agente que declara `suporte` e usa o token do condomínio;
 * o resultado volta por rota própria, sempre amarrado ao condomínio do token.
 */
describe('AgentController — canal de suporte remoto', () => {
  const pedidosDevolvidos = [{ id: 'a'.repeat(32), acao: 'ping', args: null, ttl_ms: 30000 }];

  function montar(escopo: any = {}, registrar = true) {
    const service: any = {
      resolveAgente: jest.fn(async () => ({ idCondominio: 7, ...escopo.agente })),
      resolveAgenteInativo: jest.fn(async () => ({ idCondominio: 7, condominioInativo: true })),
      getActiveDevices: jest.fn(async () => []),
      getDevicesCondominioInativo: jest.fn(async () => []),
      syncAllForCondominio: jest.fn(async () => undefined),
    };
    const bridge = new AgentBridgeService();
    const descoberta: any = { consumirPedido: jest.fn(async () => false) };
    const pedidos: any = {
      pegarParaAgente: jest.fn(async () => pedidosDevolvidos),
      registrarResultado: jest.fn(async () => registrar),
    };
    const ctrl = new AgentController(service, bridge, {} as any, descoberta, pedidos);
    return { ctrl, bridge, pedidos, service };
  }

  it('declara suporte + token do condomínio: o poll leva os pedidos', async () => {
    const { ctrl, pedidos, bridge } = montar();
    const r: any = await ctrl.condoPoll('tok', 'credencial_facial,suporte');
    expect(r.suporte).toEqual(pedidosDevolvidos);
    expect(pedidos.pegarParaAgente).toHaveBeenCalledWith(7);
    expect(await bridge.agenteFalaSuporte(7)).toBe(true);
  });

  it('sem declarar suporte: sem o campo e sem consultar os pedidos', async () => {
    const { ctrl, pedidos, bridge } = montar();
    const r: any = await ctrl.condoPoll('tok', 'credencial_facial');
    expect('suporte' in r).toBe(false);
    expect(pedidos.pegarParaAgente).not.toHaveBeenCalled();
    expect(await bridge.agenteFalaSuporte(7)).toBe(false);
  });

  it('token de dispositivo: sem o campo, mesmo declarando', async () => {
    const { ctrl, pedidos } = montar({ agente: { viaTokenDispositivo: true, idDispositivo: 3 } });
    const r: any = await ctrl.condoPoll('tok', 'suporte');
    expect('suporte' in r).toBe(false);
    expect(pedidos.pegarParaAgente).not.toHaveBeenCalled();
  });

  it('falha ao buscar pedidos não derruba o poll', async () => {
    const { ctrl, pedidos } = montar();
    pedidos.pegarParaAgente.mockRejectedValue(new Error('banco fora'));
    const r: any = await ctrl.condoPoll('tok', 'suporte');
    expect(r.suporte).toEqual([]);
    expect(r.devices).toEqual([]);
  });

  it('condomínio inativo: caminho inalterado, sem suporte', async () => {
    const { ctrl, pedidos, service } = montar({ agente: { condominioInativo: true } });
    const r: any = await ctrl.condoPoll('tok', 'suporte');
    expect('suporte' in r).toBe(false);
    expect(pedidos.pegarParaAgente).not.toHaveBeenCalled();
    expect(service.getActiveDevices).not.toHaveBeenCalled();
  });

  describe('POST condo/:token/suporte/:id/resultado', () => {
    it('registra com o condomínio do token (nunca do corpo) e devolve ok', async () => {
      const { ctrl, pedidos } = montar();
      const body: any = { ok: true, dados: { x: 1 }, idCondominio: 999, id_condominio: 999 };
      await expect(ctrl.condoSuporteResultado('tok', 'b'.repeat(32), body)).resolves.toEqual({ ok: true });
      expect(pedidos.registrarResultado).toHaveBeenCalledWith(7, 'b'.repeat(32), { ok: true, erro: undefined, dados: { x: 1 } });
    });

    it('pedido desconhecido/de outro condomínio/já resolvido: 404', async () => {
      const { ctrl } = montar({}, false);
      await expect(ctrl.condoSuporteResultado('tok', 'b'.repeat(32), { ok: false, erro: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('token de dispositivo: 404 e nada é registrado', async () => {
      const { ctrl, pedidos } = montar({ agente: { viaTokenDispositivo: true, idDispositivo: 3 } });
      await expect(ctrl.condoSuporteResultado('tok', 'b'.repeat(32), { ok: true })).rejects.toBeInstanceOf(NotFoundException);
      expect(pedidos.registrarResultado).not.toHaveBeenCalled();
    });

    it('condomínio inativo: 404', async () => {
      const { ctrl, pedidos } = montar({ agente: { condominioInativo: true } });
      await expect(ctrl.condoSuporteResultado('tok', 'b'.repeat(32), { ok: true })).rejects.toBeInstanceOf(NotFoundException);
      expect(pedidos.registrarResultado).not.toHaveBeenCalled();
    });
  });
});
