import { DashboardService } from './dashboard.service';

/**
 * GET /condominios/:id/dashboard/movimento-hoje (01/12): o painel expandido "Movimento de hoje" do
 * console — linha do tempo de todas as entradas e saídas de hoje (dispositivo + visitas registradas
 * na portaria), por tipo e método, com ontem, média de 7 dias e as unidades que mais receberam gente.
 */
describe('DashboardService — movimentoHoje()', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  // 01/12/2026 15:00 em Brasília.
  const AGORA = new Date('2026-12-01T18:00:00.000Z');

  const facial = (extra: Record<string, unknown>) => ({
    id: 1, timestamp: new Date('2026-12-01T12:00:00Z'), evento: 'entrada', tipo_pessoa: 'visitante', id_pessoa: null,
    nome_pessoa: 'Fulano', face_id: 'x', origem: 'facial', tipo_dispositivo: 'facial', id_device: 7, confianca: 0.93,
    id_chamada: null, id_pedido: null, id_morador: null, id_pessoa_ref: null, id_visita: null, id_visitante: null, id_prestador: null,
    ...extra,
  });

  function build(opts: { faciais?: any[]; visitas?: any[] } = {}) {
    const prisma: any = {
      isConnected: true,
      acessos_Facial: { findMany: jest.fn(async () => opts.faciais ?? []) },
      visitas: {
        findMany: jest.fn(async (args: any) =>
          // A consulta da linha do tempo (data de entrada/saída) e a do resolver de visitantes (id in).
          args?.where?.id ? (opts.visitas ?? []).filter((v) => args.where.id.in.includes(v.id)) : (opts.visitas ?? []),
        ),
      },
      pessoas: { findMany: jest.fn(async () => []) },
      visitantes: { findMany: jest.fn(async () => []) },
      moradores: {
        findMany: jest.fn(async () => [
          { id: 30, foto_pessoa: 'https://s3/mor.jpg', bloco: 'B', apartamento: '202', user: { photo: null } },
        ]),
      },
      prestadores_servico: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 7, nome: 'Portão social' }]) },
      interfone_Chamadas: { findMany: jest.fn(async () => [{ id: 64, id_apartamento: 3 }]) },
      interfone_Pedidos: { findMany: jest.fn(async () => []) },
      apartamentos: { findMany: jest.fn(async () => [{ id: 3, bloco: 'A', apto: '103' }]) },
    };
    return { svc: new DashboardService(prisma), prisma };
  }

  it('sem banco: estrutura vazia (o console não quebra)', async () => {
    const svc = new DashboardService({ isConnected: false } as any);
    const r = await svc.movimentoHoje(1, AGORA);
    expect(r.eventos).toEqual([]);
    expect(r.entradas.visitante).toHaveLength(24);
  });

  it('busca só o condomínio e a janela de 8 dias de Brasília, só passagens (sem negado)', async () => {
    const { svc, prisma } = build();
    await svc.movimentoHoje(5, AGORA);
    const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
    expect(where.id_condominio).toBe(5);
    // Meia-noite de 24/11 em Brasília = 03:00 UTC.
    expect(where.timestamp.gte.toISOString()).toBe('2026-11-24T03:00:00.000Z');
    expect(where.evento.in).toEqual(expect.arrayContaining(['entrada', 'saida', 'acionado_auto', 'acionado_manual']));
    expect(where.evento.in).not.toContain('negado');
  });

  it('linha do tempo de hoje: dispositivo e visita registrada na portaria, com método, unidade e foto', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc } = build({
      faciais: [
        facial({ id: 11, tipo_pessoa: 'morador', id_morador: 30, nome_pessoa: 'Ana Morador', timestamp: new Date('2026-12-01T13:00:00Z') }),
        facial({
          id: 12, tipo_pessoa: 'entregador', nome_pessoa: 'Entregador iFood', origem: 'portaria_interfone', id_chamada: 64,
          evento: 'acionado_auto', timestamp: new Date('2026-12-01T14:00:00Z'), confianca: null,
        }),
        // Operador acionando o portão não é pessoa entrando.
        facial({ id: 13, tipo_pessoa: 'operador', evento: 'acionado_manual', origem: 'manual', timestamp: new Date('2026-12-01T14:30:00Z') }),
      ],
      visitas: [
        {
          id: 501, id_pessoa: 800, id_apartamento: 3, is_prestador: 0,
          data_entrada: new Date('2026-12-01T15:00:00Z'), data_saida: new Date('2026-12-01T16:00:00Z'),
          pessoa: { id: 800, nome: 'Carlos Visitante', foto_pessoa: 'https://s3/carlos.jpg', tipo_pessoa: 'visitante' },
          apartamento: { bloco: 'A', apto: '103' }, criadoPor: { name: 'Porteiro João' },
        },
      ],
    });
    const r = await svc.movimentoHoje(1, AGORA);

    expect(r.eventos.map((e) => e.nome)).toEqual(['Carlos Visitante', 'Carlos Visitante', 'Entregador iFood', 'Ana Morador']);
    const [saida, entrada, entrega, morador] = r.eventos;
    expect(saida).toEqual(expect.objectContaining({ direcao: 'saida', categoria: 'visitante', metodo: 'manual', idVisita: 501, idApartamento: 3 }));
    expect(entrada).toEqual(expect.objectContaining({ direcao: 'entrada', autorizadoPor: 'Porteiro João' }));
    expect(entrada.unidade).toContain('103');
    expect(r.fotos[entrada.foto!]).toBe('https://s3/carlos.jpg');
    expect(entrega).toEqual(expect.objectContaining({ categoria: 'entregador', metodo: 'interfone', direcao: 'entrada', idApartamento: 3 }));
    expect(entrega.unidade).toContain('103');
    expect(morador).toEqual(expect.objectContaining({ categoria: 'morador', metodo: 'facial', terminal: 'Portão social', confianca: 0.93 }));
    expect(morador.unidade).toContain('202');
    expect(r.fotos[morador.foto!]).toBe('https://s3/mor.jpg');

    expect(r.entradas.visitante[12]).toBe(1); // 15:00 UTC = 12h
    expect(r.saidas.visitante[13]).toBe(1);
    expect(r.entradas.entregador[11]).toBe(1);
    expect(r.entradas.morador[10]).toBe(1);
    expect(r.topUnidades[0]).toEqual(expect.objectContaining({ idApartamento: 3, total: 2 }));
  });

  it('a entrada da visita que o facial já registrou aparece uma vez só (a do dispositivo)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { svc } = build({
      faciais: [facial({ id: 21, id_visita: 501, id_pessoa_ref: 800, nome_pessoa: 'Carlos Visitante', timestamp: new Date('2026-12-01T15:00:30Z') })],
      visitas: [
        {
          id: 501, id_pessoa: 800, id_apartamento: 3, is_prestador: 0,
          data_entrada: new Date('2026-12-01T15:00:00Z'), data_saida: null,
          pessoa: { id: 800, nome: 'Carlos Visitante', foto_pessoa: null, tipo_pessoa: 'visitante' },
          apartamento: { bloco: 'A', apto: '103' }, criadoPor: null,
        },
      ],
    });
    const r = await svc.movimentoHoje(1, AGORA);
    expect(r.eventos).toHaveLength(1);
    expect(r.eventos[0]).toEqual(expect.objectContaining({ metodo: 'facial', idVisita: 501, idApartamento: 3 }));
    expect(r.entradas.visitante.reduce((s, v) => s + v, 0)).toBe(1);
  });

  it('dias anteriores só entram na comparação, não na linha do tempo', async () => {
    const { svc } = build({
      faciais: [facial({ id: 31, timestamp: new Date('2026-11-30T12:00:00Z') })],
    });
    const r = await svc.movimentoHoje(1, AGORA);
    expect(r.eventos).toEqual([]);
    expect(r.ontem.visitante[9]).toBe(1);
  });
});
