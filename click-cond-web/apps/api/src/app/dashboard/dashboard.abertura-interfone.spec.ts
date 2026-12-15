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

  function build(acessos: any[], o: { visitas?: any[]; pessoas?: any[]; pedidos?: any[] | null; chamadas?: any[] } = {}) {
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
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 5, nome: 'facial principal' }]) },
    };
    if (o.pedidos !== null) {
      prisma.interfone_Pedidos = { findMany: jest.fn(async ({ where }: any) => (o.pedidos ?? []).filter((p) => where.id.in.includes(p.id))) };
    }
    if (o.chamadas) {
      prisma.interfone_Chamadas = {
        findMany: jest.fn(async ({ where }: any) =>
          o.chamadas!.filter((c) =>
            c.id_condominio === where.id_condominio &&
            (where.id?.in
              ? where.id.in.includes(c.id)
              : where.id_facial.in.includes(c.id_facial) &&
                !!c.porta_aberta_em &&
                c.porta_aberta_em >= where.porta_aberta_em.gte &&
                c.porta_aberta_em <= where.porta_aberta_em.lte),
          ),
        ),
      };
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

  it('falha ao acionar pelo interfone: negado, "Falha ao abrir o portão"', async () => {
    const { svc } = build([evento({ evento: 'falha_acionamento', nome_pessoa: 'Interfone A 106 (FALHA ao acionar facial principal)' })]);
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.direcao).toBe('negado');
    expect(card.detalhes.status).toBe('Falha ao abrir o portão');
  });

  it('revisão I1: falha com a marca do pedido nunca diz "o morador autorizou" nem "Liberado por" o morador; no histórico é negado', async () => {
    const pessoa = 2000002;
    const falha = evento({ id: 61, face_id: 'interfone:pedido:5', evento: 'falha_acionamento', nome_pessoa: 'Carlos Souza (FALHA ao acionar facial principal)', id_pessoa: pessoa, timestamp: new Date(QUANDO.getTime() - 60_000) });
    const aberto = evento({ id: 62, face_id: 'interfone:pedido:5', nome_pessoa: 'Carlos Souza (DTMF)', id_pessoa: pessoa });
    const visita = {
      id: 1000072, is_prestador: 0, data_entrada: new Date(QUANDO.getTime() + 1000), data_saida: null, created_at: new Date('2026-11-29T10:00:00Z'),
      apartamento: { bloco: 'A', apto: '106' }, criadoPor: { name: 'Vinicius Família' },
      pessoa: { id: pessoa, nome: 'Carlos Souza', doc_identificacao: null, foto_pessoa: null, foto_documento: null, tipo_pessoa: 'visitante' },
    };
    const { svc } = build([aberto, falha], {
      visitas: [visita],
      pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius Família', origem: 'ia' }],
      pessoas: [{ id: pessoa, foto_pessoa: null, doc_identificacao: null, tipo_pessoa: 'visitante' }],
    });
    const r = await svc.summary(1);
    const cardFalha = r.ultimosEventos.find((e) => e.tipo === 'Acesso Facial' && e.detalhes.id === 61)!;
    expect(cardFalha.direcao).toBe('negado');
    expect(cardFalha.detalhes.status).toBe('Falha ao abrir o portão');
    expect(cardFalha.detalhes.reconhecimentoLabel).toBe('Falha ao abrir pela portaria virtual');
    expect(cardFalha.detalhes.reconhecimentoLabel).not.toMatch(/autorizou/);
    expect(cardFalha.detalhes.autorizadoPor).toBe('facial principal');
    expect(cardFalha.detalhes.dataEntrada).toBeUndefined();
    const cardAberto = r.ultimosEventos.find((e) => e.tipo === 'Acesso Facial' && e.detalhes.id === 62)!;
    const hist = cardAberto.detalhes.historicoAcessos!;
    expect(hist.map((h) => h.evento)).toEqual(['entrada', 'negado']);
  });

  it('revisão M4: entrega pelo pedido não diz "entrou": "Entrega liberada"', async () => {
    const { svc } = build([evento({ face_id: 'interfone:pedido:7', tipo_pessoa: 'entregador', nome_pessoa: 'José · iFood' })], {
      pedidos: [{ id: 7, id_condominio: 1, respondido_por_nome: 'Vinicius Família', origem: 'ia' }],
    });
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.detalhes.status).toBe('Entrega liberada');
    expect(card.descricao).toBe('José · iFood — entrega liberada · Vinicius Família (morador) pela portaria virtual');
    expect(card.descricao).not.toMatch(/entrou/);
  });

  it('bancada 30/11 (chamada 64): cadastro e abertura pelo porteiro → entrada do visitante, "Liberado por" = o porteiro', async () => {
    const { svc, prisma } = build(
      [evento({ face_id: 'interfone:portaria:64', nome_pessoa: 'Vinicius Vilela Rufini', id_pessoa: 2000002 })],
      {
        chamadas: [{ id: 64, id_condominio: 1, atendida_por_nome: 'João Junior porteiro', porta_aberta_por_nome: 'João Junior porteiro' }],
        pessoas: [{ id: 2000002, foto_pessoa: 'https://b/foto.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }],
      },
    );
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.direcao).toBe('entrada');
    expect(card.descricao).toBe('Vinicius Vilela Rufini entrou — liberado pela portaria (João Junior porteiro)');
    expect(card.detalhes).toMatchObject({
      nome: 'Vinicius Vilela Rufini',
      tipoPessoa: 'visitante',
      status: 'Entrada liberada',
      reconhecimentoLabel: 'Liberado pela portaria — João Junior porteiro',
      autorizadoPor: 'João Junior porteiro',
      dataEntrada: QUANDO.toISOString(),
    });
    expect(prisma.interfone_Chamadas.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [64] }, id_condominio: 1 } }));
  });

  it('cadastro pelo porteiro com a chamada de outro condomínio (ou apagada): entrada liberada, "Liberado por" = o terminal', async () => {
    const { svc } = build([evento({ face_id: 'interfone:portaria:64', nome_pessoa: 'Vinicius' })], {
      chamadas: [{ id: 64, id_condominio: 2, atendida_por_nome: 'Outro', porta_aberta_por_nome: 'Outro' }],
    });
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.detalhes.status).toBe('Entrada liberada');
    expect(card.detalhes.reconhecimentoLabel).toBe('Liberado pela portaria');
    expect(card.detalhes.autorizadoPor).toBe('facial principal');
    expect(card.descricao).toBe('Vinicius entrou — liberado pela portaria');
  });

  it('entrega liberada pelo porteiro: "Entrega liberada", sem "entrou"', async () => {
    const { svc } = build([evento({ face_id: 'interfone:portaria:64', tipo_pessoa: 'entregador', nome_pessoa: 'João iFood' })], {
      chamadas: [{ id: 64, id_condominio: 1, atendida_por_nome: 'Carlos', porta_aberta_por_nome: 'Carlos' }],
    });
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.detalhes.status).toBe('Entrega liberada');
    expect(card.descricao).toBe('João iFood — entrega liberada · pela portaria (Carlos)');
  });

  it('30/11: cadastro e abertura pelo morador no app (interfone:morador:<id>) → "Entrada liberada", "Liberado pelo morador <nome>"', async () => {
    const { svc, prisma } = build(
      [evento({ face_id: 'interfone:morador:70', nome_pessoa: 'Érica Vilela', id_pessoa: 2000003 })],
      {
        chamadas: [{ id: 70, id_condominio: 1, atendida_por_nome: 'Joaquim Pereira', porta_aberta_por_nome: 'Joaquim Pereira' }],
        pessoas: [{ id: 2000003, foto_pessoa: null, doc_identificacao: null, tipo_pessoa: 'visitante' }],
      },
    );
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.direcao).toBe('entrada');
    expect(card.descricao).toBe('Érica Vilela entrou — liberado pelo morador (Joaquim Pereira)');
    expect(card.detalhes).toMatchObject({
      nome: 'Érica Vilela',
      status: 'Entrada liberada',
      reconhecimentoLabel: 'Liberado pelo morador Joaquim Pereira',
      autorizadoPor: 'Joaquim Pereira (morador)',
      dataEntrada: QUANDO.toISOString(),
    });
    expect(prisma.interfone_Chamadas.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [70] }, id_condominio: 1 } }));
  });

  it('pelo morador sem a chamada (outro condomínio/apagada): "Liberado pelo morador", "Liberado por" = o terminal', async () => {
    const { svc } = build([evento({ face_id: 'interfone:morador:70', nome_pessoa: 'Érica' })], { chamadas: [] });
    const card = (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;
    expect(card.detalhes.status).toBe('Entrada liberada');
    expect(card.detalhes.reconhecimentoLabel).toBe('Liberado pelo morador');
    expect(card.detalhes.autorizadoPor).toBe('facial principal');
    expect(card.descricao).toBe('Érica entrou — liberado pelo morador');
  });
  describe('30/11: a foto do evento é a que o facial tirou na chamada', () => {
    const RECORTE = 'https://bucket.s3.amazonaws.com/interfone/rosto/70.jpg';
    const SNAPSHOT = 'https://bucket.s3.amazonaws.com/interfone/70-snap.jpg';
    const cardDe = async (svc: DashboardService) => (await svc.summary(1)).ultimosEventos.find((e) => e.tipo === 'Acesso Facial')!;

    it('cadastro pelo morador (interfone:morador:<id>) da Pessoa sem foto: a foto da chamada', async () => {
      const { svc } = build([evento({ face_id: 'interfone:morador:70', nome_pessoa: 'Rodrigo', id_pessoa: 2000004 })], {
        chamadas: [{ id: 70, id_condominio: 1, atendida_por_nome: 'Vinicius Família', porta_aberta_por_nome: 'Vinicius Família', foto: SNAPSHOT }],
        pessoas: [{ id: 2000004, foto_pessoa: null, doc_identificacao: null, tipo_pessoa: 'visitante' }],
      });
      const card = await cardDe(svc);
      expect(card.descricao).toBe('Rodrigo entrou — liberado pelo morador (Vinicius Família)');
      expect(card.detalhes.fotoPessoa).toBe(SNAPSHOT);
    });

    // 12/12 (dono): o recorte da chamada saía pior e cobria a foto boa do cadastro.
    it('com a foto da Pessoa: a do cadastro vence até o recorte aprovado da chamada', async () => {
      const { svc } = build([evento({ face_id: 'interfone:portaria:64', nome_pessoa: 'Vinicius', id_pessoa: 2000002 })], {
        chamadas: [{ id: 64, id_condominio: 1, atendida_por_nome: 'João', porta_aberta_por_nome: 'João', foto: RECORTE }],
        pessoas: [{ id: 2000002, foto_pessoa: 'https://b/pessoa.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }],
      });
      expect((await cardDe(svc)).detalhes.fotoPessoa).toBe('https://b/pessoa.jpg');
    });

    it('chamada sem foto (apagada em 90 dias) ou de outro condomínio: a foto da Pessoa', async () => {
      const pessoas = [{ id: 2000002, foto_pessoa: 'https://b/pessoa.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }];
      const semFoto = build([evento({ face_id: 'interfone:portaria:64', nome_pessoa: 'V', id_pessoa: 2000002 })], {
        chamadas: [{ id: 64, id_condominio: 1, atendida_por_nome: 'João', porta_aberta_por_nome: 'João', foto: null }],
        pessoas,
      });
      expect((await cardDe(semFoto.svc)).detalhes.fotoPessoa).toBe('https://b/pessoa.jpg');
      const alheia = build([evento({ face_id: 'interfone:portaria:64', nome_pessoa: 'V', id_pessoa: 2000002 })], {
        chamadas: [{ id: 64, id_condominio: 2, atendida_por_nome: 'X', porta_aberta_por_nome: 'X', foto: SNAPSHOT }],
        pessoas,
      });
      expect((await cardDe(alheia.svc)).detalhes.fotoPessoa).toBe('https://b/pessoa.jpg');
    });

    it('pelo pedido (interfone:pedido:<id>): a foto da chamada do pedido, o recorte aprovado se houver', async () => {
      const { svc, prisma } = build([evento({ face_id: 'interfone:pedido:5', nome_pessoa: 'Carlos', id_pessoa: null })], {
        pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius', origem: 'ia', id_chamada: 43, foto: RECORTE, chamada: { foto: SNAPSHOT } }],
      });
      expect((await cardDe(svc)).detalhes.fotoPessoa).toBe(RECORTE);
      expect(prisma.interfone_Pedidos.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ select: expect.objectContaining({ foto: true, chamada: { select: { foto: true } } }) }),
      );
    });

    it('pedido sem a chamada carregada: a foto do próprio pedido', async () => {
      const { svc } = build([evento({ face_id: 'interfone:pedido:5', nome_pessoa: 'Carlos' })], {
        pedidos: [{ id: 5, id_condominio: 1, respondido_por_nome: 'Vinicius', origem: 'ia', foto: SNAPSHOT, chamada: null }],
      });
      expect((await cardDe(svc)).detalhes.fotoPessoa).toBe(SNAPSHOT);
    });

    it('aberto direto pelo interfone ("interfone" sem id): a chamada do mesmo facial aberta naquele instante', async () => {
      const { svc, prisma } = build([evento()], {
        chamadas: [
          { id: 90, id_condominio: 1, id_facial: 5, porta_aberta_em: new Date(QUANDO.getTime() + 1000), foto: SNAPSHOT },
          { id: 91, id_condominio: 1, id_facial: 7, porta_aberta_em: new Date(QUANDO.getTime() + 1000), foto: RECORTE },
        ],
      });
      expect((await cardDe(svc)).detalhes.fotoPessoa).toBe(SNAPSHOT);
      expect(prisma.interfone_Chamadas.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id_condominio: 1, id_facial: { in: [5] } }) }),
      );
    });

    it('evento do próprio facial (reconhecimento): continua a foto da Pessoa, sem buscar chamada', async () => {
      // Negado no facial grava o id da Pessoa (a passagem 'entrada' gravaria o da Visita).
      const { svc, prisma } = build([evento({ face_id: 'F2000002', evento: 'negado', nome_pessoa: 'Ana (Bloqueado por Anti-passback)', id_pessoa: 2000002, confianca: 0.9 })], {
        chamadas: [{ id: 90, id_condominio: 1, id_facial: 5, porta_aberta_em: QUANDO, foto: SNAPSHOT }],
        pessoas: [{ id: 2000002, foto_pessoa: 'https://b/pessoa.jpg', doc_identificacao: null, tipo_pessoa: 'visitante' }],
      });
      expect((await cardDe(svc)).detalhes.fotoPessoa).toBe('https://b/pessoa.jpg');
      expect(prisma.interfone_Chamadas.findMany).not.toHaveBeenCalled();
    });
  });
});
