import { MobileAuthService } from './mobile-auth.service';

/**
 * Feed do app pelas colunas tipadas de Acessos_Facial (T9, design 30/11): contrato da resposta igual,
 * `id_visita` do item vem da coluna do evento, morador casa por `id_morador`, linha antiga (colunas
 * NULL) segue pelo legado.
 */
describe('MobileAuthService.getMeusEventos — colunas tipadas do evento', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
  afterAll(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const agora = Date.now();
  const entrada = new Date(agora - 3600_000);
  const evBase = { id_condominio: 1, evento: 'entrada', tipo_dispositivo: 'facial', confianca: 0.9, id_visita: null, id_pessoa_ref: null, id_visitante: null, id_morador: null, id_prestador: null };
  const visita = (o: any) => ({
    id_condominio: 1, is_prestador: 0, data_saida: null, data_hora_inicio: new Date(entrada.getTime() - 60_000),
    data_hora_termino: new Date(agora + 3600_000), created_at: entrada, id_apartamento: 100, categorias: null,
    pessoa: { nome: 'Ana', tipo_pessoa: 'visitante', foto_pessoa: null }, ...o,
  });

  function build(eventosVisitantes: any[], eventosMorador: any[] = [], visitas: any[] = []) {
    const acessos = jest.fn(async ({ where }: any) => {
      const w = JSON.stringify(where);
      return w.includes('"id_morador":{"in"') ? eventosMorador : eventosVisitantes;
    });
    const prisma: any = {
      isConnected: true,
      funcionarios: { findFirst: jest.fn(async () => null) },
      condominios: { findMany: jest.fn(async () => [{ id: 1, nome: 'Boa Vista' }]) },
      moradores: { findMany: jest.fn(async () => [{ id: 1, foto_pessoa: null, user: { photo: null } }]) },
      apartamentos_Users: { findMany: jest.fn(async () => [{ id_apto: 100 }]) },
      acessos_Facial: { findMany: acessos },
      visitantes: { findMany: jest.fn(async () => []) },
      visitas: { findMany: jest.fn(async () => visitas) },
      interfone_Pedidos: { findMany: jest.fn(async () => []) },
      interfone_Chamadas: { findMany: jest.fn(async () => []) },
    };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { svc, acessos };
  }

  it('id_visita do item vem da coluna do evento', async () => {
    // Pessoa 7 tem duas visitas; o evento aponta para a MAIS ANTIGA (310), não para o palpite (311).
    const { svc } = build(
      [{ ...evBase, id: 90, id_pessoa: 7, id_visita: 310, id_pessoa_ref: 7, nome_pessoa: 'Ana', tipo_pessoa: 'visitante', timestamp: new Date(agora - 1800_000) }],
      [],
      [visita({ id: 310, id_pessoa: 7, data_entrada: null }), visita({ id: 311, id_pessoa: 7, data_entrada: null })],
    );
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    expect(eventos.find((e) => e.id === 90).id_visita).toBe(310);
  });

  it('evento com id_visita de visita fora da unidade dele sai sem id_visita', async () => {
    const { svc } = build(
      [{ ...evBase, id: 91, id_pessoa: 8, id_visita: 320, id_pessoa_ref: 8, nome_pessoa: 'Bia', tipo_pessoa: 'visitante', timestamp: new Date(agora - 1800_000) }],
      [],
      [visita({ id: 320, id_pessoa: 8, id_apartamento: 200, data_entrada: null, pessoa: { nome: 'Bia', tipo_pessoa: 'visitante', foto_pessoa: null } })],
    );
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    expect(eventos.find((e) => e.id === 91).id_visita).toBeNull();
  });

  it('evento com id_visita cai naquela visita, não pela janela de horário', async () => {
    const dia = 86400_000;
    const { svc } = build(
      [{ ...evBase, id: 92, id_pessoa: 9, id_visita: 330, id_pessoa_ref: 9, nome_pessoa: 'Caio', tipo_pessoa: 'visitante', timestamp: new Date(agora - 5 * dia) }],
      [],
      [visita({ id: 330, id_pessoa: 9, data_entrada: new Date(agora - 20 * dia), data_saida: new Date(agora - 20 * dia + 3600_000), data_hora_termino: new Date(agora - 20 * dia + 7200_000), data_hora_inicio: new Date(agora - 20 * dia) })],
    );
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    expect(eventos.map((e) => e.id)).toContain(92);
  });

  it('a busca de visitantes pede as colunas tipadas e o legado só para linha sem coluna', async () => {
    const { svc, acessos } = build([], [], [visita({ id: 340, id_pessoa: 11, data_entrada: null })]);
    await svc.getMeusEventos(20, 50);
    const where = acessos.mock.calls.map((c: any[]) => c[0].where).find((w: any) => !JSON.stringify(w).includes('"id_morador":{"in"'));
    const alternativas = JSON.stringify(where.OR);
    expect(alternativas).toContain('"id_visita":{"in":[340]}');
    expect(alternativas).toContain('"id_pessoa_ref":{"in":[11]}');
    expect(alternativas).toContain('"id_visita":null');
    expect(where.id_condominio).toEqual({ in: [1] });
  });

  it('entrada facial com id_visita não duplica a entrada manual da mesma visita', async () => {
    const t = new Date(agora - 1800_000);
    const { svc } = build(
      // id_pessoa legado aponta para outro espaço de id (999): só a coluna tipada resolve.
      [{ ...evBase, id: 93, id_pessoa: 999, id_visita: 350, id_pessoa_ref: 12, nome_pessoa: 'Duda', tipo_pessoa: 'visitante', timestamp: t }],
      [],
      [visita({ id: 350, id_pessoa: 12, data_entrada: new Date(t.getTime() + 2000), pessoa: { nome: 'Duda', tipo_pessoa: 'visitante', foto_pessoa: null } })],
    );
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    expect(eventos.filter((e) => e.nome === 'Duda' && e.evento === 'entrada')).toHaveLength(1);
  });

  it('morador vê o evento com id_morador', async () => {
    const { svc, acessos } = build([], [
      { ...evBase, id: 94, id_pessoa: 1, id_morador: 1, nome_pessoa: 'Eu', tipo_pessoa: 'funcionario', timestamp: new Date(agora - 600_000) },
    ]);
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    const e = eventos.find((x) => x.id === 94);
    expect(e.categoria).toBe('voce');
    expect(e.id_visita).toBeNull();
    const where = acessos.mock.calls.map((c: any[]) => c[0].where).find((w: any) => JSON.stringify(w).includes('"id_morador":{"in"'));
    expect(JSON.stringify(where.OR)).toContain('"id_morador":{"in":[1]}');
  });

  it('linha antiga (colunas null) continua no feed como hoje', async () => {
    const { svc } = build(
      [{ ...evBase, id: 95, id_pessoa: 13, nome_pessoa: 'Edu', tipo_pessoa: 'visitante', timestamp: new Date(agora - 1800_000) }],
      [],
      [visita({ id: 360, id_pessoa: 13, data_entrada: null, pessoa: { nome: 'Edu', tipo_pessoa: 'visitante', foto_pessoa: 'https://b.s3.amazonaws.com/edu.jpg' } })],
    );
    const eventos: any[] = await svc.getMeusEventos(20, 50);
    const e = eventos.find((x) => x.id === 95);
    expect(e.id_visita).toBe(360);
    expect(e.foto).toBe('https://b.s3.amazonaws.com/edu.jpg');
  });
});
