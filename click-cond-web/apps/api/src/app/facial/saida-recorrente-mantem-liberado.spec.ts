/**
 * Visitante recorrente (dias da semana) perdia o acesso na 1ª saída pelo
 * terminal: o webhook de saída zerava `liberado` de todo não-prestador sem
 * vaga, e o rosto saía do aparelho. Decisão: visita com `dias_semana` mantém
 * `liberado` na saída, como o prestador (mesma regra do check-out manual).
 */
let FacialService: any;

describe('FacialService — saída do visitante recorrente mantém a liberação', () => {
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
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });

  const DEVICE_TAG = {
    id: 1, id_condominio: 1, tipo: 'tag_reader', sentido: 'saida', ativo: 1,
    confianca_minima: 0, nome: 'Leitor Tag', webhook_token: 'tok-tag',
  };

  const DEVICE_QR = { ...DEVICE_TAG, id: 2, tipo: 'qrcode_reader', nome: 'Leitor PIN', webhook_token: 'tok-qr' };

  function montar(
    diasSemana: string | null,
    termino: Date | null = new Date(Date.now() + 30 * 24 * 3_600_000),
    o: { device?: any; codigo?: string | null; prestador?: boolean; inicio?: Date } = {},
  ) {
    const agora = Date.now();
    const visitaDentro = {
      id: 802, id_pessoa: 55, id_condominio: 1, id_apartamento: 101, is_prestador: o.prestador ? 1 : 0,
      liberado: 1, bloqueado: 0, tag_rfid: 'TAG-REC', codigo_acesso: o.codigo ?? null,
      data_hora_inicio: o.inicio ?? new Date(agora - 3_600_000), data_hora_termino: termino,
      data_entrada: new Date(agora - 1_800_000), data_saida: null, dias_semana: diasSemana,
      pessoa: { id: 55, nome: 'Fulano Recorrente', bloqueado: 0 },
    };
    const pessoa = { id: 55, nome: 'Fulano Recorrente', bloqueado: 0, tipo_pessoa: 'visitante', visitas: [visitaDentro] };
    const prisma: any = {
      isConnected: true,
      facial_Devices: { findFirst: jest.fn(async () => o.device ?? DEVICE_TAG), findMany: jest.fn(async () => []) },
      moradores: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
      tags: { findMany: jest.fn(async () => []) },
      visitantes: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      visitas: {
        findMany: jest.fn(async () => [visitaDentro]),
        findFirst: jest.fn(async () => null),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      pessoas: {
        findUnique: jest.fn(async ({ where, include }: any) =>
          where.id !== 55 ? null : include?.visitas ? pessoa : { ...pessoa, visitas: undefined },
        ),
      },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      acessos_Facial: { create: jest.fn(async () => ({ id: 1 })), findFirst: jest.fn(async () => null) },
      vagas: { count: jest.fn(async () => 0) },
      users: { findMany: jest.fn(async () => []) },
    };
    const accessState: any = {
      shouldDebounce: jest.fn(() => false),
      checkAntiPassback: jest.fn(() => ({ ok: true })),
      hasPresenca: jest.fn(() => false),
      setPresenca: jest.fn(),
    };
    const svc = new FacialService(
      prisma, {} as any, { sendPushNotification: jest.fn() } as any, { consumeForDevice: jest.fn(() => null) } as any,
      { registrar: jest.fn() } as any, accessState, {} as any,
    );
    return { svc, prisma };
  }

  const saida = { event: 'saida', external_id: 'TAG-REC', timestamp: new Date().toISOString() };

  it('com dias da semana e término futuro: sai e continua liberado', async () => {
    const { svc, prisma } = montar('seg,ter,qua,qui,sex,sab,dom');
    await svc.processWebhook('tok-tag', { ...saida, timestamp: new Date().toISOString() });
    const chamada = prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802);
    expect(chamada[0].data.liberado).toBe(1);
  });

  it('com dias da semana mas SEM término: perde a liberação (não vira acesso permanente)', async () => {
    const { svc, prisma } = montar('seg,ter,qua,qui,sex,sab,dom', null);
    await svc.processWebhook('tok-tag', { ...saida, timestamp: new Date().toISOString() });
    const chamada = prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802);
    expect(chamada[0].data.liberado).toBe(0);
  });

  // Rodada de correções 30/11 (I2): "Esta semana"/"Sempre que vier" — o PIN enviado vale na volta.
  it('leitor de PIN: liberada na saída com término futuro mantém o PIN; avulso e sem término perdem', async () => {
    const pin = { event: 'saida', external_id: '123456', timestamp: new Date().toISOString() };
    const mantem = montar('dom,seg,ter,qua,qui,sex,sab', undefined, { device: DEVICE_QR, codigo: '123456' });
    await mantem.svc.processWebhook('tok-qr', { ...pin, timestamp: new Date().toISOString() });
    const dMantem = mantem.prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802)[0].data;
    expect(dMantem).toMatchObject({ liberado: 1, data_saida: expect.any(Date) });
    expect('codigo_acesso' in dMantem).toBe(false);

    for (const [dias, termino] of [[null, undefined], ['dom,seg,ter,qua,qui,sex,sab', null]] as const) {
      const m = montar(dias, termino, { device: DEVICE_QR, codigo: '123456' });
      await m.svc.processWebhook('tok-qr', { ...pin, timestamp: new Date().toISOString() });
      const d = m.prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802)[0].data;
      expect([dias, termino, d.liberado, d.codigo_acesso]).toEqual([dias, termino, 0, null]);
    }
  });

  // Produção 11/12 22:01: janela de 4 h que atravessa a meia-noite (22:01 → 02:01) é de UM dia
  // (ehJanelaRecorrente: só > 24 h é recorrente) — na saída perde a liberação e o PIN.
  it('janela de 4 h atravessando a meia-noite: visitante com dias e prestador perdem liberação e PIN', async () => {
    const inicio = new Date(Date.now() - 7 * 60_000);
    const termino = new Date(inicio.getTime() + 4 * 3_600_000);
    const pin = { event: 'saida', external_id: '123456', timestamp: new Date().toISOString() };
    for (const [dias, prestador] of [['sex', false], [null, true]] as const) {
      const m = montar(dias, termino, { device: DEVICE_QR, codigo: '123456', prestador, inicio });
      await m.svc.processWebhook('tok-qr', { ...pin, timestamp: new Date().toISOString() });
      const d = m.prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802)[0].data;
      expect([dias, prestador, d.liberado, d.codigo_acesso]).toEqual([dias, prestador, 0, null]);
    }
  });

  it('prestador com janela de semana (> 24 h): sai e continua liberado', async () => {
    const { svc, prisma } = montar(null, new Date(Date.now() + 7 * 24 * 3_600_000), { prestador: true });
    await svc.processWebhook('tok-tag', { ...saida, timestamp: new Date().toISOString() });
    const chamada = prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802);
    expect(chamada[0].data.liberado).toBe(1);
  });

  it('avulso: sai e perde a liberação', async () => {
    const { svc, prisma } = montar(null);
    await svc.processWebhook('tok-tag', { ...saida, timestamp: new Date().toISOString() });
    const chamada = prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0].where?.id === 802);
    expect(chamada[0].data.liberado).toBe(0);
  });
});
