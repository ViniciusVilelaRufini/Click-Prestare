
/**
 * F1 (11/12) — ponta a ponta: o CRM desativa o condomínio → uma remoção é pedida → o agente
 * (com o mesmo agent_token) faz o poll e recebe SÓ a remoção, inclusive para os dispositivos
 * que o CRM marcou `ativo = 0`. Antes o CRM zerava o agent_token e o poll dava 401.
 */
describe('F1 — condomínio desativado pelo CRM: agente recebe as remoções', () => {
  let FacialService: any;
  let AgentController: any;
  let AgentBridgeService: any;
  let CrmCondominiosService: any;
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
      AgentController = require('./agent.controller').AgentController;
      AgentBridgeService = require('./agent-bridge.service').AgentBridgeService;
      CrmCondominiosService = require('../crm/crm-condominios.service').CrmCondominiosService;
    });
  });
  afterAll(() => jest.useRealTimers());

  function casa(row: any, where: any, conds: any[]): boolean {
    if (!where) return true;
    for (const [k, v] of Object.entries<any>(where)) {
      if (k === 'OR') {
        if (!v.some((w: any) => casa(row, w, conds))) return false;
      } else if (k === 'condominio') {
        const c = conds.find((x) => x.id === row.id_condominio);
        if (!c || !casa(c, v, conds)) return false;
      } else if (v && typeof v === 'object' && 'in' in v) {
        if (!v.in.includes(row[k])) return false;
      } else if (row[k] !== v) return false;
    }
    return true;
  }

  function montar() {
    const condominios = [{ id: 7, nome: 'Cond', agent_token: 'tok-7', ativo: 1, aprovado_em: new Date('2026-01-01') }];
    const devices = [
      { id: 5, id_condominio: 7, nome: 'T5', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.5', porta: 80, api_user: 'a', api_password: 's', ativo: 1 },
    ];
    const prisma: any = {
      isConnected: true,
      condominios: {
        findUnique: jest.fn(async ({ where }: any) => condominios.find((c) => c.id === where.id) ?? null),
        findFirst: jest.fn(async ({ where }: any) => condominios.find((c) => casa(c, where, condominios)) ?? null),
        update: jest.fn(async ({ where, data }: any) => Object.assign(condominios.find((c) => c.id === where.id)!, data)),
      },
      facial_Devices: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async ({ where }: any) => devices.filter((d) => casa(d, where, condominios))),
        updateMany: jest.fn(async ({ where, data }: any) => {
          devices.filter((d) => d.id_condominio === where.id_condominio).forEach((d) => Object.assign(d, data));
          return { count: 1 };
        }),
        count: jest.fn(async () => devices.length),
      },
      moradores: { count: jest.fn(async () => 1) },
      funcionarios: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 1) },
      $transaction: jest.fn(async (arg: any) => Promise.all(arg)),
    };
    const bridge = new AgentBridgeService();
    // Cliente do aparelho: a remoção vira comando na fila do agente (modo agente).
    const client: any = {
      removePerson: jest.fn(async (cfg: any, alvo: string) => {
        void bridge.enqueue(cfg.id, { type: 'remove', person_id: alvo } as any);
      }),
    };
    const facial = new FacialService(prisma, client, {} as any, {} as any, {} as any, {} as any, bridge, {} as any, {} as any, {} as any);
    const crm = new CrmCondominiosService(prisma, { registrar: jest.fn(async () => undefined) } as any, {} as any);
    const ctrl = new AgentController(facial, bridge, {} as any, { consumirPedido: jest.fn(), receber: jest.fn() } as any);
    return { condominios, devices, facial, crm, ctrl, bridge, client };
  }

  it('desativar mantém o agent_token, e o poll do agente entrega a remoção', async () => {
    const { condominios, devices, facial, crm, ctrl, client, bridge } = montar();
    await crm.desativar(7, 'inadimplência', 'op');
    expect(condominios[0]).toMatchObject({ ativo: 0, agent_token: 'tok-7' });
    expect(devices[0].ativo).toBe(0);

    // O agente em campo já vinha fazendo poll (bridge o considera online).
    await bridge.poll(5);
    // A remoção alcança o dispositivo que o CRM desligou.
    await facial.unsyncMorador(12, 'morador_12', 7, { aposExclusao: true });
    expect(client.removePerson).toHaveBeenCalledTimes(1);

    const res: any = await ctrl.condoPoll('tok-7');
    expect(res.devices.map((d: any) => d.device.id)).toEqual([5]);
    expect(res.devices[0].commands.map((c: any) => c.type)).toEqual(['remove']);
  });

  it('dispositivo desligado em condomínio ATIVO segue fora da remoção', async () => {
    const { devices, facial, client } = montar();
    devices[0].ativo = 0;
    await facial.unsyncMorador(12, 'morador_12', 7, { aposExclusao: true });
    expect(client.removePerson).not.toHaveBeenCalled();
  });

  it('condomínio desativado: o token não vale para eventos (só remoção)', async () => {
    const { crm, ctrl } = montar();
    await crm.desativar(7, 'fim de contrato', 'op');
    await expect(ctrl.condoEvent('tok-7', { deviceId: 5 } as any)).rejects.toThrow(/inválido/);
  });
});
