import { DashboardService } from './dashboard.service';

/**
 * `summary()` conta visitantes ainda no condomínio e lista as 15
 * entradas/saídas mais recentes. Task "Lote C": essas três leituras migram
 * para `Visitas`/`Pessoas` sob a flag, achatando `pessoa` de volta pro
 * formato que o resto do método (nome/doc/foto na raiz) já espera.
 */
describe('DashboardService — summary() (Pessoas/Visitas)', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];

  afterEach(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  function build() {
    const visitanteLegado = {
      id: 1,
      nome: 'Carlos Visitante',
      doc_identificacao: '999',
      foto_pessoa: 'foto.jpg',
      foto_documento: null,
      is_prestador: 0,
      data_entrada: new Date('2026-01-01T10:00:00Z'),
      data_saida: null,
      created_at: new Date('2026-01-01T09:00:00Z'),
      apartamento: { bloco: 'A', apto: '101' },
      criadoPor: { name: 'Morador Teste' },
    };
    const visitaMigrada = {
      id: 501,
      // Visitas antigas podem conservar a classificação de quando a pessoa
      // era prestador. O dashboard deve respeitar o tipo atual da Pessoa.
      is_prestador: 1,
      data_entrada: new Date('2026-01-01T10:00:00Z'),
      data_saida: null,
      created_at: new Date('2026-01-01T09:00:00Z'),
      apartamento: { bloco: 'A', apto: '101' },
      criadoPor: { name: 'Morador Teste' },
      pessoa: {
        id: 800,
        nome: 'Carlos Visitante',
        doc_identificacao: '999',
        foto_pessoa: 'foto.jpg',
        foto_documento: null,
        tipo_pessoa: 'visitante',
      },
    };

    const prisma: any = {
      isConnected: true,
      visitantes: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [visitanteLegado]),
      },
      visitas: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [visitaMigrada]),
      },
      pessoas: {
        findMany: jest.fn(async () => []),
      },
      prestadores_servico: { count: jest.fn(async () => 0) },
      ocorrencias: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      encomendas: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      comunicados: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 5) },
      moradores: { count: jest.fn(async () => 10) },
      acessos_Facial: { findMany: jest.fn(async () => []) },
      auditLog: { findMany: jest.fn(async () => []) },
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => []) },
    };
    const svc = new DashboardService(prisma);
    return { svc, prisma, visitanteLegado, visitaMigrada };
  }

  it('flag OFF: conta e lista contra Visitantes, nunca toca Visitas', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const { svc, prisma } = build();
    const r = await svc.summary(1);
    expect(r.visitantesAtivos).toBe(1);
    expect(prisma.visitantes.findMany).toHaveBeenCalled();
    expect(prisma.visitas.count).not.toHaveBeenCalled();
    expect(prisma.visitas.findMany).not.toHaveBeenCalled();

    const entrada = r.ultimosEventos.find((e) => e.detalhes.nome === 'Carlos Visitante');
    expect(entrada).toBeDefined();
    expect(entrada!.detalhes.documento).toBe('***'); // mascarado (W1)
  });

  it('flag ON: conta e lista contra Visitas+Pessoa, nunca toca Visitantes, e achata nome/doc corretamente', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();
    const r = await svc.summary(1);
    expect(r.visitantesAtivos).toBe(1);
    expect(prisma.visitas.findMany).toHaveBeenCalled();
    expect(prisma.visitantes.count).not.toHaveBeenCalled();
    expect(prisma.visitantes.findMany).not.toHaveBeenCalled();
    // Conta PESSOAS dentro (B9), com o tipo atual da Pessoa.
    expect(prisma.visitas.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ pessoa: { tipo_pessoa: 'visitante' }, data_saida: null }),
      distinct: ['id_pessoa'],
    }));

    const entrada = r.ultimosEventos.find((e) => e.detalhes.nome === 'Carlos Visitante');
    expect(entrada).toBeDefined();
    expect(entrada!.detalhes.documento).toBe('***'); // mascarado (W1)
    expect(entrada!.detalhes.blocoApto).toContain('101');
  });

  it('flag ON: dedup encontra o evento facial gravado com id de Pessoa e não duplica a entrada no feed', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();

    const dataEntrada = new Date('2026-01-01T10:00:00Z');
    // Evento facial gravado com id_pessoa = Pessoa.id (800), NÃO o
    // Visita.id (501) da mesma visita — a ambiguidade documentada no
    // código. Usado nas duas consultas de Acessos_Facial que o método faz
    // (lista recente e histórico por visitante).
    prisma.acessos_Facial.findMany = jest.fn(async () => [
      {
        id: 900, id_condominio: 1, timestamp: dataEntrada, nome_pessoa: 'Carlos Visitante',
        tipo_pessoa: 'visitante', tipo_dispositivo: 'facial', evento: 'entrada',
        confianca: 0.95, id_device: 5, id_pessoa: 800,
      },
    ]);

    const r = await svc.summary(1);

    // Sem o merge dos dois espaços de id, este evento apareceria duas
    // vezes: uma como "Acesso Facial" (id_pessoa=800) e outra como entrada
    // "PIN / Manual" (a versão vinda de Visitas, id=501, não deduplicada).
    const doCarlos = r.ultimosEventos.filter((e) => e.detalhes.nome === 'Carlos Visitante');
    expect(doCarlos).toHaveLength(1);
    expect(doCarlos[0].tipo).toBe('Acesso Facial');
    expect(doCarlos[0].detalhes.metodoLiberacao).toBe('facial');
  });

  it('mostra visitante recorrente como visitante no dashboard, mesmo se o evento facial antigo gravou prestador', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();
    prisma.acessos_Facial.findMany = jest.fn(async () => [{
      id: 902, id_condominio: 1, timestamp: new Date('2026-01-01T11:00:00Z'),
      nome_pessoa: 'Carlos Visitante', tipo_pessoa: 'prestador', tipo_dispositivo: 'facial',
      // A passagem grava o id da Visita (501), cuja Pessoa hoje é visitante.
      evento: 'entrada', confianca: 0.9, id_device: 5, id_pessoa: 501,
    }]);
    prisma.pessoas.findMany = jest.fn(async () => [{
      id: 800, foto_pessoa: 'foto.jpg', doc_identificacao: '999', tipo_pessoa: 'visitante',
    }]);

    const resumo = await svc.summary(1);
    const evento = resumo.ultimosEventos.find((e) => e.tipo === 'Acesso Facial');

    expect(evento?.detalhes.tipoPessoa).toBe('visitante');
  });

  it('flag ON: enriquecimento de nome/foto/apto do card "Acesso Facial" resolve corretamente quando id_pessoa é um id de Visita', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma, visitaMigrada } = build();

    // Evento facial gravado com id_pessoa = Visita.id (501), o outro
    // espaço possível. `visitantes` (legado) não deve ser consultado; a
    // resolução usa pessoas+visitas.
    prisma.acessos_Facial.findMany = jest.fn(async () => [
      {
        id: 901, id_condominio: 1, timestamp: new Date('2026-01-01T11:00:00Z'),
        nome_pessoa: 'Carlos Visitante', tipo_pessoa: 'visitante', tipo_dispositivo: 'facial',
        evento: 'entrada', confianca: 0.9, id_device: 5, id_pessoa: 501,
      },
    ]);
    prisma.pessoas = { findMany: jest.fn(async () => []) };
    prisma.visitas.findMany = jest.fn(async ({ where }: any) => {
      if (where?.id?.in) {
        // chamada de resolverInfoVisitantesPorIdAcessoFacial
        return where.id.in.includes(501)
          ? [{ id: 501, apartamento: { bloco: 'A', apto: '101' }, pessoa: { foto_pessoa: 'foto.jpg', doc_identificacao: '999' } }]
          : [];
      }
      return [visitaMigrada];
    });

    const r = await svc.summary(1);
    const card = r.ultimosEventos.find((e) => e.tipo === 'Acesso Facial');
    expect(card).toBeDefined();
    expect(card!.detalhes.documento).toBe('***'); // mascarado (W1)
    expect(card!.detalhes.blocoApto).toContain('101');
    expect(prisma.visitantes.findMany).not.toHaveBeenCalled();
  });

  it('flag OFF: foto/doc/apto do card "Acesso Facial" são buscados só em Visitantes do condomínio do painel', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const { svc, prisma } = build();
    prisma.acessos_Facial.findMany = jest.fn(async () => [{
      id: 903, id_condominio: 7, timestamp: new Date('2026-01-01T11:00:00Z'),
      nome_pessoa: 'Carlos Visitante', tipo_pessoa: 'visitante', tipo_dispositivo: 'facial',
      evento: 'entrada', confianca: 0.9, id_device: 5, id_pessoa: 1,
    }]);
    await svc.summary(7);
    const hidratacao = prisma.visitantes.findMany.mock.calls.find(([a]: any) => a?.where?.id?.in);
    expect(hidratacao).toBeDefined();
    expect(hidratacao[0].where).toEqual({ id: { in: [1] }, id_condominio: 7 });
  });

  it('histórico facial dos visitantes do painel é consultado só no condomínio do painel', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc, prisma } = build();
    await svc.summary(1);
    const chamada = prisma.acessos_Facial.findMany.mock.calls.find(([a]: any) => a?.where?.OR);
    expect(chamada).toBeDefined();
    expect(chamada[0].where.id_condominio).toBe(1);
  });

  describe('B9 — "Visitantes no condomínio" conta pessoas, como a tela de Visitantes', () => {
    it('flag ON: a mesma pessoa com duas visitas abertas conta 1', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma, visitaMigrada } = build();
      prisma.visitas.findMany = jest.fn(async (args: any) =>
        // Como o banco: com distinct id_pessoa, uma linha por pessoa.
        args?.distinct ? [{ id_pessoa: 800 }] : [visitaMigrada, { ...visitaMigrada, id: 502 }],
      );
      // Contar visitas (o código antigo) daria 2: as duas abertas.
      prisma.visitas.count = jest.fn(async () => 2);
      const r = await svc.summary(1);
      expect(r.visitantesAtivos).toBe(1);
    });

    it('flag OFF: agrupa pelo documento (ou nome) da pessoa, como a lista', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
      const { svc, prisma, visitanteLegado } = build();
      prisma.visitantes.findMany = jest.fn(async () => [
        visitanteLegado,
        { ...visitanteLegado, id: 2, apartamento: { bloco: 'B', apto: '202' } },
        { ...visitanteLegado, id: 3, doc_identificacao: null, nome: 'Ana Sem Doc' },
        { ...visitanteLegado, id: 4, doc_identificacao: '  ', nome: 'ana sem doc ' },
      ]);
      const r = await svc.summary(1);
      expect(r.visitantesAtivos).toBe(2);
    });
  });
});
