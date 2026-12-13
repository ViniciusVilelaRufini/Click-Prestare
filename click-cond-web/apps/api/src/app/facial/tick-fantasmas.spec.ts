/**
 * Varredura de fantasmas biométricos — o único ponto do sistema que APAGA
 * biometria de um aparelho sozinho, de hora em hora, sem ninguém pedir.
 *
 * Dois erros aqui são graves e simétricos:
 *   - varrer de menos → rosto excluído continua abrindo a porta;
 *   - varrer demais   → apaga quem não devia (morador legítimo, ou o usuário
 *     que o instalador criou no aparelho).
 *
 * Mocks, sem banco e sem aparelho.
 */
let FacialService: any;

describe('FacialService — varredura de fantasmas', () => {
  beforeAll(() => {
    jest.useFakeTimers(); // neutraliza os setInterval/setTimeout do construtor
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => jest.useRealTimers());

  const DEVICE = (fabricante: string) => ({
    id: 7,
    id_condominio: 1,
    nome: `Terminal ${fabricante}`,
    tipo: 'facial',
    fabricante,
    ativo: 1,
    ip: '10.0.0.9',
    porta: 80,
    api_user: 'admin',
    api_password: 'x',
  });

  function build(opts: {
    devices: any[];
    idsNoAparelho: string[];
    moradores?: string[];
    visitantes?: string[];
    prestadores?: string[];
    pessoas?: string[];
  }) {
    const prisma: any = {
      isConnected: true,
      // Sem credencial de PIN/QR gravada (Facial_Credenciais).
      facial_Credenciais: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), create: jest.fn(async (a: any) => a.data), update: jest.fn(async (a: any) => a.data), updateMany: jest.fn(async () => ({ count: 0 })) },
      facial_Devices: { findMany: jest.fn(async () => opts.devices) },
      moradores: {
        findMany: jest.fn(async () => (opts.moradores ?? []).map((face_id) => ({ face_id }))),
      },
      visitantes: {
        findMany: jest.fn(async () => (opts.visitantes ?? []).map((face_id) => ({ face_id }))),
      },
      prestadores_servico: {
        findMany: jest.fn(async () => (opts.prestadores ?? []).map((face_id) => ({ face_id }))),
      },
      pessoas: {
        findMany: jest.fn(async () => (opts.pessoas ?? []).map((face_id) => ({ face_id }))),
      },
    };
    const client: any = {
      listUserIds: jest.fn(async () => opts.idsNoAparelho),
      removeUsers: jest.fn(async () => undefined),
    };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const svc = new FacialService(
      prisma,
      client,
      { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn() } as any,
      auditoria as any,
      { shouldDebounce: jest.fn(() => false) } as any,
      { isOnline: jest.fn(() => true) } as any,
    );
    return { svc, prisma, client, auditoria };
  }

  // Chama o método privado: é agendado por timer, não exposto por rota.
  const varrer = (svc: any) => svc.tickFantasmas();

  it('remove o rosto que não está mais em nenhuma das três fontes', async () => {
    const { svc, client } = build({
      devices: [DEVICE('intelbras')],
      idsNoAparelho: ['morador_1', 'visitante_2', 'prestador_servico_3', 'morador_99'],
      moradores: ['morador_1'],
      visitantes: ['visitante_2'],
      prestadores: ['prestador_servico_3'],
    });

    await varrer(svc);

    expect(client.removeUsers).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7 }),
      ['morador_99'],
    );
  });

  // Sem a fonte de prestadores no cálculo, TODO funcionário legítimo seria
  // tratado como fantasma e apagado do aparelho.
  it('não apaga prestador legítimo', async () => {
    const { svc, client } = build({
      devices: [DEVICE('intelbras')],
      idsNoAparelho: ['prestador_servico_3'],
      prestadores: ['prestador_servico_3'],
    });

    await varrer(svc);

    expect(client.removeUsers).not.toHaveBeenCalled();
  });

  // Sem a fonte de pessoas no cálculo, TODO visitante migrado (Pessoas) seria
  // tratado como fantasma e apagado do aparelho ao virar a flag.
  it('não apaga pessoa cadastrada na tabela pessoas (migração pessoas/visitas)', async () => {
    const { svc, client } = build({
      devices: [DEVICE('intelbras')],
      idsNoAparelho: ['pessoa_42'],
      pessoas: ['pessoa_42'],
    });

    await varrer(svc);

    expect(client.removeUsers).not.toHaveBeenCalled();
  });

  // O motivo da varredura existir: o unsync do delete não alcançou o aparelho
  // (agente/terminal offline no instante da exclusão).
  it.each(['hikvision', 'control_id', 'dahua'])(
    'cobre a marca %s (rosto excluído pararia de abrir a porta)',
    async (fabricante) => {
      const { svc, client, prisma } = build({
        devices: [DEVICE(fabricante)],
        idsNoAparelho: ['morador_1', '4242'],
        moradores: ['morador_1'],
      });

      await varrer(svc);

      // A consulta precisa incluir a marca, senão o device nem é varrido.
      const where = prisma.facial_Devices.findMany.mock.calls[0][0].where;
      expect(where.fabricante.in).toContain(fabricante);
      expect(client.removeUsers).toHaveBeenCalledWith(expect.anything(), ['4242']);
    },
  );

  it('não varre marcas que não sabem listar pessoas', async () => {
    const { svc, prisma } = build({ devices: [], idsNoAparelho: [] });

    await varrer(svc);

    const where = prisma.facial_Devices.findMany.mock.calls[0][0].where;
    for (const semHttp of ['zkteco', 'topdata', 'henry']) {
      expect(where.fabricante.in).not.toContain(semHttp);
    }
  });

  it('não chama remoção quando não há fantasma', async () => {
    const { svc, client, auditoria } = build({
      devices: [DEVICE('hikvision')],
      idsNoAparelho: ['morador_1'],
      moradores: ['morador_1'],
    });

    await varrer(svc);

    expect(client.removeUsers).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  // Aparelho inalcançável no momento da varredura não pode derrubar a varredura
  // dos outros terminais do parque.
  it('falha em um device não impede a varredura do seguinte', async () => {
    const { svc, client } = build({
      devices: [{ ...DEVICE('hikvision'), id: 1 }, { ...DEVICE('intelbras'), id: 2 }],
      idsNoAparelho: ['morador_99'],
    });
    client.listUserIds
      .mockRejectedValueOnce(new Error('aparelho offline'))
      .mockResolvedValueOnce(['morador_99']);

    await varrer(svc);

    expect(client.removeUsers).toHaveBeenCalledTimes(1);
    expect(client.removeUsers).toHaveBeenCalledWith(
      expect.objectContaining({ id: 2 }),
      ['morador_99'],
    );
  });

  // Aparelho que devolve lista vazia (ou falhou por dentro) não pode ser lido
  // como "não há ninguém cadastrado" — não há o que varrer.
  it('lista vazia não dispara remoção', async () => {
    const { svc, client } = build({
      devices: [DEVICE('control_id')],
      idsNoAparelho: [],
      moradores: ['morador_1'],
    });

    await varrer(svc);

    expect(client.removeUsers).not.toHaveBeenCalled();
  });

  it('registra a remoção na auditoria', async () => {
    const { svc, auditoria } = build({
      devices: [DEVICE('hikvision')],
      idsNoAparelho: ['morador_99'],
    });

    await varrer(svc);

    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'FANTASMAS_REMOVIDOS',
        id_condominio: 1,
        detalhes: expect.objectContaining({ count: 1 }),
      }),
    );
  });

  // O status do portal precisa ser verdadeiro: terminal que não pôde ser
  // varrido não pode virar "Nada a remover hoje" só porque o tick rodou.
  describe('status da varredura por condomínio (getHealthSummary)', () => {
    async function resumo(svc: any, prisma: any, idCondominio: number) {
      prisma.auditLog = { findMany: jest.fn(async () => []) };
      jest.spyOn(svc, 'listDevices').mockResolvedValue([] as any);
      return (await svc.getHealthSummary(idCondominio)).fantasmas;
    }

    it('antes de qualquer varredura: sem data, zero varridos, sem falhas', async () => {
      const { svc, prisma } = build({ devices: [], idsNoAparelho: [] });
      const f = await resumo(svc, prisma, 1);
      expect(f.ultimaVarreduraEm).toBeNull();
      expect(f.terminaisVarridos).toBe(0);
      expect(f.terminaisComFalha).toEqual([]);
    });

    it('aparelho que lança em listUserIds vai para terminaisComFalha e não conta como varrido', async () => {
      const { svc, client, prisma } = build({
        devices: [{ ...DEVICE('intelbras'), id: 5, nome: 'Portaria' }],
        idsNoAparelho: [],
      });
      client.listUserIds.mockRejectedValueOnce(new Error('x'.repeat(500)));

      await varrer(svc);
      const f = await resumo(svc, prisma, 1);

      expect(f.terminaisVarridos).toBe(0);
      expect(f.terminaisComFalha).toHaveLength(1);
      expect(f.terminaisComFalha[0]).toEqual(expect.objectContaining({ id: 5, nome: 'Portaria' }));
      expect(f.terminaisComFalha[0].erro.length).toBe(200);
      expect(f.ultimaVarreduraEm).toBeInstanceOf(Date);
    });

    it('falha em removeUsers também é falha do terminal', async () => {
      const { svc, client, prisma } = build({
        devices: [DEVICE('intelbras')],
        idsNoAparelho: ['morador_99'],
      });
      client.removeUsers.mockRejectedValueOnce(new Error('recusou'));

      await varrer(svc);
      const f = await resumo(svc, prisma, 1);

      expect(f.terminaisVarridos).toBe(0);
      expect(f.terminaisComFalha[0].erro).toBe('recusou');
    });

    it('aparelho ok conta como varrido, inclusive com lista vazia ou sem fantasmas', async () => {
      const { svc, client, prisma } = build({
        devices: [
          { ...DEVICE('intelbras'), id: 1 },
          { ...DEVICE('hikvision'), id: 2 },
          { ...DEVICE('dahua'), id: 3 },
        ],
        idsNoAparelho: [],
        moradores: ['morador_1'],
      });
      client.listUserIds
        .mockResolvedValueOnce([]) // vazio
        .mockResolvedValueOnce(['morador_1']) // sem fantasma
        .mockResolvedValueOnce(['morador_1', 'morador_99']); // remove

      await varrer(svc);
      const f = await resumo(svc, prisma, 1);

      expect(f.terminaisVarridos).toBe(3);
      expect(f.terminaisComFalha).toEqual([]);
    });

    it('condomínios diferentes não se misturam', async () => {
      const { svc, client, prisma } = build({
        devices: [
          { ...DEVICE('intelbras'), id: 1, id_condominio: 1 },
          { ...DEVICE('intelbras'), id: 2, id_condominio: 2, nome: 'Garagem' },
        ],
        idsNoAparelho: [],
      });
      client.listUserIds
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('offline'));

      await varrer(svc);
      const c1 = await resumo(svc, prisma, 1);
      const c2 = await resumo(svc, prisma, 2);
      const c3 = await resumo(svc, prisma, 3);

      expect(c1.terminaisVarridos).toBe(1);
      expect(c1.terminaisComFalha).toEqual([]);
      expect(c2.terminaisVarridos).toBe(0);
      expect(c2.terminaisComFalha.map((t: any) => t.nome)).toEqual(['Garagem']);
      expect(c3.ultimaVarreduraEm).toBeNull();
    });

    it('condomínio que deixou de ter terminal listável perde o alerta antigo', async () => {
      const { svc, prisma, client } = build({
        devices: [{ ...DEVICE('intelbras'), id: 2, id_condominio: 2, nome: 'Garagem' }],
        idsNoAparelho: [],
      });
      client.listUserIds.mockRejectedValue(new Error('offline'));
      await varrer(svc);
      expect((await resumo(svc, prisma, 2)).terminaisComFalha).toHaveLength(1);

      // terminal removido/desativado: o findMany volta sem ele
      prisma.facial_Devices.findMany.mockResolvedValue([]);
      await varrer(svc);
      const f = await resumo(svc, prisma, 2);
      expect(f.terminaisComFalha).toEqual([]);
      expect(f.ultimaVarreduraEm).toBeNull();
    });
  });
});
