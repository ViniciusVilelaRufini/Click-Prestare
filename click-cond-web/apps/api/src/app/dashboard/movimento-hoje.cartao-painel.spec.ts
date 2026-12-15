import { DashboardService } from './dashboard.service';

/**
 * Revisão 01/12: o cartão "Movimento de hoje" do dashboard (summary.movimentoHoje) e o painel
 * expandido que abre dele (movimentoHoje().entradas.visitante) mostravam números diferentes para o
 * mesmo dia. Agora os dois saem da mesma regra (a da Task 8): o eco da ponte do leitor não conta
 * (nem na entrada nem na saída), a mesma pessoa em 2 min é uma passagem só, a abertura do
 * interfone sem a pessoa não conta quando a data_entrada da visita a cobre, a reentrada na mesma
 * visita conta, e a visita de entregador é entregador (não visitante).
 */
describe('Movimento de hoje — cartão e painel contam igual', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  // 01/12/2026 15:00 em Brasília.
  const AGORA = new Date('2026-12-01T18:00:00Z');
  const em = (hhmmss: string) => new Date(`2026-12-01T${hhmmss}-03:00`);

  beforeEach(() => {
    jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate'] });
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });
  afterEach(() => {
    jest.useRealTimers();
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });

  let seq = 0;
  const ev = (extra: Record<string, unknown>) => ({
    id: ++seq, evento: 'entrada', tipo_pessoa: 'visitante', id_pessoa: null, nome_pessoa: 'Fulano', face_id: null,
    origem: null, tipo_dispositivo: 'facial', id_device: 7, confianca: 0.9, id_chamada: null, id_pedido: null,
    id_morador: null, id_pessoa_ref: null, id_visita: null, id_visitante: null, id_prestador: null, id_condominio: 1,
    ...extra,
  });
  const visita = (id: number, idPessoa: number, tipo: string, dataEntrada: Date, dataSaida: Date | null = null) => ({
    id, id_pessoa: idPessoa, id_apartamento: 3, is_prestador: 0, data_entrada: dataEntrada, data_saida: dataSaida,
    pessoa: { id: idPessoa, nome: `Pessoa ${idPessoa}`, foto_pessoa: null, tipo_pessoa: tipo },
    apartamento: { bloco: 'A', apto: '103' }, criadoPor: { name: 'Porteiro João' },
  });

  // A (visita 501 / pessoa 800, linhas antigas sem coluna tipada): entra no leitor de PIN às 08:00
  // (+ eco da ponte), sai no leitor de saída às 09:00 (+ eco da ponte) e reentra 1 h depois (10:00).
  // B (visita 502): o porteiro abre pelo interfone sem identificar a pessoa às 11:00 e registra a
  // entrada na visita às 11:03.
  // C (visita 503): reconhecida em dois terminais com 40 s de diferença.
  // D (visita 504): entregador cadastrado como Pessoa 'entregador' (o facial grava 'visitante').
  const ACESSOS = [
    ev({ id_pessoa: 501, evento: 'entrada', face_id: 'cred:12', tipo_dispositivo: 'qrcode_reader', timestamp: em('08:00:00') }),
    ev({ id_pessoa: 800, evento: 'acionado_auto', face_id: 'cred:12', tipo_dispositivo: 'botoeira', timestamp: em('08:00:01') }),
    ev({ id_pessoa: 501, evento: 'saida', face_id: 'cred:12', tipo_dispositivo: 'qrcode_reader', timestamp: em('09:00:00') }),
    ev({ id_pessoa: 800, evento: 'acionado_auto', face_id: 'cred:12', tipo_dispositivo: 'botoeira', timestamp: em('09:00:01') }),
    ev({ id_pessoa: 501, evento: 'entrada', face_id: 'cred:12', tipo_dispositivo: 'qrcode_reader', timestamp: em('10:00:00') }),
    ev({ id_pessoa: 800, evento: 'acionado_auto', face_id: 'cred:12', tipo_dispositivo: 'botoeira', timestamp: em('10:00:01') }),
    ev({ evento: 'acionado_auto', face_id: 'interfone', origem: 'portaria_interfone', timestamp: em('11:00:00') }),
    ev({ id_pessoa: 503, id_visita: 503, id_pessoa_ref: 802, origem: 'facial', id_device: 7, timestamp: em('12:00:00') }),
    ev({ id_pessoa: 503, id_visita: 503, id_pessoa_ref: 802, origem: 'facial', id_device: 8, timestamp: em('12:00:40') }),
    ev({ id_pessoa: 504, id_visita: 504, id_pessoa_ref: 803, origem: 'facial', timestamp: em('13:00:00') }),
  ];
  const VISITAS = [
    visita(501, 800, 'visitante', em('10:00:00')),
    visita(502, 801, 'visitante', em('11:03:00')),
    visita(503, 802, 'visitante', em('12:00:00')),
    visita(504, 803, 'entregador', em('13:00:00')),
  ];

  /** Prisma falso que responde às consultas do summary e do painel pelo `where` de cada uma. */
  function build() {
    const vazio = { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) };
    const casaTipo = (filtro: any, tipo: string) =>
      filtro == null || (typeof filtro === 'string' ? filtro === tipo : filtro.in ? filtro.in.includes(tipo) : true);
    const prisma: any = {
      isConnected: true,
      visitantes: vazio,
      visitas: {
        count: jest.fn(async () => 0),
        findMany: jest.fn(async ({ where }: any = {}) => {
          if (where?.id?.in) return VISITAS.filter((v) => where.id.in.includes(v.id));
          const desde: Date | undefined =
            where?.data_entrada?.gte ?? where?.OR?.find((o: any) => o.data_entrada?.gte)?.data_entrada.gte;
          if (!desde) return [];
          return VISITAS.filter(
            (v) =>
              (v.data_entrada >= desde || (v.data_saida != null && v.data_saida >= desde)) &&
              casaTipo(where?.pessoa?.tipo_pessoa, v.pessoa.tipo_pessoa),
          );
        }),
      },
      pessoas: vazio,
      prestadores_servico: vazio,
      ocorrencias: vazio,
      encomendas: vazio,
      comunicados: vazio,
      apartamentos: vazio,
      moradores: vazio,
      interfone_Chamadas: vazio,
      interfone_Pedidos: vazio,
      acessos_Facial: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          if (!where?.timestamp?.gte) return [];
          return ACESSOS.filter(
            (a) =>
              a.timestamp >= where.timestamp.gte &&
              (!where.evento?.in || where.evento.in.includes(a.evento)) &&
              casaTipo(where.tipo_pessoa, a.tipo_pessoa),
          ).sort((x, y) => y.timestamp.getTime() - x.timestamp.getTime());
        }),
      },
      auditLog: vazio,
      deliveryEventos: { findMany: jest.fn(async () => []) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 7, nome: 'Portão social' }, { id: 8, nome: 'Portão 2' }]) },
    };
    return new DashboardService(prisma);
  }

  const soma = (horas: number[]) => horas.reduce((s, n) => s + n, 0);

  it('o número do cartão é o das entradas de visitantes do painel, no mesmo dia', async () => {
    const svc = build();
    const cartao = await svc.summary(1);
    const painel = await svc.movimentoHoje(1, AGORA);

    // A 08:00, A 10:00 (reentrada), B 11:03, C 12:00.
    expect(soma(painel.entradas.visitante)).toBe(4);
    expect(soma(cartao.movimentoHoje!)).toBe(soma(painel.entradas.visitante));
    expect(cartao.movimentoHoje).toEqual(painel.entradas.visitante);
    expect(cartao.tendencia7d!.visitantes[6]).toBe(4);

    // A saída pelo leitor com o eco da ponte é 1 saída e nenhuma entrada.
    expect(soma(painel.saidas.visitante)).toBe(1);
    expect(painel.entradas.visitante[9]).toBe(0);
    // A visita de entregador conta como entregador.
    expect(soma(painel.entradas.entregador)).toBe(1);
  });

  it('o cartão (consultado a cada 4 s) pede só as colunas da regra e reaproveita a consulta por 3 s', async () => {
    const svc = build();
    const prisma = (svc as any).prisma;
    const daRegra = (m: jest.Mock) => m.mock.calls.filter(([args]: any[]) => args?.where?.evento?.in?.includes('saida'));
    const visitasDaRegra = (m: jest.Mock) =>
      m.mock.calls.filter(([args]: any[]) => args?.where?.data_entrada?.gte && !args?.where?.pessoa && !args?.where?.data_saida);

    const primeiro = await svc.summary(1);
    const [[acessos]] = daRegra(prisma.acessos_Facial.findMany);
    expect(acessos.select).not.toHaveProperty('nome_pessoa');
    expect(acessos.select).not.toHaveProperty('confianca');
    expect(acessos.select).not.toHaveProperty('id_device');
    const [[visitas]] = visitasDaRegra(prisma.visitas.findMany);
    expect(visitas.where.OR).toBeUndefined();
    expect(visitas.select).not.toHaveProperty('apartamento');
    expect(visitas.select).not.toHaveProperty('criadoPor');
    expect(visitas.select.pessoa).toEqual({ select: { tipo_pessoa: true } });

    jest.advanceTimersByTime(2000);
    const segundo = await svc.summary(1);
    expect(daRegra(prisma.acessos_Facial.findMany)).toHaveLength(1);
    expect(segundo.movimentoHoje).toEqual(primeiro.movimentoHoje);

    jest.advanceTimersByTime(2000);
    await svc.summary(1);
    expect(daRegra(prisma.acessos_Facial.findMany)).toHaveLength(2);
  });

  it('a linha do tempo mostra as mesmas passagens que os números (sem eco, sem duplicata)', async () => {
    const painel = await build().movimentoHoje(1, AGORA);
    const linhas = painel.eventos.map((e) => `${e.quando.slice(11, 16)} ${e.direcao} ${e.categoria}`);
    expect(linhas).toEqual([
      '16:00 entrada entregador',
      '15:00 entrada visitante',
      '14:03 entrada visitante',
      '13:00 entrada visitante',
      '12:00 saida visitante',
      '11:00 entrada visitante',
    ]);
    // Linha antiga no espaço da Visita: a ficha abre pela visita.
    expect(painel.eventos.find((e) => e.quando.startsWith('2026-12-01T11:00'))!.idVisita).toBe(501);
  });
});
