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

  it('token de dispositivo não marca a capacidade de suporte do condomínio', async () => {
    const { ctrl, bridge } = montar({ agente: { viaTokenDispositivo: true, idDispositivo: 3 } });
    const marcar = jest.spyOn(bridge, 'marcarCapacidadeSuporte');
    await ctrl.condoPoll('tok', 'suporte');
    await ctrl.condoPoll('tok', '');
    expect(marcar).not.toHaveBeenCalled();
    expect(await bridge.agenteFalaSuporte(7)).not.toBe(true);
  });

  it('token do condomínio: grava true ao declarar e false ao deixar de declarar (fire-and-forget)', async () => {
    const { ctrl, bridge } = montar();
    const marcar = jest.spyOn(bridge, 'marcarCapacidadeSuporte');
    await ctrl.condoPoll('tok', 'suporte');
    await ctrl.condoPoll('tok', 'credencial_facial');
    expect(marcar).toHaveBeenNthCalledWith(1, 7, true);
    expect(marcar).toHaveBeenNthCalledWith(2, 7, false);
  });

  it('falha ao buscar pedidos não derruba o poll', async () => {
    const { ctrl, pedidos } = montar();
    pedidos.pegarParaAgente.mockRejectedValue(new Error('banco fora'));
    const r: any = await ctrl.condoPoll('tok', 'suporte');
    expect(r.suporte).toEqual([]);
    expect(r.devices).toEqual([]);
  });

  it('pegarParaAgente que nunca responde: o poll devolve dispositivos e comandos em até o teto, suporte vazio', async () => {
    jest.useFakeTimers();
    try {
      const { ctrl, pedidos, service } = montar();
      service.getActiveDevices.mockResolvedValue([
        { id: 11, id_condominio: 7, nome: 'F', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.1', porta: 80, api_user: 'a', api_password: 'b', ultima_sincr: new Date() },
      ]);
      pedidos.pegarParaAgente.mockReturnValue(new Promise(() => undefined));
      const promessa = ctrl.condoPoll('tok', 'suporte');
      await jest.advanceTimersByTimeAsync(800);
      const r: any = await promessa;
      expect(r.devices).toHaveLength(1);
      expect(r.suporte).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('os comandos dos dispositivos são lidos ANTES dos pedidos de suporte', async () => {
    const { ctrl, pedidos, bridge, service } = montar();
    service.getActiveDevices.mockResolvedValue([
      { id: 11, id_condominio: 7, nome: 'F', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.1', porta: 80, api_user: 'a', api_password: 'b', ultima_sincr: new Date() },
    ]);
    const ordem: string[] = [];
    const orig = bridge.pollVarios.bind(bridge);
    jest.spyOn(bridge, 'pollVarios').mockImplementation(async (ids: number[]) => {
      ordem.push('pollVarios');
      return orig(ids);
    });
    pedidos.pegarParaAgente.mockImplementation(async () => {
      ordem.push('pegarParaAgente');
      return pedidosDevolvidos;
    });
    await ctrl.condoPoll('tok', 'suporte');
    expect(ordem).toEqual(['pollVarios', 'pegarParaAgente']);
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
