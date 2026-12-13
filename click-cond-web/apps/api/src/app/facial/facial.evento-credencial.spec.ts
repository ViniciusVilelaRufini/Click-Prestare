/**
 * PIN e QR do visitante no terminal facial (spec 2026-12-13, §5.4): o evento de senha/cartão/QR chega
 * com `external_id` = ID do usuário no aparelho (= PIN da visita). Se `Facial_Credenciais` daquele
 * terminal diz que o ID é nosso, o evento resolve para a visita mapeada e segue o mesmo caminho do PIN
 * (janela, bloqueio, liberado, baixa, saída). Sem linha → o ID não é nosso: ignorado, nunca procurado
 * por `face_id`. O aparelho já abriu: a recusa da nuvem tira a credencial do aparelho e avisa a portaria.
 *
 * Mocks, sem banco e sem aparelho.
 */
let FacialService: any;

const MIN = 60 * 1000;
const PIN = '123456';

describe('FacialService — evento de senha/cartão/QR do facial resolve a visita', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];

  beforeAll(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-14T15:00:00.000Z'));
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });

  const FACIAL = {
    id: 900, id_condominio: 1, tipo: 'facial', sentido: 'entrada', ativo: 1, confianca_minima: 0,
    nome: 'Facial portão', webhook_token: 'tok-f', fabricante: 'intelbras', id_area_social: null,
  };

  function visita(extra: Record<string, unknown> = {}) {
    const agora = Date.now();
    return {
      id: 1000500, id_pessoa: 2000500, id_condominio: 1, id_apartamento: 101,
      is_visitante: 1, is_prestador: 0, liberado: 1, bloqueado: 0,
      codigo_acesso: PIN, tag_rfid: null, dias_semana: null,
      data_hora_inicio: new Date(agora - 60 * MIN),
      data_hora_termino: new Date(agora + 3 * 60 * MIN),
      data_entrada: null as Date | null, data_saida: null as Date | null,
      auth_status: null, auth_respondido_em: null, auth_respondido_por: null,
      created_at: new Date(agora - 60 * MIN),
      pessoa: { id: 2000500, nome: 'Vera Visitante', bloqueado: 0, face_id: null },
      ...extra,
    };
  }

  function montar(
    v: any,
    opts: { credenciais?: any[]; device?: any } = {},
  ) {
    const device = opts.device ?? FACIAL;
    const credenciais: any[] = opts.credenciais ?? [
      { id: 1, id_device: device.id, id_no_aparelho: PIN, id_pessoa: v.id_pessoa, id_visita: v.id, status: 'gravada' },
    ];
    const pessoa = { id: v.id_pessoa, id_condominio: 1, nome: 'Vera Visitante', tipo_pessoa: 'visitante', bloqueado: 0, face_id: null, visitas: [v] };
    const casaCred = (where: any, l: any) =>
      (where.id_device === undefined || where.id_device === l.id_device) &&
      (where.id_no_aparelho === undefined || where.id_no_aparelho === l.id_no_aparelho) &&
      (where.id_pessoa === undefined || where.id_pessoa === l.id_pessoa) &&
      (where.status?.not === undefined || where.status.not !== l.status) &&
      (where.status?.in === undefined || where.status.in.includes(l.status));
    const prisma: any = {
      isConnected: true,
      facial_Credenciais: {
        findFirst: jest.fn(async ({ where }: any) =>
          [...credenciais].sort((a, b) => b.id - a.id).find((l) => casaCred(where, l)) ?? null),
        findMany: jest.fn(async ({ where }: any) => credenciais.filter((l) => casaCred(where, l))),
        create: jest.fn(async (a: any) => a.data),
        update: jest.fn(async (a: any) => a.data),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      facial_Devices: {
        findFirst: jest.fn(async () => device),
        findMany: jest.fn(async () => [device]),
      },
      moradores: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
      tags: { findMany: jest.fn(async () => []) },
      visitantes: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null) },
      prestadores_servico: { findFirst: jest.fn(async () => null) },
      visitas: {
        findMany: jest.fn(async ({ where }: any) =>
          [v].filter(
            (x) =>
              (where?.id === undefined || where.id === x.id) &&
              (where?.id_condominio === undefined || where.id_condominio === x.id_condominio) &&
              (where?.codigo_acesso === undefined || where.codigo_acesso === x.codigo_acesso),
          )),
        findFirst: jest.fn(async ({ where }: any) =>
          where?.data_entrada && v.data_entrada && !v.data_saida && where.id_pessoa === v.id_pessoa
            ? { id: v.id, data_entrada: v.data_entrada }
            : null),
        update: jest.fn(async () => v),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      pessoas: {
        findFirst: jest.fn(async () => pessoa),
        findUnique: jest.fn(async () => pessoa),
        update: jest.fn(async () => pessoa),
      },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      acessos_Facial: { create: jest.fn(async () => ({ id: 1 })), findFirst: jest.fn(async () => null) },
      vagas: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      users: { findMany: jest.fn(async () => []) },
    };
    const client = {
      enrollPerson: jest.fn(async () => ({ faceId: PIN })),
      updatePerson: jest.fn(async () => undefined),
      removePerson: jest.fn(async () => undefined),
      triggerRelay: jest.fn(async () => ({ ok: true })),
    };
    const accessState: any = {
      shouldDebounce: jest.fn(() => false),
      checkAntiPassback: jest.fn(() => 'allow'),
      hasPresenca: jest.fn(() => false),
      setPresenca: jest.fn(),
    };
    const realtime = { emitirPortaria: jest.fn() };
    const plantao = { avisar: jest.fn(async () => ({ avisados: 1 })) };
    const svc = new FacialService(
      prisma, client as any, { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn(() => null) } as any, { registrar: jest.fn() } as any,
      accessState, { isOnline: jest.fn(() => true) } as any, { assertCondominio: jest.fn() } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
      undefined, undefined, undefined, plantao as any, realtime as any,
    );
    jest.spyOn(svc as any, 'toConfig').mockImplementation((d: any) => d);
    const syncPessoa = jest.spyOn(svc as any, 'syncPessoa').mockResolvedValue({ ok: true });
    const unsyncPessoa = jest.spyOn(svc as any, 'unsyncPessoa').mockResolvedValue(true);
    const logger = { warn: jest.fn(), debug: jest.fn(), log: jest.fn(), error: jest.fn(), verbose: jest.fn() };
    (svc as any).logger = logger;
    return { svc, prisma, client, realtime, plantao, syncPessoa, unsyncPessoa, logger };
  }

  const eventos = (prisma: any) => prisma.acessos_Facial.create.mock.calls.map((c: any[]) => c[0].data);
  const evento = (extra: Record<string, unknown> = {}) => ({
    event: 'granted', external_id: PIN, metodo: 'senha', timestamp: new Date().toISOString(), ...extra,
  });
  const logs = (logger: any) =>
    [...logger.warn.mock.calls, ...logger.debug.mock.calls, ...logger.log.mock.calls, ...logger.error.mock.calls]
      .map((c: any[]) => c.join(' '))
      .join('\n');

  it('senha do PIN 123456 resolve a visita e registra entrada com origem pin_facial', async () => {
    const v = visita();
    const { svc, prisma, logger, unsyncPessoa } = montar(v);

    await svc.processWebhook('tok-f', evento());

    expect(prisma.facial_Credenciais.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id_device: FACIAL.id, id_no_aparelho: PIN }) }),
    );
    expect(prisma.visitas.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: v.id, liberado: 1 }),
        data: expect.objectContaining({ data_entrada: expect.any(Date) }),
      }),
    );
    const evs = eventos(prisma);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toEqual(
      expect.objectContaining({ evento: 'entrada', origem: 'pin_facial', id_visita: v.id, id_pessoa_ref: v.id_pessoa }),
    );
    // O PIN não vai para o histórico nem para log.
    expect(JSON.stringify(evs)).not.toContain(PIN);
    expect(logs(logger)).not.toContain(PIN);
    // Nunca procura o ID numérico por face_id.
    expect(prisma.moradores.findFirst).not.toHaveBeenCalled();
    expect(unsyncPessoa).not.toHaveBeenCalled();
  });

  it('rosto do visitante gravado com ID = PIN (sem metodo) resolve a visita com origem facial', async () => {
    const v = visita();
    const { svc, prisma } = montar(v);

    await svc.processWebhook('tok-f', evento({ metodo: undefined }));

    const evs = eventos(prisma);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toEqual(expect.objectContaining({ evento: 'entrada', origem: 'facial', id_visita: v.id }));
  });

  it('metodo desconhecido é ignorado (vale como rosto)', async () => {
    const v = visita();
    const { svc, prisma } = montar(v);

    await svc.processWebhook('tok-f', evento({ metodo: 'biometria_dedo' }));

    expect(eventos(prisma)[0]).toEqual(expect.objectContaining({ evento: 'entrada', origem: 'facial' }));
  });

  it('replay (backlog) depois do PIN zerado resolve pela Facial_Credenciais', async () => {
    // A visita saiu (PIN zerado na nuvem) mas o evento de SAÍDA digitado no facial offline chega
    // depois, no replay: a credencial já está 'removida' e Visitas.codigo_acesso é null.
    const entrada = new Date(Date.now() - 40 * MIN);
    const v = visita({ codigo_acesso: null, data_entrada: entrada, data_saida: null });
    const { svc, prisma } = montar(v, {
      credenciais: [
        { id: 7, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: v.id_pessoa, id_visita: v.id, status: 'removida' },
      ],
      device: { ...FACIAL, sentido: 'auto' },
    });

    await svc.processWebhook('tok-f', {
      direction: 'out', external_id: PIN, metodo: 'senha', backlog: true,
      timestamp: new Date(Date.now() - 10 * MIN).toISOString(),
    });

    // Resolveu pela visita do registro, nunca pelo PIN da visita.
    for (const c of prisma.visitas.findMany.mock.calls) {
      expect(c[0].where.codigo_acesso).toBeUndefined();
    }
    expect(prisma.visitas.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: v.id, data_saida: null }),
        data: expect.objectContaining({ data_saida: expect.any(Date) }),
      }),
    );
    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'saida', origem: 'pin_facial', id_visita: v.id }),
    ]);
  });

  it('id numérico sem credencial é ignorado (não é nosso)', async () => {
    const v = visita();
    const { svc, prisma, logger } = montar(v, { credenciais: [] });

    const r = await svc.processWebhook('tok-f', evento());

    expect(r).toEqual(expect.objectContaining({ ok: true, ignored: expect.any(String) }));
    expect(prisma.acessos_Facial.create).not.toHaveBeenCalled();
    expect(prisma.visitas.updateMany).not.toHaveBeenCalled();
    // Nunca cai na busca por face_id.
    expect(prisma.moradores.findFirst).not.toHaveBeenCalled();
    expect(prisma.visitantes.findFirst).not.toHaveBeenCalled();
    expect(prisma.prestadores_servico.findFirst).not.toHaveBeenCalled();
    expect(prisma.pessoas.findFirst).not.toHaveBeenCalled();
    expect(logs(logger)).not.toContain(PIN);
  });

  it('ID em conflito no aparelho (cadastrado à mão) não resolve para a visita antiga de mesmo PIN', async () => {
    const v = visita({ liberado: 0, data_saida: new Date(Date.now() - 24 * 60 * MIN) });
    const { svc, prisma, unsyncPessoa } = montar(v, {
      credenciais: [
        { id: 3, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: v.id_pessoa, id_visita: v.id, status: 'removida' },
        { id: 9, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000999, id_visita: 1000999, status: 'conflito' },
      ],
    });

    const r = await svc.processWebhook('tok-f', evento());

    expect(r).toEqual(expect.objectContaining({ ok: true, ignored: expect.any(String) }));
    expect(prisma.acessos_Facial.create).not.toHaveBeenCalled();
    expect(unsyncPessoa).not.toHaveBeenCalled();
  });

  it('credencial de outro terminal não resolve neste', async () => {
    const v = visita();
    const { svc, prisma } = montar(v, {
      credenciais: [
        { id: 1, id_device: 901, id_no_aparelho: PIN, id_pessoa: v.id_pessoa, id_visita: v.id, status: 'gravada' },
      ],
    });

    const r = await svc.processWebhook('tok-f', evento());

    expect(r).toEqual(expect.objectContaining({ ignored: expect.any(String) }));
    expect(prisma.acessos_Facial.create).not.toHaveBeenCalled();
  });

  it('qr do facial grava origem qr_facial (cartão também)', async () => {
    for (const metodo of ['qr', 'cartao']) {
      const v = visita();
      const { svc, prisma } = montar(v);
      await svc.processWebhook('tok-f', evento({ metodo }));
      expect(eventos(prisma)).toEqual([
        expect.objectContaining({ evento: 'entrada', origem: 'qr_facial', id_visita: v.id }),
      ]);
    }
  });

  it('visita bloqueada: evento negado + credencial removida + portaria avisada', async () => {
    const v = visita({ bloqueado: 1 });
    const { svc, prisma, unsyncPessoa, realtime, plantao, logger } = montar(v);

    await expect(svc.processWebhook('tok-f', evento())).rejects.toThrow(/bloqueado/);

    const evs = eventos(prisma);
    expect(evs).toEqual([
      expect.objectContaining({ evento: 'negado', origem: 'pin_facial', id_visita: v.id, nome_pessoa: expect.stringMatching(/Bloqueado/) }),
    ]);
    expect(prisma.visitas.updateMany).not.toHaveBeenCalled();
    // A credencial sai daquele aparelho (pela remoção que usa o ID de Facial_Credenciais).
    expect(unsyncPessoa).toHaveBeenCalledWith(v.id_pessoa, null, FACIAL.id_condominio, { deviceIds: [FACIAL.id] });
    // Aviso pelo canal de alerta da portaria (tempo real + plantão), sem o PIN.
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(
      FACIAL.id_condominio,
      'alerta:novo',
      expect.objectContaining({ tipo: 'credencial_facial_fora_da_regra' }),
    );
    expect(plantao.avisar).toHaveBeenCalled();
    expect(JSON.stringify(realtime.emitirPortaria.mock.calls)).not.toContain(PIN);
    expect(JSON.stringify(plantao.avisar.mock.calls)).not.toContain(PIN);
    expect(logs(logger)).not.toContain(PIN);
  });

  it('negado pelo próprio aparelho (senha errada) não remove nem avisa: o portão não abriu', async () => {
    const v = visita({ bloqueado: 1 });
    const { svc, unsyncPessoa, realtime } = montar(v);

    await svc.processWebhook('tok-f', evento({ event: 'denied' })).catch(() => undefined);

    expect(unsyncPessoa).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
  });

  it('rosto (sem metodo) recusado pela nuvem segue como hoje: sem remoção imediata', async () => {
    const v = visita({ bloqueado: 1 });
    const { svc, unsyncPessoa } = montar(v);

    await expect(svc.processWebhook('tok-f', evento({ metodo: undefined }))).rejects.toThrow(/bloqueado/);

    expect(unsyncPessoa).not.toHaveBeenCalled();
  });

  it('visita vencida pela senha: negado com o motivo e credencial removida', async () => {
    const v = visita({ data_hora_termino: new Date(Date.now() - 2 * 60 * MIN) });
    const { svc, prisma, unsyncPessoa } = montar(v);

    await expect(svc.processWebhook('tok-f', evento())).rejects.toThrow(/expirou/);

    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'negado', origem: 'pin_facial', nome_pessoa: expect.stringMatching(/expirada/) }),
    ]);
    expect(unsyncPessoa).toHaveBeenCalledWith(v.id_pessoa, null, FACIAL.id_condominio, { deviceIds: [FACIAL.id] });
  });

  it('leitor de QR (não facial) com 6 dígitos segue o caminho de hoje, sem olhar Facial_Credenciais', async () => {
    const v = visita();
    const { svc, prisma } = montar(v, {
      device: { ...FACIAL, id: 950, tipo: 'qrcode_reader', webhook_token: 'tok-qr' },
    });

    await svc.processWebhook('tok-qr', { event: 'entrada', external_id: PIN, timestamp: new Date().toISOString() });

    expect(prisma.facial_Credenciais.findFirst).not.toHaveBeenCalled();
    expect(eventos(prisma).filter((e: any) => e.evento === 'entrada')).toEqual([
      expect.objectContaining({ evento: 'entrada', origem: 'pin' }),
    ]);
  });
});
