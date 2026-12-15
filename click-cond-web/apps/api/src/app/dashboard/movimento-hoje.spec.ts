import { DashboardService } from './dashboard.service';
import { passagensDoMovimento } from './movimento-hoje.util';

/**
 * Varredura 30/11 (item 3): o "Movimento de hoje" e a tendência de 7 dias contavam
 * `Visitas.data_entrada`. A visita "Esta semana"/"Sempre que vier" guarda o PIN e a reentrada
 * volta na MESMA visita (078286f3/6bbc242d), sobrescrevendo a data_entrada: a reentrada não
 * contava (Vinicius às 12:44 entrou de novo e o gráfico ficou em 4). Agora as passagens vêm da
 * mesma fonte do "Histórico de entradas, saídas e recusas" do visitante: os eventos de
 * `Acessos_Facial` + a data_entrada atual da visita, uma passagem por pessoa a cada 2 min.
 */
describe('DashboardService — Movimento de hoje conta cada passagem de entrada', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  // 30/11/2026 15:00 em Brasília.
  const AGORA = new Date('2026-11-30T18:00:00Z');
  const em = (hhmmss: string) => new Date(`2026-11-30T${hhmmss}-03:00`);

  beforeEach(() => {
    jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  const VISITA = 501;
  const PESSOA = 800;

  function build(acessos: any[], visitas: any[]) {
    const vazio = { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) };
    const prisma: any = {
      isConnected: true,
      visitantes: vazio,
      visitas: {
        count: jest.fn(async () => 0),
        // As entradas dos 8 dias das passagens; as outras consultas (ativos etc.), vazias.
        findMany: jest.fn(async ({ where }: any) =>
          where?.data_entrada?.gte && !where?.pessoa && !where?.data_saida ? visitas : [],
        ),
      },
      pessoas: vazio,
      prestadores_servico: vazio,
      ocorrencias: vazio,
      encomendas: vazio,
      comunicados: vazio,
      apartamentos: vazio,
      moradores: vazio,
      acessos_Facial: {
        findMany: jest.fn(async ({ where }: any) => {
          if (!where?.timestamp?.gte) return [];
          return acessos.filter(
            (a) =>
              (where.tipo_pessoa?.in ?? [where.tipo_pessoa]).includes(a.tipo_pessoa) &&
              where.evento.in.includes(a.evento) &&
              a.timestamp >= where.timestamp.gte,
          );
        }),
      },
      auditLog: vazio,
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: vazio,
    };
    return new DashboardService(prisma);
  }

  const total = (horas: number[]) => horas.reduce((s, n) => s + n, 0);

  it('visita que saiu e reentra com o PIN mantido conta 2 entradas', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const acessos = [
      // 1ª passagem pelo leitor de PIN: entrada (id da Visita) + abertura pela ponte (id da Pessoa).
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'entrada', timestamp: em('09:00:00') },
      { tipo_pessoa: 'visitante', id_pessoa: PESSOA, evento: 'acionado_auto', face_id: 'cred:12', timestamp: em('09:00:01') },
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'saida', timestamp: em('10:00:00') },
      // Reentrada na mesma visita (PIN mantido).
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'entrada', timestamp: em('14:00:00') },
      { tipo_pessoa: 'visitante', id_pessoa: PESSOA, evento: 'acionado_auto', face_id: 'cred:12', timestamp: em('14:00:01') },
    ];
    // A visita guarda só a última entrada.
    const visitas = [{ id: VISITA, id_pessoa: PESSOA, data_entrada: em('14:00:00') }];
    const r = await build(acessos, visitas).summary(1);

    expect(total(r.movimentoHoje)).toBe(2);
    expect(r.movimentoHoje[9]).toBe(1);
    expect(r.movimentoHoje[14]).toBe(1);
    expect(r.tendencia7d.visitantes[6]).toBe(2);
  });

  it('o cenário de 30/11: interfone 10:52 (com a visita), saída 12:00 e reentrada no facial 12:44 → 2 entradas', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const acessos = [
      { tipo_pessoa: 'visitante', id_pessoa: PESSOA, evento: 'acionado_auto', face_id: 'interfone:morador:64', timestamp: em('10:52:00') },
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'saida', timestamp: em('12:00:25') },
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'entrada', timestamp: em('12:44:31') },
    ];
    const visitas = [{ id: VISITA, id_pessoa: PESSOA, data_entrada: em('12:44:31') }];
    const r = await build(acessos, visitas).summary(1);

    expect(total(r.movimentoHoje)).toBe(2);
    expect(r.movimentoHoje[10]).toBe(1);
    expect(r.movimentoHoje[12]).toBe(1);
  });

  it('I2: abertura do porteiro sem a pessoa (id_pessoa nulo) + entrada registrada depois → 1 entrada', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const acessos = [
      { tipo_pessoa: 'visitante', id_pessoa: null, evento: 'acionado_auto', face_id: 'interfone', timestamp: em('11:00:00') },
    ];
    // O porteiro registra a entrada da visita 3 min depois.
    const visitas = [{ id: 503, id_pessoa: 802, data_entrada: em('11:03:00') }];
    const r = await build(acessos, visitas).summary(1);
    expect(total(r.movimentoHoje)).toBe(1);
  });

  it('I3: saída por leitor de saída (saida + abertura da ponte) não conta como entrada', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const acessos = [
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'entrada', timestamp: em('09:00:00') },
      { tipo_pessoa: 'visitante', id_pessoa: VISITA, evento: 'saida', timestamp: em('13:00:00') },
      // Ponte do leitor de saída: abre a botoeira com o tipo e o id da pessoa.
      { tipo_pessoa: 'visitante', id_pessoa: PESSOA, evento: 'acionado_auto', face_id: 'cred:12', timestamp: em('13:00:01') },
    ];
    const visitas = [{ id: VISITA, id_pessoa: PESSOA, data_entrada: em('09:00:00') }];
    const r = await build(acessos, visitas).summary(1);
    expect(total(r.movimentoHoje)).toBe(1);
    expect(r.movimentoHoje[13]).toBe(0);
    expect(r.tendencia7d.visitantes[6]).toBe(1);
  });

  it('entrada só pelo console (sem evento no facial) continua contando pela data_entrada', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const visitas = [{ id: 502, id_pessoa: 801, data_entrada: em('11:15:00') }];
    const r = await build([], visitas).summary(1);
    expect(total(r.movimentoHoje)).toBe(1);
    expect(r.movimentoHoje[11]).toBe(1);
  });

  it('legado (flag desligada): o evento e a data_entrada estão no espaço de Visitantes', () => {
    const passagens = passagensDoMovimento(
      [
        { id_pessoa: 7, tipo_pessoa: 'visitante', evento: 'entrada', timestamp: em('08:00:00') },
        { id_pessoa: 7, tipo_pessoa: 'visitante', evento: 'entrada', timestamp: em('13:00:00') },
      ],
      [{ id: 7, data_entrada: em('13:00:00'), categoria: 'visitante' as const }],
      false,
    );
    expect(passagens.map((p) => p.quando.toISOString())).toEqual([
      em('08:00:00').toISOString(),
      em('13:00:00').toISOString(),
    ]);
  });
});
