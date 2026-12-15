import { DashboardService } from './dashboard.service';

/** T6 (eventos 30/11): o card lê origem e pessoa das colunas tipadas; linha antiga (NULL) segue pelo legado. */
describe('DashboardService — eventos pelas colunas de origem e pessoa', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  const QUANDO = new Date('2026-11-30T12:00:00Z');
  const ROSTO = 'https://bucket.s3.amazonaws.com/interfone/rosto/77.jpg';

  function build(acessos: any[], o: {
    moradores?: any[]; prestadores?: any[]; pessoas?: any[]; visitas?: any[]; pedidos?: any[]; chamadas?: any[];
  } = {}) {
    const porIds = (rows: any[] = []) => async ({ where }: any) => rows.filter((r) => !where?.id?.in || where.id.in.includes(r.id));
    const prisma: any = {
      isConnected: true,
      visitantes: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      visitas: { count: jest.fn(async () => 0), findMany: jest.fn(async ({ where }: any) => (where?.id?.in ? (o.visitas ?? []).filter((v) => where.id.in.includes(v.id)) : [])) },
      pessoas: { findMany: jest.fn(porIds(o.pessoas)) },
      prestadores_servico: { count: jest.fn(async () => 0), findMany: jest.fn(porIds(o.prestadores)) },
      ocorrencias: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      encomendas: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      comunicados: { count: jest.fn(async () => 0) },
      apartamentos: { count: jest.fn(async () => 5) },
      moradores: { count: jest.fn(async () => 10), findMany: jest.fn(porIds(o.moradores)) },
      acessos_Facial: { findMany: jest.fn(async () => acessos) },
      auditLog: { findMany: jest.fn(async () => []) },
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 5, nome: 'facial principal' }]) },
      interfone_Pedidos: { findMany: jest.fn(async ({ where }: any) => (o.pedidos ?? []).filter((p) => where.id.in.includes(p.id))) },
      interfone_Chamadas: {
        findMany: jest.fn(async ({ where }: any) =>
          (o.chamadas ?? []).filter((c) =>
            c.id_condominio === where.id_condominio &&
            (where.id?.in
              ? where.id.in.includes(c.id)
              : where.id_facial.in.includes(c.id_facial) && !!c.porta_aberta_em &&
                c.porta_aberta_em >= where.porta_aberta_em.gte && c.porta_aberta_em <= where.porta_aberta_em.lte),
          ),
        ),
      },
    };
    return { svc: new DashboardService(prisma), prisma };
  }

  const evento = (o: Record<string, any> = {}) => ({
    id: 60, id_condominio: 1, id_device: 5, tipo_dispositivo: 'facial', face_id: 'x', tipo_pessoa: 'visitante',
    id_pessoa: null, nome_pessoa: 'Fulano', evento: 'entrada', confianca: null, timestamp: QUANDO,
    origem: null, id_chamada: null, id_pedido: null, id_morador: null, id_pessoa_ref: null, id_visita: null,
    id_visitante: null, id_prestador: null, ...o,
  });
  const cardDe = async (svc: DashboardService) => (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;

  it('funcionario com id_morador mostra a foto do morador, não a do prestador de mesmo id', async () => {
    const { svc } = build([evento({ tipo_pessoa: 'funcionario', id_pessoa: 7, id_morador: 7 })], {
      moradores: [{ id: 7, foto_pessoa: 'https://b/morador.jpg', bloco: 'A', apartamento: '101', user: null }],
      prestadores: [{ id: 7, foto_pessoa: 'https://b/prestador.jpg', apartamento: null }],
    });
    const card = await cardDe(svc);
    expect(card.detalhes.fotoPessoa).toBe('https://b/morador.jpg');
  });

  it('id_prestador resolve no mapa de prestadores (tipo prestador)', async () => {
    const { svc } = build([evento({ tipo_pessoa: 'prestador', id_pessoa: 9, id_prestador: 9 })], {
      prestadores: [{ id: 9, foto_pessoa: 'https://b/prest.jpg', apartamento: { bloco: 'B', apto: '12' } }],
      pessoas: [{ id: 9, foto_pessoa: 'https://b/outra.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }],
    });
    const card = await cardDe(svc);
    expect(card.detalhes.fotoPessoa).toBe('https://b/prest.jpg');
  });

  it('abertura interfone_direto com id_chamada usa a foto daquela chamada (sem janela de tempo)', async () => {
    const { svc, prisma } = build(
      [evento({ evento: 'acionado_auto', origem: 'interfone_direto', id_chamada: 77, face_id: 'interfone' })],
      // porta_aberta_em muito longe do evento e de outro facial: só o id liga a chamada ao evento.
      { chamadas: [{ id: 77, id_condominio: 1, id_facial: 9, atendida_por_nome: 'Ana', porta_aberta_por_nome: 'Ana', porta_aberta_em: new Date(QUANDO.getTime() + 3_600_000), foto: ROSTO }] },
    );
    const card = await cardDe(svc);
    expect(card.detalhes.fotoPessoa).toBe(ROSTO);
    // Nenhuma consulta pela janela de tempo.
    expect(prisma.interfone_Chamadas.findMany.mock.calls.some(([a]: any[]) => a.where.porta_aberta_em)).toBe(false);
  });

  it('origem portaria_virtual + id_pedido mostra "Liberado por" do pedido mesmo com face_id sem marcador', async () => {
    const { svc } = build(
      [evento({ evento: 'acionado_auto', origem: 'portaria_virtual', id_pedido: 5, face_id: 'interfone', tipo_pessoa: 'visitante', nome_pessoa: 'Carlos' })],
      { pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius Família', origem: 'ia' }] },
    );
    const card = await cardDe(svc);
    expect(card.detalhes.autorizadoPor).toBe('Vinicius Família (morador) pela portaria virtual');
    expect(card.detalhes.status).toBe('Entrada liberada');
  });

  it('linha antiga (origem NULL) continua pelo marcador do face_id', async () => {
    const { svc } = build(
      [evento({ evento: 'acionado_auto', face_id: 'interfone:pedido:5', nome_pessoa: 'Carlos', id_pessoa: 2000002 })],
      {
        pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius Família', origem: 'ia' }],
        pessoas: [{ id: 2000002, foto_pessoa: 'https://b/p.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }],
      },
    );
    const card = await cardDe(svc);
    expect(card.detalhes.autorizadoPor).toBe('Vinicius Família (morador) pela portaria virtual');
    expect(card.detalhes.fotoPessoa).toBe('https://b/p.jpg');
  });

  it('visitante com id_visita mostra o apto daquela visita', async () => {
    const { svc } = build([evento({ id_pessoa: 2000002, id_pessoa_ref: 2000002, id_visita: 1000072 })], {
      visitas: [{ id: 1000072, apartamento: { bloco: 'C', apto: '33' }, pessoa: { foto_pessoa: 'https://b/v.jpg', doc_identificacao: 'RG 1', tipo_pessoa: 'visitante' } }],
      pessoas: [{ id: 2000002, foto_pessoa: 'https://b/v.jpg', doc_identificacao: 'RG 1', tipo_pessoa: 'visitante' }],
    });
    const card = await cardDe(svc);
    expect(card.detalhes.blocoApto).toMatch(/33/);
    expect(card.detalhes.fotoPessoa).toBe('https://b/v.jpg');
  });
});
