import { VisitantesService } from './visitantes.service';

describe('VisitantesService.findAllMobile — PIN por vínculo residencial', () => {
  let service: VisitantesService;
  let vinculos: Array<{ id_apto: number }>;

  const prisma: any = {
    visitantes: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 70,
          id_condominio: 1,
          id_apartamento: 10,
          nome: 'Visitante autorizado',
          codigo_acesso: '123456',
          data_saida: null,
          apartamento: { bloco: 'A', apto: '10' },
          condominio: { nome: 'Condomínio Solar' },
        },
      ]),
    },
    visitas: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 70,
          id_condominio: 1,
          id_apartamento: 10,
          codigo_acesso: '123456',
          data_saida: null,
          pessoa: { nome: 'Visitante autorizado' },
          apartamento: { bloco: 'A', apto: '10' },
          condominio: { nome: 'Condominio Solar' },
        },
      ]),
    },
    apartamentos_Users: {
      findMany: jest.fn(() => Promise.resolve(vinculos)),
    },
    isConnected: true,
  };

  const noop: any = {
    registrar: jest.fn(),
    emit: jest.fn(),
    syncVisitante: jest.fn(),
    unsyncVisitante: jest.fn(),
    syncPessoa: jest.fn(),
    isDataUrl: () => false,
    uploadDataUrl: jest.fn(),
    assertEntidade: jest.fn(),
  };

  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    vinculos = [{ id_apto: 10 }];
    jest.clearAllMocks();
    service = new VisitantesService(prisma, noop, noop, noop, noop, noop, noop, undefined as any);
  });

  it('retorna o PIN ao morador vinculado ao apartamento da visita', async () => {
    const result = await service.findAllMobile(1, 10, '', 0, 7, 'Morador');

    expect(result[0].codigo_acesso).toBe('123456');
  });

  it.each(['false', 'true'])(
    'não retorna o PIN a conta sem vínculo no fluxo %s',
    async (migrationEnabled) => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = migrationEnabled;
      vinculos = [{ id_apto: 102 }];

      const result = await service.findAllMobile(1, undefined, '', 0, 8, 'Morador');

      expect(result[0].codigo_acesso).toBeNull();
    },
  );

  it.each([
    ['false', 'legado'],
    ['true', 'Pessoas/Visitas'],
  ])(
    'retorna o PIN ao Sindico vinculado no fluxo %s (%s)',
    async (migrationEnabled) => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = migrationEnabled;

      const result = await service.findAllMobile(1, 10, '', 0, 7, 'Sindico');

      expect(result[0].codigo_acesso).toBe('123456');
    },
  );

  it.each(['false', 'true'])(
    'não retorna o PIN de visita encerrada no fluxo %s',
    async (migrationEnabled) => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = migrationEnabled;
      const visitaEncerrada = {
        id: 70,
        id_condominio: 1,
        id_apartamento: 10,
        nome: 'Visitante encerrado',
        codigo_acesso: '123456',
        data_saida: new Date('2026-09-22T15:00:00Z'),
        pessoa: { nome: 'Visitante encerrado' },
        apartamento: { bloco: 'A', apto: '10' },
        condominio: { nome: 'Condominio Solar' },
      };
      const findMany = migrationEnabled === 'true'
        ? prisma.visitas.findMany
        : prisma.visitantes.findMany;
      findMany.mockResolvedValueOnce([visitaEncerrada]);

      const result = await service.findAllMobile(1, 10, '', 0, 7, 'Morador');

      expect(result[0].codigo_acesso).toBeNull();
    },
  );
  // Rodada de correções 30/11 (I2): "Esta semana"/"Sempre que vier" sai e continua liberada com o
  // mesmo PIN; o app segue mostrando o PIN (ele vale na volta). Encerrada e não liberada, não.
  it('Pessoas/Visitas: visita que saiu mas segue liberada com término futuro mostra o PIN', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const base = {
      id: 70,
      id_condominio: 1,
      id_apartamento: 10,
      codigo_acesso: '123456',
      data_saida: new Date(Date.now() - 3_600_000),
      pessoa: { nome: 'Visitante da semana' },
      apartamento: { bloco: 'A', apto: '10' },
      condominio: { nome: 'Condominio Solar' },
    };
    prisma.visitas.findMany.mockResolvedValueOnce([{ ...base, liberado: 1, data_hora_termino: new Date(Date.now() + 6 * 86_400_000) }]);
    const semana = await service.findAllMobile(1, 10, '', 0, 7, 'Morador');
    expect(semana[0]).toMatchObject({ codigo_acesso: '123456', temPinAtivo: true });

    prisma.visitas.findMany.mockResolvedValueOnce([{ ...base, liberado: 0, data_hora_termino: new Date(Date.now() + 6 * 86_400_000) }]);
    const revogada = await service.findAllMobile(1, 10, '', 0, 7, 'Morador');
    expect(revogada[0]).toMatchObject({ codigo_acesso: null, temPinAtivo: false });

    prisma.visitas.findMany.mockResolvedValueOnce([{ ...base, liberado: 1, data_hora_termino: new Date(Date.now() - 60_000) }]);
    const vencida = await service.findAllMobile(1, 10, '', 0, 7, 'Morador');
    expect(vencida[0]).toMatchObject({ codigo_acesso: null, temPinAtivo: false });
  });
});
