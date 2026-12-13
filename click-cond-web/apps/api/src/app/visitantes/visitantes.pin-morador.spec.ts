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

  it('instrucao_pin (T9): por visita — o portão em conflito sai, uma leitura de credenciais para a lista', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    prisma.facial_Devices = {
      findMany: jest.fn().mockResolvedValue([
        { id: 5, nome: 'Portão', tipo: 'facial', fabricante: 'intelbras', qr_no_facial: null },
        { id: 6, nome: 'Garagem', tipo: 'facial', fabricante: 'control_id', qr_no_facial: 'le' },
      ]),
    };
    prisma.facial_Credenciais = {
      findMany: jest.fn().mockResolvedValue([
        { id: 1, id_visita: 70, id_device: 5, id_no_aparelho: '123456', status: 'conflito', erro: null },
        { id: 2, id_visita: 70, id_device: 6, id_no_aparelho: '123456', status: 'gravada', erro: null },
      ]),
    };
    // C1: o Agente Local do condomínio declarou `credencial_facial`.
    prisma.estado_Compartilhado = {
      findUnique: jest.fn(async ({ where }: any) => ({ chave: where.chave, valor: 'true', expira_em: new Date(Date.now() + 60_000), consumido_em: null })),
    };
    try {
      const result = await service.findAllMobile(1, 10, '', 0, 7, 'Morador');
      expect(result[0].instrucao_pin).toBe(
        'No facial do Garagem, toque no teclado e digite 123456. Ou mostre o QR do passe para a câmera do facial.',
      );
      expect(prisma.facial_Credenciais.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.facial_Credenciais.findMany.mock.calls[0][0].where).toEqual({ id_visita: { in: [70] } });
    } finally {
      delete prisma.facial_Devices;
      delete prisma.facial_Credenciais;
      delete prisma.estado_Compartilhado;
    }
  });

  it('instrucao_pin (I3/C1): portão com linha erro não é citado; agente sem credencial_facial não cita facial nenhum', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    prisma.facial_Devices = {
      findMany: jest.fn().mockResolvedValue([{ id: 6, nome: 'Garagem', tipo: 'facial', fabricante: 'control_id', qr_no_facial: 'le' }]),
    };
    let declara = 'true';
    prisma.estado_Compartilhado = {
      findUnique: jest.fn(async ({ where }: any) => ({ chave: where.chave, valor: declara, expira_em: new Date(Date.now() + 60_000), consumido_em: null })),
    };
    prisma.facial_Credenciais = {
      findMany: jest.fn().mockResolvedValue([{ id: 2, id_visita: 70, id_device: 6, id_no_aparelho: '123456', status: 'erro', erro: 'x' }]),
    };
    try {
      expect((await service.findAllMobile(1, 10, '', 0, 7, 'Morador'))[0].instrucao_pin).toBe('Digite no leitor do portão.');
      prisma.facial_Credenciais.findMany.mockResolvedValue([]);
      expect((await service.findAllMobile(1, 10, '', 0, 7, 'Morador'))[0].instrucao_pin).toBe(
        'No facial do Garagem, toque no teclado e digite 123456. Ou mostre o QR do passe para a câmera do facial.',
      );
      declara = 'false';
      expect((await service.findAllMobile(1, 10, '', 0, 7, 'Morador'))[0].instrucao_pin).toBe('Digite no leitor do portão.');
    } finally {
      delete prisma.facial_Devices;
      delete prisma.facial_Credenciais;
      delete prisma.estado_Compartilhado;
    }
  });
});
