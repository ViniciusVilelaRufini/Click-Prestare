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
    ip: '10.0.0.5', porta: 80, api_user: 'admin', api_password: 'admin', ids_alheios: null,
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
    opts: { credenciais?: any[]; device?: any; regras?: any[]; syncReal?: boolean } = {},
  ) {
    const device = opts.device ?? FACIAL;
    const credenciais: any[] = opts.credenciais ?? [
      {
        id: 1, id_device: device.id, id_no_aparelho: PIN, id_pessoa: v.id_pessoa, id_visita: v.id, status: 'gravada',
        criado_em: new Date(Date.now() - 2 * 60 * MIN), removido_em: null,
      },
    ];
    const pessoa = { id: v.id_pessoa, id_condominio: 1, nome: 'Vera Visitante', tipo_pessoa: 'visitante', bloqueado: 0, face_id: null, foto_pessoa: null, doc_identificacao: null, face_sync_status: null, visitas: [v] };
    // Filtro do Prisma no que o repositório usa: igualdade, in/not, lte/gte e OR.
    const casaCampo = (valor: any, cond: any): boolean => {
      if (cond === null) return valor === null || valor === undefined;
      if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
        if ('in' in cond && !cond.in.includes(valor)) return false;
        if ('not' in cond && valor === cond.not) return false;
        if ('lte' in cond && !(valor != null && valor <= cond.lte)) return false;
        if ('gte' in cond && !(valor != null && valor >= cond.gte)) return false;
        return true;
      }
      return valor === cond;
    };
    const casaCred = (where: any = {}, l: any): boolean =>
      Object.entries(where).every(([k, c]: [string, any]) =>
        k === 'OR' ? c.some((w: any) => casaCred(w, l)) : casaCampo(l[k], c),
      );
    const prisma: any = {
      isConnected: true,
      facial_Credenciais: {
        findFirst: jest.fn(async ({ where, orderBy }: any) =>
          [...credenciais]
            .sort((a, b) =>
              orderBy?.criado_em === 'desc' ? b.criado_em.getTime() - a.criado_em.getTime() || b.id - a.id : b.id - a.id,
            )
            .find((l) => casaCred(where, l)) ?? null),
        findMany: jest.fn(async ({ where }: any) => credenciais.filter((l) => casaCred(where, l))),
        create: jest.fn(async (a: any) => a.data),
        update: jest.fn(async (a: any) => a.data),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      facial_Devices: {
        findFirst: jest.fn(async () => device),
        findMany: jest.fn(async () => [device]),
        update: jest.fn(async () => device),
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
        findMany: jest.fn(async () => []),
        update: jest.fn(async () => pessoa),
      },
      regras_Acesso: { findMany: jest.fn(async () => opts.regras ?? []) },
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
    // syncReal: o sync de verdade roda (credencial gravada ou removida no client); as promessas ficam
    // em `syncs` para o teste esperar o re-sync em segundo plano.
    const syncs: Promise<unknown>[] = [];
    const syncOriginal = (svc as any).syncPessoa.bind(svc);
    const syncPessoa = jest.spyOn(svc as any, 'syncPessoa').mockImplementation((...a: any[]) => {
      const p = opts.syncReal ? syncOriginal(...a) : Promise.resolve({ ok: true });
      syncs.push(p);
      return p;
    });
    jest.spyOn(svc as any, 'fetchPhotoAsBase64').mockResolvedValue('BASE64');
    const unsyncPessoa = jest.spyOn(svc as any, 'unsyncPessoa');
    if (!opts.syncReal) unsyncPessoa.mockResolvedValue(true);
    const logger = { warn: jest.fn(), debug: jest.fn(), log: jest.fn(), error: jest.fn(), verbose: jest.fn() };
    (svc as any).logger = logger;
    const esperarSyncs = async () => { await Promise.allSettled(syncs); };
    return { svc, prisma, client, realtime, plantao, syncPessoa, unsyncPessoa, logger, esperarSyncs };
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

  it.each([['senha', 'pin'], ['qr', 'qr'], ['cartao', 'qr'], [undefined, 'rosto']])('metodo %s no terminal: a portaria recebe acesso:liberado por %s, sem o PIN', async (metodo, origem) => {
    const v = visita();
    const { svc, realtime } = montar(v);
    await svc.processWebhook('tok-f', evento({ metodo }));
    for (let i = 0; i < 50; i++) await Promise.resolve();
    const avisos = realtime.emitirPortaria.mock.calls.filter((c: any[]) => c[1] === 'acesso:liberado');
    expect(avisos).toEqual([[FACIAL.id_condominio, 'acesso:liberado', expect.objectContaining({
      id_device: FACIAL.id, sentido: 'entrada', origem, pessoa: expect.objectContaining({ chave: `pessoa:${v.id_pessoa}`, nome: 'Vera Visitante' }),
    })]]);
    expect(JSON.stringify(avisos)).not.toContain(PIN);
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
        {
          id: 7, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: v.id_pessoa, id_visita: v.id, status: 'removida',
          criado_em: new Date(Date.now() - 2 * 60 * MIN), removido_em: new Date(Date.now() - 5 * MIN),
        },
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
    const { svc, prisma, syncPessoa, unsyncPessoa, realtime, plantao, logger } = montar(v);

    await expect(svc.processWebhook('tok-f', evento())).rejects.toThrow(/bloqueado/);

    const evs = eventos(prisma);
    expect(evs).toEqual([
      expect.objectContaining({ evento: 'negado', origem: 'pin_facial', id_visita: v.id, nome_pessoa: expect.stringMatching(/Bloqueado/) }),
    ]);
    expect(prisma.visitas.updateMany).not.toHaveBeenCalled();
    // Re-sync da pessoa só naquele aparelho (é ele que tira a credencial que não deve mais existir).
    expect(syncPessoa).toHaveBeenCalledWith(v.id_pessoa, { deviceIds: [FACIAL.id] });
    expect(unsyncPessoa).not.toHaveBeenCalled();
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
    const { svc, syncPessoa, unsyncPessoa, realtime } = montar(v);

    await svc.processWebhook('tok-f', evento({ event: 'denied' })).catch(() => undefined);

    expect(syncPessoa).not.toHaveBeenCalled();
    expect(unsyncPessoa).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
  });

  it('rosto (sem metodo) recusado pela nuvem segue como hoje: sem remoção imediata', async () => {
    const v = visita({ bloqueado: 1 });
    const { svc, syncPessoa, unsyncPessoa } = montar(v);

    await expect(svc.processWebhook('tok-f', evento({ metodo: undefined }))).rejects.toThrow(/bloqueado/);

    expect(syncPessoa).not.toHaveBeenCalled();
    expect(unsyncPessoa).not.toHaveBeenCalled();
  });

  it('visita vencida pela senha: negado com o motivo e credencial removida', async () => {
    const v = visita({ data_hora_termino: new Date(Date.now() - 2 * 60 * MIN) });
    const { svc, prisma, syncPessoa } = montar(v);

    await expect(svc.processWebhook('tok-f', evento())).rejects.toThrow(/expirou/);

    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'negado', origem: 'pin_facial', nome_pessoa: expect.stringMatching(/expirada/) }),
    ]);
    expect(syncPessoa).toHaveBeenCalledWith(v.id_pessoa, { deviceIds: [FACIAL.id] });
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
  it('recusa com a visita ainda válida (regra de horário): a credencial fica, a portaria é avisada', async () => {
    // Relógio fixo neste teste: 12:00 em Brasília; a regra do terminal só deixa visitante das 20:00 às 22:00.
    jest.setSystemTime(new Date('2026-12-14T15:00:00.000Z'));
    const regra = { sentido: 'ambos', hora_inicio: '20:00', hora_fim: '22:00', permitir_morador: 1, permitir_visitante: 1, permitir_prestador: 1, permitir_funcionario: 1 };
    const v = visita();
    const { svc, prisma, client, realtime, syncPessoa, esperarSyncs } = montar(v, { regras: [regra], syncReal: true });

    await expect(svc.processWebhook('tok-f', evento())).rejects.toThrow(/regras/);
    await esperarSyncs();

    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'negado', origem: 'pin_facial', nome_pessoa: expect.stringMatching(/Regra de Acesso/) }),
    ]);
    expect(syncPessoa).toHaveBeenCalledWith(v.id_pessoa, { deviceIds: [FACIAL.id] });
    expect(client.removePerson).not.toHaveBeenCalled();
    expect(prisma.facial_Credenciais.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'removida' }) }),
    );
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(
      FACIAL.id_condominio, 'alerta:novo', expect.objectContaining({ tipo: 'credencial_facial_fora_da_regra' }),
    );
  });

  it('recusa com a visita bloqueada: o re-sync tira a credencial do aparelho', async () => {
    const v = visita({ bloqueado: 1 });
    const { svc, prisma, client, realtime, esperarSyncs } = montar(v, { syncReal: true });

    await expect(svc.processWebhook('tok-f', evento())).rejects.toThrow(/bloqueado/);
    await esperarSyncs();

    // O sync decide remover (visita bloqueada) e a remoção usa o ID de Facial_Credenciais (o PIN).
    expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: FACIAL.id }), PIN, PIN);
    expect(prisma.facial_Credenciais.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id_device: FACIAL.id, id_no_aparelho: PIN }),
        data: expect.objectContaining({ status: 'removida' }),
      }),
    );
    expect(realtime.emitirPortaria).toHaveBeenCalled();
  });

  it('replay depois de o PIN ser reaproveitado: resolve pela linha vigente na hora do evento', async () => {
    // Visita A teve o PIN neste aparelho até 3 h atrás; a visita B (outra pessoa) recebeu o mesmo PIN
    // depois. O evento de A, digitado offline há 4 h, chega agora no replay.
    const agora = Date.now();
    const vA = visita({ id: 1000500, id_pessoa: 2000500, codigo_acesso: null, data_entrada: new Date(agora - 5 * 60 * MIN) });
    const { svc, prisma } = montar(vA, {
      device: { ...FACIAL, sentido: 'auto' },
      credenciais: [
        {
          id: 1, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000500, id_visita: 1000500, status: 'removida',
          criado_em: new Date(agora - 6 * 60 * MIN), removido_em: new Date(agora - 3 * 60 * MIN),
        },
        {
          id: 2, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000600, id_visita: 1000600, status: 'gravada',
          criado_em: new Date(agora - 2 * 60 * MIN), removido_em: null,
        },
      ],
    });

    await svc.processWebhook('tok-f', {
      direction: 'out', external_id: PIN, metodo: 'senha', backlog: true,
      timestamp: new Date(agora - 4 * 60 * MIN).toISOString(),
    });

    expect(prisma.visitas.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 1000500 }) }),
    );
    expect(prisma.visitas.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 1000600 }) }),
    );
    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'saida', origem: 'pin_facial', id_visita: 1000500, id_pessoa_ref: 2000500 }),
    ]);
  });

  it('ao vivo, o mesmo PIN reaproveitado resolve para a linha mais recente', async () => {
    const agora = Date.now();
    const vB = visita({ id: 1000600, id_pessoa: 2000600 });
    const { svc, prisma } = montar(vB, {
      credenciais: [
        {
          id: 1, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000500, id_visita: 1000500, status: 'removida',
          criado_em: new Date(agora - 6 * 60 * MIN), removido_em: new Date(agora - 3 * 60 * MIN),
        },
        {
          id: 2, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000600, id_visita: 1000600, status: 'gravada',
          criado_em: new Date(agora - 2 * 60 * MIN), removido_em: null,
        },
      ],
    });

    await svc.processWebhook('tok-f', evento());

    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'entrada', origem: 'pin_facial', id_visita: 1000600 }),
    ]);
  });

  it('A5: saída ao vivo pelo PIN no facial de visita de um dia: PIN apagado e liberação encerrada', async () => {
    const v = visita({ data_entrada: new Date(Date.now() - 40 * MIN) });
    const { svc, prisma, syncPessoa } = montar(v, { device: { ...FACIAL, sentido: 'auto' } });

    await svc.processWebhook('tok-f', evento({ event: undefined }));

    expect(prisma.visitas.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: v.id, data_saida: null }),
        data: expect.objectContaining({ data_saida: expect.any(Date), codigo_acesso: null, liberado: 0 }),
      }),
    );
    expect(eventos(prisma)).toEqual([
      expect.objectContaining({ evento: 'saida', origem: 'pin_facial', id_visita: v.id }),
    ]);
    // O re-sync pós-saída tira a credencial (todos os aparelhos).
    expect(syncPessoa).toHaveBeenCalledWith(v.id_pessoa);
  });
  describe('replay com o PIN reaproveitado: nunca a linha mais nova de todas', () => {
    const agora = () => Date.now();
    // A: criada há 6 h, removida há 3 h. B (outra pessoa, mesmo PIN): criada há 2 h.
    const linhasAB = () => [
      {
        id: 1, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000500, id_visita: 1000500, status: 'removida',
        criado_em: new Date(agora() - 6 * 60 * MIN), removido_em: new Date(agora() - 3 * 60 * MIN),
      },
      {
        id: 2, id_device: FACIAL.id, id_no_aparelho: PIN, id_pessoa: 2000600, id_visita: 1000600, status: 'gravada',
        criado_em: new Date(agora() - 2 * 60 * MIN), removido_em: null,
      },
    ];
    const replay = (svc: any, haMin: number) =>
      svc.processWebhook('tok-f', {
        direction: 'out', external_id: PIN, metodo: 'senha', backlog: true,
        timestamp: new Date(agora() - haMin * MIN).toISOString(),
      });

    it('evento no intervalo entre a remoção de A e a criação de B (relógio fora): resolve para A', async () => {
      const vA = visita({ id: 1000500, id_pessoa: 2000500, codigo_acesso: null, data_entrada: new Date(agora() - 5 * 60 * MIN) });
      const { svc, prisma } = montar(vA, { device: { ...FACIAL, sentido: 'auto' }, credenciais: linhasAB() });

      await replay(svc, 150); // há 2 h 30: A já removida, B ainda não criada

      expect(prisma.visitas.findMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 1000600 }) }),
      );
      expect(eventos(prisma)).toEqual([
        expect.objectContaining({ evento: 'saida', origem: 'pin_facial', id_visita: 1000500, id_pessoa_ref: 2000500 }),
      ]);
    });

    it('evento anterior a todas as linhas: não é nosso (ignorado), nada cai em B', async () => {
      const vB = visita({ id: 1000600, id_pessoa: 2000600, data_entrada: new Date(agora() - 60 * MIN) });
      const { svc, prisma } = montar(vB, { device: { ...FACIAL, sentido: 'auto' }, credenciais: linhasAB() });

      const r = await replay(svc, 8 * 60); // há 8 h: antes de A existir

      expect(r).toEqual(expect.objectContaining({ ok: true, ignored: expect.any(String) }));
      expect(prisma.visitas.updateMany).not.toHaveBeenCalled();
      expect(prisma.acessos_Facial.create).not.toHaveBeenCalled();
    });
  });

  it('resolver: hora do evento inválida no replay = não é nosso (null)', async () => {
    const { CredenciaisFacialRepo } = require('./credenciais-facial.repo');
    const prisma = { facial_Credenciais: { findFirst: jest.fn(async () => ({ id_pessoa: 1, id_visita: 2, status: 'gravada' })) } };
    const repo = new CredenciaisFacialRepo(prisma);

    await expect(repo.resolver(900, PIN, new Date('lixo'))).resolves.toBeNull();
    expect(prisma.facial_Credenciais.findFirst).not.toHaveBeenCalled();
    // Ao vivo (sem hora) segue a mais recente.
    await expect(repo.resolver(900, PIN)).resolves.toEqual({ idPessoa: 1, idVisita: 2 });
  });
});
