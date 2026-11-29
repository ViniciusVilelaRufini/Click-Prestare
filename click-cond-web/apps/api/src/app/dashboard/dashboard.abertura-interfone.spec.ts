import { DashboardService } from './dashboard.service';

/**
 * Bancada 29/11 (chamada 43): o portão aberto pela autorização do morador (evento `acionado_auto`
 * do interfone) aparecia no card como ENTRADA com status "ACESSO NEGADO", subtítulo "Reconhecido
 * pelo terminal facial" e "Liberado por: facial principal".
 */
describe('DashboardService — abertura do portão pelo interfone', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  const QUANDO = new Date('2026-11-29T12:36:10Z');

  function build(acessos: any[], o: { visitas?: any[]; pessoas?: any[]; pedidos?: any[] | null } = {}) {
    const prisma: any = {
      isConnected: true,
      visitantes: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      visitas: {
        count: jest.fn(async () => 0),
        findMany: jest.fn(async ({ where }: any) => (where?.id?.in ? [] : (o.visitas ?? []))),
      },
      pessoas: { findMany: jest.fn(async ({ where }: any) => (o.pessoas ?? []).filter((p) => !where?.id?.in || where.id.in.includes(p.id))) },
      prestadores_servico: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      ocorrencias: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      encomendas: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      comunicados: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 5) },
      moradores: { count: jest.fn(async () => 10), findMany: jest.fn(async () => []) },
      acessos_Facial: { findMany: jest.fn(async ({ where }: any) => (where?.id_pessoa?.in ? acessos.filter((a) => where.id_pessoa.in.includes(a.id_pessoa)) : acessos)) },
      auditLog: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 5, nome: 'facial principal' }]) },
    };
    if (o.pedidos !== null) {
      prisma.interfone_Pedidos = { findMany: jest.fn(async ({ where }: any) => (o.pedidos ?? []).filter((p) => where.id.in.includes(p.id))) };
    }
    return { svc: new DashboardService(prisma), prisma };
  }

  const evento = (o: Record<string, any> = {}) => ({
    id: 60,
    id_condominio: 1,
    id_device: 5,
    tipo_dispositivo: 'facial',
    face_id: 'interfone',
    tipo_pessoa: 'visitante',
    id_pessoa: null,
    nome_pessoa: 'Interfone Bloco A · Apto 106',
    evento: 'acionado_auto',
    confianca: null,
    timestamp: QUANDO,
    ...o,
  });

  it('sem pedido (porteiro/central abrindo direto): nome de sempre, status "Portão aberto", sem "Reconhecido"', async () => {
    const { svc } = build([evento()]);
    const r = await svc.summary(1);
    const card = r.ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.direcao).toBe('entrada');
    expect(card.detalhes).toMatchObject({
      nome: 'Interfone Bloco A · Apto 106',
      status: 'Portão aberto',
      reconhecimentoLabel: 'Aberto pelo interfone',
      dataEntrada: QUANDO.toISOString(),
    });
  });

  it('pelo pedido: o visitante, "Entrada liberada" e "Liberado por" = o morador pela portaria virtual', async () => {
    const { svc, prisma } = build(
      [evento({ face_id: 'interfone:pedido:5', nome_pessoa: 'Carlos Souza', id_pessoa: 2000002 })],
      {
        pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius Família', origem: 'ia' }],
        pessoas: [{ id: 2000002, foto_pessoa: 'https://b/foto.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }],
      },
    );
    const r = await svc.summary(1);
    const card = r.ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.detalhes).toMatchObject({
      nome: 'Carlos Souza',
      tipoPessoa: 'visitante',
      status: 'Entrada liberada',
      reconhecimentoLabel: 'Liberado pela portaria virtual · o morador autorizou',
      autorizadoPor: 'Vinicius Família (morador) pela portaria virtual',
    });
    expect(card.descricao).not.toMatch(/terminal facial/);
    // O pedido só é buscado no condomínio do painel.
    expect(prisma.interfone_Pedidos.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [5] }, id_condominio: 1 } }),
    );
  });

  it('pedido de outro condomínio (ou apagado): cai no terminal, sem quebrar', async () => {
    const { svc } = build([evento({ face_id: 'interfone:pedido:9' })], { pedidos: [] });
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.detalhes.autorizadoPor).toBe('facial principal');
    expect(card.detalhes.status).toBe('Entrada liberada');
  });

  it('a entrada da visita no mesmo instante da abertura não vira um segundo card', async () => {
    const visita = {
      id: 1000072,
      is_prestador: 0,
      data_entrada: new Date(QUANDO.getTime() + 2000),
      data_saida: null,
      created_at: new Date('2026-11-29T10:00:00Z'),
      apartamento: { bloco: 'A', apto: '106' },
      criadoPor: { name: 'Vinicius Família' },
      pessoa: { id: 2000002, nome: 'Carlos Souza', doc_identificacao: null, foto_pessoa: null, foto_documento: null, tipo_pessoa: 'visitante' },
    };
    const { svc } = build([evento({ face_id: 'interfone:pedido:5', nome_pessoa: 'Carlos Souza', id_pessoa: 2000002 })], {
      visitas: [visita],
      pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius Família', origem: 'ia' }],
    });
    const r = await svc.summary(1);
    const doCarlos = r.ultimosEventos.filter((e) => e.detalhes.nome === 'Carlos Souza');
    expect(doCarlos).toHaveLength(1);
    expect(doCarlos[0].tipo).toBe('Acesso Facial');
  });

  it('falha ao acionar continua "Acesso negado"', async () => {
    const { svc } = build([evento({ evento: 'falha_acionamento', nome_pessoa: 'Interfone A 106 (FALHA ao acionar facial principal)' })]);
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.direcao).toBe('negado');
    expect(card.detalhes.status).toBe('Acesso negado');
  });
});
