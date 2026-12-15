import { DashboardService } from './dashboard.service';

/**
 * Task 20 (varredura 30/11): o histórico do card de visitante no dashboard juntava os eventos com
 * `id_pessoa` igual ao id da Visita OU ao da Pessoa, sem olhar o espaço em que cada evento grava
 * o id. A Visita de A com o mesmo número da Pessoa de B (ou o contrário) trazia as passagens de B.
 */
describe('DashboardService — histórico do card sem eventos de terceiros (Task 20)', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  const ENTRADA_A = new Date('2026-11-30T13:52:00Z');

  function build(acessos: any[], visitas: any[], o: { ultimos?: any[]; pessoasInfo?: any[]; visitasInfo?: any[] } = {}) {
    const prisma: any = {
      isConnected: true,
      visitantes: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      visitas: {
        count: jest.fn(async () => 0),
        findMany: jest.fn(async ({ where }: any) =>
          where?.id?.in ? (o.visitasInfo ?? []).filter((x) => where.id.in.includes(x.id)) : visitas,
        ),
      },
      pessoas: {
        findMany: jest.fn(async ({ where }: any) => (o.pessoasInfo ?? []).filter((x) => !where?.id?.in || where.id.in.includes(x.id))),
      },
      prestadores_servico: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      ocorrencias: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      encomendas: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      comunicados: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 5) },
      moradores: { count: jest.fn(async () => 10), findMany: jest.fn(async () => []) },
      acessos_Facial: {
        // Histórico: desde as colunas tipadas (merge de origin/main 30/11) o `id_pessoa` legado vem
        // num ramo do OR (linhas sem coluna); estas linhas de teste são todas antigas.
        findMany: jest.fn(async ({ where }: any) => {
          const ids = where?.id_pessoa?.in ?? where?.OR?.find((c: any) => c?.id_pessoa?.in)?.id_pessoa?.in;
          return ids ? acessos.filter((a) => ids.includes(a.id_pessoa)) : (o.ultimos ?? []);
        }),
      },
      auditLog: { findMany: jest.fn(async () => []) },
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 5, nome: 'facial principal' }]) },
    };
    return new DashboardService(prisma);
  }

  const evento = (o: Record<string, any>) => ({
    id_condominio: 1,
    id_device: 5,
    tipo_dispositivo: 'facial',
    tipo_pessoa: 'visitante',
    confianca: 0.95,
    ...o,
  });

  it('Pessoa A id=64 (Visita 900) e Visita B id=64: o histórico do card de A não traz a passagem de B', async () => {
    const visitaA = {
      id: 900,
      is_prestador: 0,
      data_entrada: ENTRADA_A,
      data_saida: null,
      created_at: new Date('2026-11-30T12:00:00Z'),
      apartamento: { bloco: 'A', apto: '101' },
      criadoPor: { name: 'Morador' },
      pessoa: { id: 64, nome: 'Ana Visitante', doc_identificacao: null, foto_pessoa: null, foto_documento: null, tipo_pessoa: 'visitante' },
    };
    const acessos = [
      // B passou no facial: grava o id da Visita de B (64).
      evento({ id: 1, id_pessoa: 64, face_id: 'face-bruno', nome_pessoa: 'Bruno Terceiro', evento: 'entrada', timestamp: new Date('2026-11-30T12:00:00Z') }),
      // A: abertura pelo interfone (id da Pessoa 64) — é dela.
      evento({ id: 2, id_pessoa: 64, face_id: 'interfone:pedido:5', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', confianca: null, timestamp: ENTRADA_A }),
    ];
    const r = await build(acessos, [visitaA]).summary(1);
    const historicos = r.ultimosEventos
      .filter((e) => e.detalhes.nome === 'Ana Visitante')
      .flatMap((e) => e.detalhes.historicoAcessos ?? []);
    expect(historicos.length).toBeGreaterThan(0);
    expect(historicos.map((h) => h.timestamp)).not.toContain('2026-11-30T12:00:00.000Z');
  });

  it('card da visita (entrada pela portaria): o histórico não traz a passagem de B, e mantém a de A', async () => {
    const visitaA = {
      id: 900,
      is_prestador: 0,
      data_entrada: ENTRADA_A,
      data_saida: null,
      created_at: new Date('2026-11-30T12:00:00Z'),
      apartamento: { bloco: 'A', apto: '101' },
      criadoPor: { name: 'Morador' },
      pessoa: { id: 64, nome: 'Ana Visitante', doc_identificacao: null, foto_pessoa: null, foto_documento: null, tipo_pessoa: 'visitante' },
    };
    const acessos = [
      // B passou no facial: grava o id da Visita de B (64 = número da Pessoa A).
      evento({ id: 1, id_pessoa: 64, face_id: 'face-bruno', nome_pessoa: 'Bruno Terceiro', evento: 'entrada', timestamp: new Date('2026-11-30T12:00:00Z') }),
      // A saiu pelo facial antes (id da Visita de A).
      evento({ id: 3, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'saida', timestamp: new Date('2026-11-30T12:30:00Z') }),
    ];
    const r = await build(acessos, [visitaA]).summary(1);
    const card = r.ultimosEventos.find((e) => e.detalhes.nome === 'Ana Visitante' && e.tipo === 'Visitante')!;
    const ts = (card.detalhes.historicoAcessos ?? []).map((h) => h.timestamp);
    expect(ts).not.toContain('2026-11-30T12:00:00.000Z');
    expect(ts).toContain('2026-11-30T12:30:00.000Z');
  });

  it('revisão: card da abertura do interfone da Pessoa 64 com a Visita 64 de B → foto e documento não são de B', async () => {
    const abertura = evento({
      id: 70, id_pessoa: 64, face_id: 'interfone', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', confianca: null, timestamp: ENTRADA_A,
    });
    const r = await build([abertura], [], {
      ultimos: [abertura],
      pessoasInfo: [{ id: 64, foto_pessoa: 'ana.jpg', doc_identificacao: '52998224725', tipo_pessoa: 'visitante' }],
      visitasInfo: [{
        id: 64, apartamento: { bloco: 'B', apto: '202' },
        pessoa: { foto_pessoa: 'bruno.jpg', doc_identificacao: '11144477735', tipo_pessoa: 'visitante' },
      }],
    }).summary(1);
    const card = r.ultimosEventos.find((e) => e.tipo === 'Acesso Facial' && e.detalhes.id === 70)!;
    expect(card).toBeDefined();
    expect(JSON.stringify(card)).not.toContain('bruno.jpg');
    expect(JSON.stringify(card)).not.toContain('11144477735');
    expect(JSON.stringify(card)).not.toContain('77-35');
    expect(card.detalhes.blocoApto ?? '').not.toContain('202');
    expect(card.detalhes.fotoPessoa).toBe('ana.jpg');
  });
});
