import { AgentBridgeService } from './agent-bridge.service';

/**
 * Ruling 13 (PIN/QR no facial): o resultado `ok` de um enroll/update que chega DEPOIS do prazo da
 * nuvem não pode se perder — a gravação aconteceu no aparelho e a linha de Facial_Credenciais precisa
 * virar nossa. A ponte avisa quem se inscreveu (`aoResultadoAtrasado`) com o comando original.
 */
function bancoFalso() {
  const comandos = new Map<string, any>();
  const estados = new Map<number, any>();
  const casa = (l: any, where: any) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(l[k]);
        if ('gt' in v) return l[k] > v.gt;
        if ('lt' in v) return l[k] < v.lt;
      }
      return l[k] === v;
    });
  const prisma: any = {
    isConnected: true,
    agente_Comandos: {
      create: jest.fn(async ({ data }: any) => comandos.set(data.id, { criado_em: new Date(), resultado: null, ...data })),
      findMany: jest.fn(async ({ where }: any) => [...comandos.values()].filter((l) => casa(l, where))),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const l of comandos.values()) if (casa(l, where)) (Object.assign(l, data), count++);
        return { count };
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        let count = 0;
        for (const l of [...comandos.values()]) if (casa(l, where)) (comandos.delete(l.id), count++);
        return { count };
      }),
    },
    agente_Dispositivos_Estado: {
      findUnique: jest.fn(async ({ where }: any) => estados.get(where.id_device) ?? null),
      findMany: jest.fn(async () => [...estados.values()]),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const atual = estados.get(where.id_device);
        estados.set(where.id_device, atual ? { ...atual, ...update } : { ticket_aberto: 0, ...create });
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const atual = estados.get(where.id_device) ?? { id_device: where.id_device, ticket_aberto: 0 };
        if (atual.ticket_aberto !== where.ticket_aberto) return { count: 0 };
        estados.set(where.id_device, { ...atual, ...data });
        return { count: 1 };
      }),
    },
  };
  return { prisma, comandos };
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CMD = {
  type: 'enroll' as const,
  externalId: '123456',
  nome: 'V',
  fotoBase64: 'AAAA',
  credencial: { senha: '123456', modo: 'id_e_senha' as const, nova: true },
};

describe('AgentBridgeService — resultado depois do prazo (Ruling 13)', () => {
  const antes = process.env.AGENT_COMMAND_TIMEOUT_MS;
  const instancias: AgentBridgeService[] = [];
  beforeAll(() => {
    process.env.AGENT_COMMAND_TIMEOUT_MS = '40';
  });
  afterAll(() => {
    if (antes === undefined) delete process.env.AGENT_COMMAND_TIMEOUT_MS;
    else process.env.AGENT_COMMAND_TIMEOUT_MS = antes;
  });
  afterEach(() => {
    for (const i of instancias.splice(0)) i.onModuleDestroy();
  });
  const criar = (prisma?: any) => {
    const i = new AgentBridgeService(prisma);
    instancias.push(i);
    return i;
  };

  it('sem banco: o ok que chega depois do prazo vai ao ouvinte com o comando (sem a foto)', async () => {
    const b = criar();
    const ouvinte = jest.fn();
    b.aoResultadoAtrasado(ouvinte);
    await b.poll(5);
    const r = b.enqueue(5, CMD);
    const [entregue] = await b.poll(5);
    expect(await r).toEqual(expect.objectContaining({ ok: false }));
    await b.submitResult(entregue.id, { ok: true, cartao: 'gravado' }, [5]);
    expect(ouvinte).toHaveBeenCalledTimes(1);
    const arg = ouvinte.mock.calls[0][0];
    expect(arg.deviceId).toBe(5);
    expect(arg.result).toEqual({ ok: true, cartao: 'gravado' });
    expect(arg.command).toMatchObject({ id: entregue.id, type: 'enroll', externalId: '123456', credencial: CMD.credencial });
    expect(arg.command.fotoBase64).toBeUndefined();
    expect(arg.enfileiradoEm).toBeInstanceOf(Date);
    // Uma vez só.
    await b.submitResult(entregue.id, { ok: true }, [5]);
    expect(ouvinte).toHaveBeenCalledTimes(1);
  });

  it('resultado no prazo não vai ao ouvinte', async () => {
    const b = criar();
    const ouvinte = jest.fn();
    b.aoResultadoAtrasado(ouvinte);
    await b.poll(5);
    const r = b.enqueue(5, CMD);
    const [entregue] = await b.poll(5);
    await b.submitResult(entregue.id, { ok: true }, [5]);
    expect(await r).toEqual({ ok: true });
    expect(ouvinte).not.toHaveBeenCalled();
  });

  it('token de outro device: o atrasado é ignorado', async () => {
    const b = criar();
    const ouvinte = jest.fn();
    b.aoResultadoAtrasado(ouvinte);
    await b.poll(5);
    const r = b.enqueue(5, CMD);
    const [entregue] = await b.poll(5);
    await r;
    await b.submitResult(entregue.id, { ok: true }, [6]);
    expect(ouvinte).not.toHaveBeenCalled();
  });

  it('duas instâncias: o atrasado que chega na outra instância (comando entregue, prazo vencido) vai ao ouvinte dela', async () => {
    const { prisma, comandos } = bancoFalso();
    const a = criar(prisma);
    const b = criar(prisma);
    const ouvinteB = jest.fn();
    b.aoResultadoAtrasado(ouvinteB);
    await b.poll(5);
    await (a as any).atualizarCache();
    const r = a.enqueue(5, CMD);
    await esperar(1);
    const [entregue] = await b.poll(5);
    expect(await r).toEqual(expect.objectContaining({ ok: false }));
    await b.submitResult(entregue.id, { ok: true }, [5]);
    expect(ouvinteB).toHaveBeenCalledTimes(1);
    expect(ouvinteB.mock.calls[0][0].command).toMatchObject({ type: 'enroll', externalId: '123456' });
    expect(ouvinteB.mock.calls[0][0].command.fotoBase64).toBeUndefined();
    expect(comandos.has(entregue.id)).toBe(false);
  });

  it('duas instâncias: concluído no banco logo antes do prazo, lido pela dona depois do prazo, vai ao ouvinte da dona', async () => {
    const { prisma } = bancoFalso();
    const a = criar(prisma);
    const b = criar(prisma);
    const ouvinteA = jest.fn();
    a.aoResultadoAtrasado(ouvinteA);
    await b.poll(5);
    await (a as any).atualizarCache();
    const r = a.enqueue(5, CMD);
    await esperar(1);
    const [entregue] = await b.poll(5);
    await b.submitResult(entregue.id, { ok: true }, [5]); // ainda no prazo: fica 'concluido' no banco
    expect(await r).toEqual(expect.objectContaining({ ok: false })); // a conferência da A não passou a tempo
    await (a as any).conferirResultados();
    expect(ouvinteA).toHaveBeenCalledTimes(1);
  });
});
