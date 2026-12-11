/**
 * F10 (11/12) — leitor de tag/QR/LPR não aceita identidade por prefixo (`morador_N`,
 * `pessoa_N`, `visitante_N`, `funcionario_N`) vinda em `person_id`/`external_id`: quem
 * tem o webhook_token de um leitor barato varria `n` e abria como o morador. Só a
 * credencial lida (tag, QR, placa) identifica. O facial segue aceitando o id do aparelho.
 */
let FacialService: any;

describe('F10 — leitor de credencial ignora identidade por prefixo', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeAll(() => {
    jest.useFakeTimers();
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

  function buildService(prisma: any) {
    const accessState: any = {
      shouldDebounce: jest.fn(() => false),
      checkAntiPassback: jest.fn(() => ({ ok: true })),
      hasPresenca: jest.fn(() => false),
      setPresenca: jest.fn(),
    };
    const svc = new FacialService(
      prisma,
      {} as any, // client (device)
      { sendPushNotification: jest.fn() } as any, // notifications
      { consumeForDevice: jest.fn(() => null) } as any, // enrollSessions
      { registrar: jest.fn() } as any, // auditoria
      accessState,
      {} as any, // agent
    );
    return { svc, accessState };
  }

  function buildPrisma(opts: { pessoa?: any } = {}) {
    const visitantesDelegate = jest.fn(); // NUNCA deve ser chamado com a flag ON

    const prisma: any = {
      isConnected: true,
      facial_Devices: {
        findFirst: jest.fn(),
        findMany: jest.fn(async () => []),
      },
      moradores: {
        findFirst: jest.fn(async () => null),
        findUnique: jest.fn(async () => null),
      },
      visitantes: {
        findUnique: visitantesDelegate,
        findFirst: visitantesDelegate,
        findMany: visitantesDelegate,
        update: visitantesDelegate,
        updateMany: visitantesDelegate,
      },
      visitas: {
        findMany: jest.fn(async () => []),
        findFirst: jest.fn(async () => null), // alternância "auto" (Location B) — sem visita ativa
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      pessoas: {
        findUnique: jest.fn(async ({ where, include }: any) => {
          if (!opts.pessoa || where.id !== opts.pessoa.id) return null;
          return include?.visitas ? opts.pessoa : { ...opts.pessoa, visitas: undefined };
        }),
        // Usado pela resolução do external_id `pessoa_X` no webhook (C5:
        // findFirst com id_condominio, em vez de findUnique só por id).
        findFirst: jest.fn(async ({ where, include }: any) => {
          if (!opts.pessoa || where.id !== opts.pessoa.id) return null;
          return include?.visitas ? opts.pessoa : { ...opts.pessoa, visitas: undefined };
        }),
      },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      acessos_Facial: {
        create: jest.fn(async () => ({ id: 1 })),
        findFirst: jest.fn(async () => null),
      },
      vagas: { count: jest.fn(async () => 0) },
      users: { findMany: jest.fn(async () => []) },
    };
    return { prisma, visitantesDelegate };
  }

  const DEVICE_TAG = {
    id: 9, id_condominio: 1, tipo: 'tag_reader', sentido: 'entrada', ativo: 1,
    confianca_minima: 0, nome: 'Leitor de tag', webhook_token: 'tok-tag',
  };

  it.each([
    ['person_id', 'morador_12'],
    ['person_id', 'pessoa_77'],
  ])('tag_reader com %s=%s não resolve a pessoa pelo prefixo', async (campo, valor) => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { prisma } = buildPrisma({ pessoa: { id: 77, nome: 'P', tipo_pessoa: 'visitante', face_id: 'f', bloqueado: 0, visitas: [] } });
    prisma.facial_Devices.findFirst.mockResolvedValue(DEVICE_TAG);
    prisma.moradores.findFirst.mockImplementation(async ({ where }: any) =>
      where?.id === 12 ? { id: 12, nome: 'Morador', id_condominio: 1, face_id: 'morador_12' } : null,
    );
    const { svc } = buildService(prisma);
    await svc
      .processWebhook('tok-tag', { event: 'access', [campo]: valor, timestamp: new Date().toISOString() })
      .catch(() => undefined);
    const porId = (fn: jest.Mock) => fn.mock.calls.some(([a]: any[]) => a?.where?.id === 12 || a?.where?.id === 77);
    expect(porId(prisma.moradores.findFirst)).toBe(false);
    expect(porId(prisma.pessoas.findFirst)).toBe(false);
    const criados = prisma.acessos_Facial.create.mock.calls.map(([a]: any[]) => a.data);
    expect(criados.every((d: any) => d.evento === 'negado' && !d.id_morador && !d.id_pessoa)).toBe(true);
  });
});
