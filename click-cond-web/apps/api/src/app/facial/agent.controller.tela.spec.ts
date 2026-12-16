import { AgentBridgeService } from './agent-bridge.service';
import { AgentController } from './agent.controller';

/**
 * Tela inteira do computador (forma B): o poll do condomínio ganha `tela` só para o agente que declara a
 * capacidade `tela` e usa o token do condomínio. Vai depois dos comandos dos aparelhos, com teto de 800 ms;
 * sem resposta a tempo, a chave `tela` não vai (o agente não pode tomar a falta como "desligado").
 */
describe('AgentController — tela inteira do computador no poll', () => {
  const inicio = { sid: 12, sessao: 2, operadora: 'Ana', controle: false, token: 't'.repeat(43) };

  function montar(opcoes: { agente?: any; liberada?: boolean | null } = {}) {
    const service: any = {
      resolveAgente: jest.fn(async () => ({ idCondominio: 7, ...opcoes.agente })),
      resolveAgenteInativo: jest.fn(async () => ({ idCondominio: 7, condominioInativo: true })),
      getActiveDevices: jest.fn(async () => [
        { id: 11, id_condominio: 7, nome: 'F', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.1', porta: 80, api_user: 'a', api_password: 'b', ultima_sincr: new Date() },
      ]),
      getDevicesCondominioInativo: jest.fn(async () => []),
      syncAllForCondominio: jest.fn(async () => undefined),
    };
    const bridge = new AgentBridgeService();
    const descoberta: any = { consumirPedido: jest.fn(async () => false) };
    const pedidos: any = { pegarParaAgente: jest.fn(async () => []), registrarResultado: jest.fn(async () => true) };
    const tela: any = {
      pcLiberada: jest.fn(async () => (opcoes.liberada === undefined ? true : opcoes.liberada)),
      pegarIniciosPc: jest.fn(async () => [inicio]),
      reenfileirarInicioPc: jest.fn(async () => undefined),
    };
    const moduleRef: any = { get: jest.fn(() => tela) };
    const ctrl = new AgentController(service, bridge, {} as any, descoberta, pedidos, moduleRef);
    return { ctrl, bridge, tela, service, moduleRef };
  }

  it('sem a capacidade tela: sem a chave e sem consultar nada', async () => {
    const { ctrl, tela, bridge } = montar();
    const r: any = await ctrl.condoPoll('tok', 'suporte');
    expect('tela' in r).toBe(false);
    expect(tela.pcLiberada).not.toHaveBeenCalled();
    expect(tela.pegarIniciosPc).not.toHaveBeenCalled();
    await new Promise((r2) => setImmediate(r2));
    expect(await bridge.agenteFalaTela(7)).toBe(false);
  });

  it('com a capacidade e liberado: habilitada e os inícios; grava a capacidade', async () => {
    const { ctrl, tela, bridge } = montar();
    const r: any = await ctrl.condoPoll('tok', 'suporte,tela');
    expect(r.tela).toEqual({ habilitada: true, iniciar: [inicio] });
    expect(tela.pegarIniciosPc).toHaveBeenCalledWith(7);
    await new Promise((r2) => setImmediate(r2));
    expect(await bridge.agenteFalaTela(7)).toBe(true);
  });

  it('com a capacidade e tela_pc_liberada=0: {habilitada:false, iniciar:[]} sem consumir inícios', async () => {
    const { ctrl, tela } = montar({ liberada: false });
    const r: any = await ctrl.condoPoll('tok', 'tela');
    expect(r.tela).toEqual({ habilitada: false, iniciar: [] });
    expect(tela.pegarIniciosPc).not.toHaveBeenCalled();
  });

  it('condomínio sumiu (null) conta como desligado', async () => {
    const { ctrl } = montar({ liberada: null });
    const r: any = await ctrl.condoPoll('tok', 'tela');
    expect(r.tela).toEqual({ habilitada: false, iniciar: [] });
  });

  it('token de dispositivo: sem a chave e sem gravar a capacidade', async () => {
    const { ctrl, tela, bridge } = montar({ agente: { viaTokenDispositivo: true, idDispositivo: 11 } });
    const marcar = jest.spyOn(bridge, 'marcarCapacidadeTela');
    const r: any = await ctrl.condoPoll('tok', 'tela');
    expect('tela' in r).toBe(false);
    expect(tela.pcLiberada).not.toHaveBeenCalled();
    expect(marcar).not.toHaveBeenCalled();
  });

  it('leitura da liberação estourando o teto: a resposta sai sem a chave tela, com os aparelhos', async () => {
    jest.useFakeTimers();
    try {
      const { ctrl, tela } = montar();
      tela.pcLiberada.mockReturnValue(new Promise(() => undefined));
      const p = ctrl.condoPoll('tok', 'tela');
      await jest.advanceTimersByTimeAsync(800);
      const r: any = await p;
      expect('tela' in r).toBe(false);
      expect(r.devices).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('liberação com erro: sem a chave tela', async () => {
    const { ctrl, tela } = montar();
    tela.pcLiberada.mockRejectedValue(new Error('banco fora'));
    const r: any = await ctrl.condoPoll('tok', 'tela');
    expect('tela' in r).toBe(false);
  });

  it('inícios estourando o teto: habilitada vai com iniciar vazio; o que chegar atrasado volta para a fila', async () => {
    jest.useFakeTimers();
    try {
      const { ctrl, tela } = montar();
      let soltar!: (v: any) => void;
      tela.pegarIniciosPc.mockReturnValue(new Promise((r) => (soltar = r)));
      const p = ctrl.condoPoll('tok', 'tela');
      await jest.advanceTimersByTimeAsync(800);
      const r: any = await p;
      expect(r.tela).toEqual({ habilitada: true, iniciar: [] });
      soltar([inicio]);
      await jest.advanceTimersByTimeAsync(0);
      expect(tela.reenfileirarInicioPc).toHaveBeenCalledWith(7, 12);
    } finally {
      jest.useRealTimers();
    }
  });

  it('os inícios saem DEPOIS dos comandos dos aparelhos', async () => {
    const { ctrl, tela, bridge } = montar();
    const ordem: string[] = [];
    const orig = bridge.pollVarios.bind(bridge);
    jest.spyOn(bridge, 'pollVarios').mockImplementation(async (ids: number[]) => {
      ordem.push('pollVarios');
      return orig(ids);
    });
    tela.pcLiberada.mockImplementation(async () => {
      ordem.push('pcLiberada');
      return true;
    });
    tela.pegarIniciosPc.mockImplementation(async () => {
      ordem.push('pegarIniciosPc');
      return [];
    });
    await ctrl.condoPoll('tok', 'tela');
    expect(ordem).toEqual(['pollVarios', 'pcLiberada', 'pegarIniciosPc']);
  });

  it('sem o serviço de tela (módulo ausente): sem a chave, o poll segue', async () => {
    const { ctrl, moduleRef } = montar();
    moduleRef.get.mockImplementation(() => {
      throw new Error('não registrado');
    });
    const r: any = await ctrl.condoPoll('tok', 'tela');
    expect('tela' in r).toBe(false);
    expect(r.devices).toHaveLength(1);
  });

  it('condomínio inativo: caminho inalterado, sem tela', async () => {
    const { ctrl, tela } = montar({ agente: { condominioInativo: true } });
    const r: any = await ctrl.condoPoll('tok', 'tela');
    expect('tela' in r).toBe(false);
    expect(tela.pcLiberada).not.toHaveBeenCalled();
  });

  it('suporte e tela são lidos em paralelo: os dois tetos de 800 ms não se somam', async () => {
    jest.useFakeTimers();
    try {
      const { ctrl, tela } = montar();
      const pedidos: any = (ctrl as any).pedidos;
      pedidos.pegarParaAgente.mockReturnValue(new Promise(() => undefined));
      tela.pcLiberada.mockReturnValue(new Promise(() => undefined));
      let pronto = false;
      const p = ctrl.condoPoll('tok', 'suporte,tela').then((r: any) => {
        pronto = true;
        return r;
      });
      await jest.advanceTimersByTimeAsync(850);
      expect(tela.pcLiberada).toHaveBeenCalled();
      expect(pronto).toBe(true);
      await p;
    } finally {
      jest.useRealTimers();
    }
  });
});
