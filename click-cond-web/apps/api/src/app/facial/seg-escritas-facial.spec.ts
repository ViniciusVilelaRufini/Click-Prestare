/**
 * Segurança 11/12 — escritas de acesso no facial: E6 (tick zera visita vencida não usada), N1 (retry
 * de pendentes pega quem não pode mais entrar e tem rosto), N4 (unsync sem face_id remove pela
 * matrícula) e N7 (vaga de visitante que vence dispara re-sync).
 */
let FacialService: any;
let pessoaRevogadaComRosto: any;

describe('seg-escritas no facial', () => {
  const flagOriginal = process.env.PESSOAS_MIGRATION_ENABLED;
  const AGORA = new Date('2026-12-11T18:00:00Z');

  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      const m = require('./facial.service');
      FacialService = m.FacialService;
      pessoaRevogadaComRosto = m.pessoaRevogadaComRosto;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    if (flagOriginal === undefined) delete process.env.PESSOAS_MIGRATION_ENABLED;
    else process.env.PESSOAS_MIGRATION_ENABLED = flagOriginal;
  });
  beforeEach(() => {
    jest.setSystemTime(AGORA);
    process.env.PESSOAS_MIGRATION_ENABLED = 'true';
  });

  function build(extra: any = {}) {
    const prisma: any = {
      isConnected: true,
      visitantes: { findMany: jest.fn(async () => []), update: jest.fn() },
      prestadores_servico: { findMany: jest.fn(async () => []) },
      moradores: { findMany: jest.fn(async () => []) },
      pessoas: { findMany: jest.fn(async () => []) },
      visitas: { update: jest.fn(), updateMany: jest.fn(async () => ({ count: 3 })) },
      // Sem credencial de PIN/QR gravada (Facial_Credenciais).
      facial_Credenciais: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), create: jest.fn(async (a: any) => a.data), update: jest.fn(async (a: any) => a.data), updateMany: jest.fn(async () => ({ count: 0 })) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 1, fabricante: 'dahua', ip: '10.0.0.1' }]) },
      ...extra,
    };
    const client: any = { removePerson: jest.fn(async () => undefined) };
    const svc = new FacialService(
      prisma,
      client,
      { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn() } as any,
      { registrar: jest.fn(async () => undefined) } as any,
      { shouldDebounce: jest.fn(() => false) } as any,
      { isOnline: jest.fn(() => true) } as any,
    );
    jest.spyOn((svc as any).logger, 'log').mockImplementation(() => undefined);
    jest.spyOn((svc as any).logger, 'warn').mockImplementation(() => undefined);
    return { svc, prisma, client };
  }

  it('E6: zera liberado e PIN de visita vencida não usada, passada a tolerância de 15 min', async () => {
    const { svc, prisma } = build();
    const n = await svc.zerarVisitasVencidasNaoUsadas(AGORA);
    expect(n).toBe(3);
    const { where, data } = prisma.visitas.updateMany.mock.calls[0][0];
    expect(data).toEqual({ liberado: 0, codigo_acesso: null });
    expect(where).toMatchObject({ data_entrada: null, data_saida: null });
    expect(where.data_hora_termino.lt.getTime()).toBe(AGORA.getTime() - 15 * 60 * 1000);
    expect(where.OR).toEqual([{ liberado: 1 }, { codigo_acesso: { not: null } }]);
  });

  it('E6: o tick chama o zeramento com a flag ligada', async () => {
    const { svc, prisma } = build();
    await svc.tickExpiracaoAutomatica();
    expect(prisma.visitas.updateMany).toHaveBeenCalled();
  });

  it('N7: o tick de expiração re-sincroniza quem teve a vaga de visitante vencida nas últimas 2 h', async () => {
    const { svc, prisma } = build();
    await svc.tickExpiracaoAutomatica();
    const where = prisma.pessoas.findMany.mock.calls[0][0].where;
    const ors = where.AND[2].OR;
    const vaga = ors.find((o: any) => o.visitas?.some?.vagas);
    expect(vaga.visitas.some.vagas.some).toMatchObject({ tipo_ocupacao: 'visitante' });
    expect(vaga.visitas.some.vagas.some.fim.lt.getTime()).toBe(AGORA.getTime());
    expect(vaga.visitas.some.vagas.some.fim.gte.getTime()).toBe(AGORA.getTime() - 2 * 3600 * 1000);
  });

  it('N1: o retry de pendentes (onlyPending) inclui Pessoa bloqueada ou sem visita ativa com rosto', async () => {
    const { svc, prisma } = build();
    jest.spyOn(svc as any, 'reservarBulk').mockResolvedValue(null);
    (svc as any)._estado = { obter: jest.fn(async () => null) };
    await svc.syncAllForCondominio(1, { onlyPending: true });
    const where = prisma.pessoas.findMany.mock.calls[0][0].where;
    const pend = where.AND[1].OR;
    const extras = pessoaRevogadaComRosto(AGORA);
    expect(pend).toEqual(expect.arrayContaining([expect.objectContaining({ AND: expect.arrayContaining([{ bloqueado: 1 }]) })]));
    expect(pend.length).toBe(4 + extras.length);
  });

  it('N1: o filtro exige rosto e status diferente de revoked', () => {
    const [bloq, semVisita] = pessoaRevogadaComRosto(AGORA);
    expect(bloq.AND[0]).toMatchObject({ face_id: { not: null } });
    expect(bloq.AND[0].OR).toEqual([{ face_sync_status: null }, { face_sync_status: { not: 'revoked' } }]);
    expect(semVisita.AND[1]).toEqual({
      visitas: { none: { liberado: 1, bloqueado: 0, data_hora_termino: { gt: AGORA } } },
    });
    // Quem está dentro fica (sai pelo leitor).
    expect(semVisita.AND[2]).toEqual({ visitas: { none: { data_entrada: { not: null }, data_saida: null } } });
  });

  it.each([
    ['unsyncPessoa', 'pessoa_7'],
    ['unsyncVisitante', 'visitante_7'],
    ['unsyncMorador', 'morador_7'],
    ['unsyncPrestadorServico', 'prestador_servico_7'],
  ])('N4: %s sem face_id remove pela matrícula (%s) em vez de devolver sucesso sem tocar', async (fn, matricula) => {
    const { svc, client } = build();
    jest.spyOn(svc as any, 'removerComLockDaPessoa').mockImplementation(async (...args: any[]) => args[2]());
    jest.spyOn(svc as any, 'toConfig').mockImplementation((d: any) => d);
    const ok = await svc[fn](7, null, 1);
    expect(ok).toBe(true);
    expect(client.removePerson).toHaveBeenCalledWith(expect.anything(), matricula, matricula);
  });

  it('N4: com face_id continua removendo pelo face_id', async () => {
    const { svc, client } = build();
    jest.spyOn(svc as any, 'removerComLockDaPessoa').mockImplementation(async (...args: any[]) => args[2]());
    jest.spyOn(svc as any, 'toConfig').mockImplementation((d: any) => d);
    await svc.unsyncPessoa(7, 'face-77', 1);
    expect(client.removePerson).toHaveBeenCalledWith(expect.anything(), 'face-77', 'pessoa_7');
  });
});
