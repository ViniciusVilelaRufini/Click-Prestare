import { DashboardService } from './dashboard.service';

/**
 * Revisão final (W1/A1): os cards do painel (entrada, saída e Acesso Facial)
 * mandavam `doc_identificacao` inteiro. O CPF completo só sai pelas rotas
 * auditadas de revelar documento — aqui vai sempre mascarado, para qualquer papel.
 */
describe('Dashboard — documento sempre mascarado nos cards', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  const CPF = '52998224725';

  function build(o: { ultimos?: any[]; pessoasInfo?: any[] } = {}) {
    const comum = {
      is_prestador: 0,
      data_entrada: new Date('2026-01-01T10:00:00Z'),
      data_saida: new Date('2026-01-01T12:00:00Z'),
      created_at: new Date('2026-01-01T09:00:00Z'),
      apartamento: { bloco: 'A', apto: '101' },
      criadoPor: { name: 'Morador Teste' },
    };
    const visitanteLegado = { ...comum, id: 1, nome: 'Carlos Visitante', doc_identificacao: CPF, foto_pessoa: null, foto_documento: null };
    const visitaMigrada = {
      ...comum, id: 501,
      pessoa: { id: 800, nome: 'Carlos Visitante', doc_identificacao: CPF, foto_pessoa: null, foto_documento: null, tipo_pessoa: 'visitante' },
    };
    const prisma: any = {
      isConnected: true,
      visitantes: { count: jest.fn(async () => 1), findMany: jest.fn(async () => [visitanteLegado]) },
      visitas: { count: jest.fn(async () => 1), findMany: jest.fn(async ({ where }: any) => (where?.id?.in ? [] : [visitaMigrada])) },
      pessoas: {
        findMany: jest.fn(async ({ where }: any) => (o.pessoasInfo ?? []).filter((x) => !where?.id?.in || where.id.in.includes(x.id))),
      },
      prestadores_servico: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      ocorrencias: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      encomendas: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      comunicados: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 5) },
      moradores: { count: jest.fn(async () => 10), findMany: jest.fn(async () => []) },
      acessos_Facial: { findMany: jest.fn(async ({ where }: any) => (where?.id_pessoa?.in ? [] : (o.ultimos ?? []))) },
      auditLog: { findMany: jest.fn(async () => []) },
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 5, nome: 'facial principal' }]) },
    };
    return new DashboardService(prisma);
  }

  describe.each([
    ['legado', 'false'],
    ['migrado', 'true'],
  ])('caminho %s', (_nome, flag) => {
    it.each([
      ['porteiro', false],
      ['síndico', true],
    ])('%s: entrada e saída com o CPF mascarado', async (_papel, sindico) => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = flag;
      const r = await build().summary(1, { incluirFotoDocumento: sindico as boolean });
      const eventos = r.ultimosEventos.filter((e: any) => e.detalhes.nome === 'Carlos Visitante');
      expect(eventos.length).toBeGreaterThanOrEqual(2);
      for (const ev of eventos) expect(ev.detalhes.documento).toBe('***.***.*47-25');
      expect(JSON.stringify(r)).not.toContain(CPF);
    });
  });

  it('card Acesso Facial: CPF mascarado', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const abertura = {
      id: 70, id_condominio: 1, id_device: 5, tipo_dispositivo: 'facial', tipo_pessoa: 'visitante', confianca: null,
      id_pessoa: 64, face_id: 'interfone', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', timestamp: new Date('2026-11-30T13:52:00Z'),
    };
    const r = await build({
      ultimos: [abertura],
      pessoasInfo: [{ id: 64, foto_pessoa: null, doc_identificacao: CPF, tipo_pessoa: 'visitante' }],
    }).summary(1);
    const card = r.ultimosEventos.find((e: any) => e.tipo === 'Acesso Facial' && e.detalhes.id === 70)!;
    expect(card).toBeDefined();
    expect(card.detalhes.documento).toBe('***.***.*47-25');
    expect(JSON.stringify(r)).not.toContain(CPF);
  });
});
