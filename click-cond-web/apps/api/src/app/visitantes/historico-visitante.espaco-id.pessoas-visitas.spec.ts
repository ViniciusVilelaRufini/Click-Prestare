import { VisitantesService } from './visitantes.service';
import { casaWhere } from './where-falso.testutil';

/**
 * Task 20 (varredura 30/11): histórico do detalhe do visitante.
 *
 * `Acessos_Facial.id_pessoa` tem dois espaços no caminho migrado: a passagem no facial/leitor (e
 * as duas negações depois da baixa) grava o id da VISITA; as aberturas (interfone, ponte) e as
 * outras negações gravam o id da PESSOA. O histórico filtrava só pelo id da Pessoa:
 *  - as passagens do facial do próprio visitante sumiam (e a data_entrada virava "PIN / Manual");
 *  - a passagem de OUTRA pessoa cuja Visita tem o mesmo número da Pessoa consultada aparecia;
 *  - a abertura do interfone (`acionado_auto`) e a data_entrada que ela marcou viravam duas linhas.
 */
describe('VisitantesService.detalhes — histórico pelo espaço de id certo (Task 20)', () => {
  const antes = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeAll(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (antes === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = antes;
  });

  const T = (hhmmss: string) => new Date(`2026-11-30T${hhmmss}-03:00`);

  // Visitante A: Pessoa 64, Visita 900. Visitante B: Pessoa 77, Visita 64 (mesmo número da Pessoa A).
  const pessoas = [
    { id: 64, id_condominio: 1, nome: 'Ana Visitante', doc_identificacao: '111', tipo_pessoa: 'visitante', face_id: null, bloqueado: 0, foto_pessoa: null, foto_documento: null },
    { id: 77, id_condominio: 1, nome: 'Bruno Terceiro', doc_identificacao: '222', tipo_pessoa: 'visitante', face_id: 'face-bruno', bloqueado: 0, foto_pessoa: null, foto_documento: null },
  ];

  function visita(over: any) {
    return {
      id_condominio: 1,
      id_apartamento: 101,
      user: 1,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: null,
      data_hora_inicio: T('08:00:00'),
      data_hora_termino: T('22:00:00'),
      data_entrada: null,
      data_saida: null,
      created_at: T('08:00:00'),
      ...over,
    };
  }

  const evento = (over: any) => ({
    id_condominio: 1,
    id_device: 1,
    tipo_dispositivo: 'facial',
    nome_dispositivo: 'Facial Portaria',
    tipo_pessoa: 'visitante',
    confianca: null,
    face_id: null,
    ...over,
  });

  function build(visitas: any[], eventos: any[]) {
    const rel = (v: any) => ({
      ...v,
      pessoa: pessoas.find((p) => p.id === v.id_pessoa),
      apartamento: { id: v.id_apartamento, bloco: 'A', apto: String(v.id_apartamento), users: [] },
      criadoPor: { name: 'Morador' },
      condominio: { nome: 'Cond', enderecoRel: null },
    });
    const prisma: any = {
      isConnected: true,
      visitantes: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
      pessoas: { findUnique: jest.fn(async ({ where }: any) => pessoas.find((p) => p.id === where.id) ?? null) },
      visitas: {
        findUnique: jest.fn(async ({ where }: any) => {
          const v = visitas.find((x) => x.id === where.id);
          return v ? rel(v) : null;
        }),
        findMany: jest.fn(async ({ where }: any) => visitas.filter((v) => casaWhere(v, where)).map(rel)),
      },
      // O banco falso aplica o `where` (igualdade, in, contains, OR/AND/NOT), como o SQL.
      acessos_Facial: { findMany: jest.fn(async ({ where }: any) => eventos.filter((a) => casaWhere(a, where))) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 1, nome: 'Facial Portaria' }, { id: 2, nome: 'Portão' }]) },
      vagas: { findFirst: jest.fn(async () => null) },
      apartamentos_Users: { findFirst: jest.fn(async () => ({ id_apto: 101 })) },
    };
    const svc = new VisitantesService(
      prisma, {} as any, {} as any, {} as any,
      { registrar: jest.fn(async () => undefined) } as any,
      { assertCondominio: jest.fn(async () => true) } as any, {} as any, {} as any,
    );
    return { svc, prisma };
  }

  const payload: any = { id_condominio: 1, sub: 5, typeAccess: 'Funcionario' };

  it('privacidade: Pessoa A id=64 e Visita B id=64 → o histórico de A não traz os eventos de B', async () => {
    const visitas = [
      visita({ id: 900, id_pessoa: 64 }),
      visita({ id: 64, id_pessoa: 77, data_entrada: T('09:00:00'), data_saida: T('09:30:00') }),
    ];
    const eventos = [
      // B: passagens do facial (id da Visita 64 = número da Pessoa A), com rosto próprio.
      evento({ id: 1, id_pessoa: 64, face_id: 'face-bruno', nome_pessoa: 'Bruno Terceiro', evento: 'entrada', confianca: 0.97, timestamp: T('09:00:00') }),
      evento({ id: 2, id_pessoa: 64, face_id: 'pessoa_77', nome_pessoa: 'Bruno Terceiro', evento: 'saida', confianca: 0.95, timestamp: T('09:30:00') }),
      // B: negação depois da baixa (também grava o id da Visita).
      evento({ id: 3, id_pessoa: 64, face_id: 'face-bruno', nome_pessoa: 'Bruno Terceiro (Bloqueado por saída duplicada/concorrência)', evento: 'negado', timestamp: T('09:31:00') }),
      // A: negação por anti-passback (id da Pessoa 64) — é dela.
      evento({ id: 4, id_pessoa: 64, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante (Bloqueado por Anti-passback)', evento: 'negado', timestamp: T('11:00:00') }),
    ];
    const { svc } = build(visitas, eventos);

    const res: any = await svc.detalhes(900, payload);

    const ts = res.timeline.map((t: any) => t.timestamp);
    expect(ts).not.toContain(T('09:00:00').toISOString());
    expect(ts).not.toContain(T('09:30:00').toISOString());
    expect(ts).not.toContain(T('09:31:00').toISOString());
    expect(JSON.stringify(res.timeline)).not.toContain('saída duplicada');
    expect(res.timeline).toEqual([expect.objectContaining({ evento: 'negado', timestamp: T('11:00:00').toISOString() })]);
  });

  it('privacidade: evento de B com id da Pessoa A e rosto `pessoa_77` não entra nem quando o espaço bate', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64 })];
    const eventos = [
      // Abertura com o id 64 mas o rosto da Pessoa 77: não é da A.
      evento({ id: 5, id_pessoa: 64, face_id: 'pessoa_77', nome_pessoa: 'Bruno Terceiro (Bloqueado por Anti-passback)', evento: 'negado', timestamp: T('10:00:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline).toEqual([]);
  });

  it('a passagem do facial do próprio visitante (id da Visita) aparece como Terminal Facial, sem linha "PIN / Manual"', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64, data_entrada: T('12:44:00') })];
    const eventos = [
      evento({ id: 6, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'entrada', confianca: 0.98, timestamp: T('12:44:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline).toEqual([
      expect.objectContaining({
        evento: 'entrada',
        metodo: 'facial',
        metodoLabel: 'Terminal Facial',
        terminalNome: 'Facial Portaria',
        idVisitanteRegistro: 900,
      }),
    ]);
  });

  it('interfone (`acionado_auto`) + data_entrada da mesma abertura no mesmo segundo → uma linha só, não "Terminal Facial"', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64, data_entrada: T('10:52:00') })];
    const eventos = [
      evento({ id: 7, id_device: 2, tipo_dispositivo: 'botoeira', id_pessoa: 64, face_id: 'interfone:pedido:5', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', timestamp: T('10:52:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline).toHaveLength(1);
    expect(res.timeline[0]).toEqual(
      expect.objectContaining({ evento: 'entrada', metodo: 'portaria_virtual', metodoLabel: 'Portaria virtual', timestamp: T('10:52:00').toISOString() }),
    );
    expect(res.stats.totalEntradas).toBe(1);
  });

  it('interfone + data_entrada marcada até 120 s depois → uma linha só', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64, data_entrada: T('10:53:40') })];
    const eventos = [
      evento({ id: 8, id_device: 2, tipo_dispositivo: 'botoeira', id_pessoa: 64, face_id: 'interfone:portaria:31', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', timestamp: T('10:52:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline.filter((t: any) => t.evento === 'entrada')).toHaveLength(1);
  });

  it('facial + interfone no mesmo segundo (e a data_entrada) → uma linha só, pelo interfone', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64, data_entrada: T('10:52:00') })];
    const eventos = [
      evento({ id: 9, id_device: 2, tipo_dispositivo: 'botoeira', id_pessoa: 64, face_id: 'interfone:pedido:5', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', timestamp: T('10:52:00') }),
      evento({ id: 10, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'entrada', confianca: 0.9, timestamp: T('10:52:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline).toHaveLength(1);
    expect(res.timeline[0]).toEqual(expect.objectContaining({ evento: 'entrada', metodo: 'portaria_virtual', metodoLabel: 'Portaria virtual' }));
  });

  it('passagem seguinte no facial depois da saída continua aparecendo (não é a mesma passagem)', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64, data_entrada: T('12:44:00') })];
    const eventos = [
      evento({ id: 11, id_device: 2, tipo_dispositivo: 'botoeira', id_pessoa: 64, face_id: 'interfone:pedido:5', nome_pessoa: 'Ana Visitante', evento: 'acionado_auto', timestamp: T('10:52:00') }),
      evento({ id: 12, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'saida', timestamp: T('12:00:25') }),
      evento({ id: 13, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'entrada', timestamp: T('12:44:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline.map((t: any) => [t.evento, t.metodo])).toEqual([
      ['entrada', 'facial'],
      ['saida', 'facial'],
      ['entrada', 'portaria_virtual'],
    ]);
  });

  it('a abertura da ponte junto da saída no leitor não vira "Entrou"; falha ao acionar é recusa', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64, data_entrada: T('10:00:00'), data_saida: T('11:00:00') })];
    const eventos = [
      evento({ id: 14, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'entrada', timestamp: T('10:00:00') }),
      evento({ id: 15, id_pessoa: 900, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante', evento: 'saida', timestamp: T('11:00:00') }),
      evento({ id: 16, id_device: 2, tipo_dispositivo: 'botoeira', id_pessoa: 64, face_id: 'pessoa_64', nome_pessoa: 'Ana Visitante (acionado por Facial Saída)', evento: 'acionado_auto', timestamp: T('11:00:01') }),
      evento({ id: 17, id_device: 2, tipo_dispositivo: 'botoeira', id_pessoa: 64, face_id: 'interfone', nome_pessoa: 'Ana Visitante', evento: 'falha_acionamento', timestamp: T('11:30:00') }),
    ];
    const { svc } = build(visitas, eventos);
    const res: any = await svc.detalhes(900, payload);
    expect(res.timeline.map((t: any) => t.evento)).toEqual(['negado', 'saida', 'entrada']);
    expect(res.stats.totalEntradas).toBe(1);
  });

  it('a consulta fica no condomínio da visita e cobre prestador', async () => {
    const visitas = [visita({ id: 900, id_pessoa: 64 })];
    const { svc, prisma } = build(visitas, []);
    await svc.detalhes(900, payload);
    const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
    expect(where.id_condominio).toBe(1);
    // Desde as colunas tipadas, o filtro de tipo vale para o ramo das linhas antigas (sem coluna).
    const legado = where.OR.find((c: any) => c.id_pessoa_ref === null && c.id_visita === null);
    expect(legado.tipo_pessoa).toEqual({ in: ['visitante', 'prestador', 'entregador'] });
  });
});
