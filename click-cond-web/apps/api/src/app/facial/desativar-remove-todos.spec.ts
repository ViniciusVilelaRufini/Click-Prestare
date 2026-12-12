/**
 * Decisão do dono (11/12): desativar o condomínio pelo CRM tira TODOS os rostos dos aparelhos
 * (contrato encerrado; LGPD), sem apagar nada do banco. Ponta a ponta: `desativar` → o agente
 * do condomínio inativo faz o poll e recebe a remoção de cada pessoa (morador, funcionário,
 * visitante, prestador e pessoa), inclusive nos aparelhos que o CRM acabou de marcar `ativo = 0`.
 */
describe('Desativar pelo CRM: remove todos os rostos dos aparelhos', () => {
  let FacialService: any;
  let AgentController: any;
  let AgentBridgeService: any;
  let CrmCondominiosService: any;
  const envAntes = process.env.PESSOAS_MIGRATION_ENABLED;
  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    process.env.PESSOAS_MIGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
      AgentController = require('./agent.controller').AgentController;
      AgentBridgeService = require('./agent-bridge.service').AgentBridgeService;
      CrmCondominiosService = require('../crm/crm-condominios.service').CrmCondominiosService;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    if (envAntes === undefined) delete process.env.PESSOAS_MIGRATION_ENABLED;
    else process.env.PESSOAS_MIGRATION_ENABLED = envAntes;
  });

  function casa(row: any, where: any, conds: any[]): boolean {
    if (!where) return true;
    for (const [k, v] of Object.entries<any>(where)) {
      if (k === 'OR') {
        if (!v.some((w: any) => casa(row, w, conds))) return false;
      } else if (k === 'AND') {
        if (!v.every((w: any) => casa(row, w, conds))) return false;
      } else if (k === 'condominio') {
        const c = conds.find((x) => x.id === row.id_condominio);
        if (!c || !casa(c, v, conds)) return false;
      } else if (v && typeof v === 'object' && 'in' in v) {
        if (!v.in.includes(row[k])) return false;
      } else if (v && typeof v === 'object' && 'not' in v) {
        if (row[k] === v.not) return false;
      } else if (row[k] !== v) return false;
    }
    return true;
  }

  function tabela(linhas: any[], conds: any[]) {
    return {
      findMany: jest.fn(async ({ where }: any) => linhas.filter((l) => casa(l, where, conds))),
      update: jest.fn(async ({ where, data }: any) => Object.assign(linhas.find((l) => l.id === where.id)!, data)),
      count: jest.fn(async ({ where }: any = {}) => linhas.filter((l) => casa(l, where, conds)).length),
      deleteMany: jest.fn(),
      delete: jest.fn(),
    };
  }

  function montar() {
    const condominios = [{ id: 7, nome: 'Cond', agent_token: 'tok-7', ativo: 1, aprovado_em: new Date('2026-01-01') }];
    const devices = [
      { id: 5, id_condominio: 7, nome: 'T5', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.5', porta: 80, api_user: 'a', api_password: 's', ativo: 1 },
      { id: 6, id_condominio: 7, nome: 'T6', tipo: 'facial', fabricante: 'intelbras', ip: '10.0.0.6', porta: 80, api_user: 'a', api_password: 's', ativo: 1 },
    ];
    const moradores = [
      { id: 12, id_condominio: 7, face_id: 'morador_12', tipo: 'morador', face_sync_status: 'synced' },
      { id: 13, id_condominio: 7, face_id: 'morador_13', tipo: 'funcionario', face_sync_status: 'synced' },
    ];
    const visitantes = [{ id: 20, id_condominio: 7, face_id: 'visitante_20', is_prestador: 0, face_sync_status: 'synced' }];
    const prestadores = [{ id: 30, id_condominio: 7, face_id: 'prestador_servico_30', face_sync_status: 'synced' }];
    const pessoas = [{ id: 40, id_condominio: 7, face_id: 'pessoa_40', tipo_pessoa: 'visitante', face_sync_status: 'synced' }];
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
          return { count: devices.length };
        }),
        count: jest.fn(async () => devices.length),
      },
      moradores: tabela(moradores, condominios),
      visitantes: tabela(visitantes, condominios),
      prestadores_servico: tabela(prestadores, condominios),
      pessoas: tabela(pessoas, condominios),
      funcionarios: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 1) },
      $transaction: jest.fn(async (arg: any) => Promise.all(arg)),
    };
    const bridge = new AgentBridgeService();
    const client: any = {
      removePerson: jest.fn(async (cfg: any, alvo: string) => {
        void bridge.enqueue(cfg.id, { type: 'remove', person_id: alvo } as any);
      }),
    };
    const facial = new FacialService(prisma, client, {} as any, {} as any, {} as any, {} as any, bridge, {} as any, {} as any, {} as any);
    // Estado compartilhado e lock da pessoa em memória (sem banco no teste).
    const marcas = new Map<string, any>();
    facial['_estado'] = {
      obter: jest.fn(async (k: string) => marcas.get(k) ?? null),
      criarSeAusente: jest.fn(async (k: string, v: any) => (marcas.has(k) ? false : (marcas.set(k, { valor: v }), true))),
      definir: jest.fn(async (k: string, v: any) => void marcas.set(k, { valor: v })),
      remover: jest.fn(async (k: string) => void marcas.delete(k)),
      removerSeValor: jest.fn(async (k: string) => void marcas.delete(k)),
    };
    facial['comLockDaPessoa'] = async (_t: string, _i: number, fn: () => Promise<any>) => ({ obtido: true, valor: await fn() });
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const crm = new CrmCondominiosService(prisma, auditoria as any, {} as any, undefined, undefined, facial);
    const ctrl = new AgentController(facial, bridge, {} as any, { consumirPedido: jest.fn(), receber: jest.fn() } as any);
    return { condominios, devices, moradores, visitantes, prestadores, pessoas, facial, crm, ctrl, bridge, client, prisma };
  }

  async function esvaziar() {
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  }

  it('o poll do agente inativo recebe a remoção de todas as pessoas, nos dois aparelhos', async () => {
    const { crm, ctrl, bridge, condominios, devices } = montar();
    await bridge.poll(5);
    await bridge.poll(6);

    await crm.desativar(7, 'fim de contrato', 'op');
    await esvaziar();
    expect(condominios[0].ativo).toBe(0);
    expect(devices.every((d) => d.ativo === 0)).toBe(true);

    const res: any = await ctrl.condoPoll('tok-7');
    const porDevice = new Map<number, string[]>(
      res.devices.map((d: any) => [d.device.id, d.commands.filter((c: any) => c.type === 'remove').map((c: any) => c.person_id).sort()]),
    );
    const esperado = ['morador_12', 'morador_13', 'pessoa_40', 'prestador_servico_30', 'visitante_20'];
    expect(porDevice.get(5)).toEqual(esperado);
    expect(porDevice.get(6)).toEqual(esperado);
  });

  it('não apaga nada do banco: face_id fica e nenhuma linha é excluída', async () => {
    const { crm, moradores, visitantes, prestadores, pessoas, prisma } = montar();
    await crm.desativar(7, 'fim de contrato', 'op');
    await esvaziar();
    for (const l of [...moradores, ...visitantes, ...prestadores, ...pessoas]) {
      expect(l.face_id).toBeTruthy();
    }
    for (const t of ['moradores', 'visitantes', 'prestadores_servico', 'pessoas']) {
      expect(prisma[t].deleteMany).not.toHaveBeenCalled();
      expect(prisma[t].delete).not.toHaveBeenCalled();
    }
  });

  it('a auditoria da desativação registra que a remoção dos aparelhos foi pedida', async () => {
    const { crm } = montar();
    const resumo: any = await crm.desativar(7, 'fim de contrato', 'op');
    expect(resumo.remocaoAparelhos).toMatchObject({ pedida: true });
  });
});
