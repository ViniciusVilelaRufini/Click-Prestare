/**
 * Varredura 30/11 (item 3): visitante no terminal facial único (`sentido: auto`, sem regras),
 * modelo Pessoas/Visitas. Cenários de produção (Boa Vista):
 *  - visita aberta passa no facial → a alternância dá `saida` (a direção vem da visita aberta);
 *  - a abertura pelo interfone marca a entrada e o facial reconhece o rosto ~20 s depois, na
 *    mesma passagem → uma entrada só (antes virava uma "saída" 20 s depois de entrar);
 *  - a saída de quem entrou pelo interfone/PIN não leva a marca "Suspeita de anti-passback":
 *    o estado do anti-passback do visitante vem da visita aberta, não do histórico do facial
 *    (a entrada pelo interfone não passa pelo webhook).
 */
import { AccessStateService } from './access-state.service';

let FacialService: any;

const PESSOA_ID = 2000001;
const VISITA_ID = 1000001;

describe('FacialService — visitante no facial auto: sem entrada duplicada nem anti-passback falso', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  const originalApb = process.env['ANTI_PASSBACK_MODE'];

  beforeEach(() => {
    // Só o relógio: a janela da mesma passagem usa a hora do servidor no evento ao vivo.
    jest.useFakeTimers({
      now: new Date('2026-11-30T15:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'],
    });
  });
  afterEach(() => jest.useRealTimers());

  beforeAll(() => {
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    delete process.env['ANTI_PASSBACK_MODE']; // padrão: soft (marca a suspeita)
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => {
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
    if (originalApb === undefined) delete process.env['ANTI_PASSBACK_MODE'];
    else process.env['ANTI_PASSBACK_MODE'] = originalApb;
  });

  /** Banco em memória com o que o webhook do visitante lê e grava. */
  function montar(visitaInicial: Record<string, any>) {
    const agora = Date.now();
    const visita: any = {
      id: VISITA_ID,
      id_pessoa: PESSOA_ID,
      id_condominio: 1,
      id_apartamento: 106,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: '123456',
      data_entrada: null,
      data_saida: null,
      data_hora_inicio: new Date(agora - 3 * 3600_000),
      data_hora_termino: new Date(agora + 5 * 86400_000),
      dias_semana: null,
      auth_status: null,
      created_at: new Date(agora - 3 * 3600_000),
      ...visitaInicial,
    };
    const pessoa = {
      id: PESSOA_ID,
      id_condominio: 1,
      nome: 'Vinicius Vilela Rufini',
      tipo_pessoa: 'visitante',
      face_id: `pessoa_${PESSOA_ID}`,
      bloqueado: 0,
      get visitas() {
        return [visita];
      },
    };
    const acessos: any[] = [];
    const casaData = (valor: any, filtro: any) => {
      if (filtro === null) return valor === null;
      if (filtro && typeof filtro === 'object') {
        if ('not' in filtro && filtro.not === null && valor === null) return false;
        if (filtro.lt && !(valor && valor < filtro.lt)) return false;
        if (filtro.gte && !(valor && valor >= filtro.gte)) return false;
        if (filtro.lte && !(valor && valor <= filtro.lte)) return false;
      }
      return true;
    };
    const casaValor = (valor: any, filtro: any) =>
      filtro === undefined ||
      (filtro && typeof filtro === 'object' && Array.isArray(filtro.in)
        ? filtro.in.includes(valor)
        : valor === filtro);
    const casaVisita = (where: any) =>
      (where.id === undefined || where.id === visita.id) &&
      (where.id_pessoa === undefined || where.id_pessoa === visita.id_pessoa) &&
      (where.liberado === undefined || where.liberado === visita.liberado) &&
      ('data_entrada' in where ? casaData(visita.data_entrada, where.data_entrada) : true) &&
      ('data_saida' in where ? casaData(visita.data_saida, where.data_saida) : true);
    const qualquer = () => jest.fn(async () => null);
    const prisma: any = new Proxy(
      {
        isConnected: true,
        facial_Devices: {
          findFirst: jest.fn(async () => ({
            id: 3, id_condominio: 1, tipo: 'facial', sentido: 'auto', ativo: 1,
            confianca_minima: 0, nome: 'Facial portão', webhook_token: 'tok',
          })),
          findMany: jest.fn(async () => []),
        },
        pessoas: {
          findFirst: jest.fn(async () => pessoa),
          findUnique: jest.fn(async () => pessoa),
          update: jest.fn(async () => pessoa),
        },
        visitas: {
          findFirst: jest.fn(async ({ where }: any) => (casaVisita(where) ? { ...visita } : null)),
          findMany: jest.fn(async () => [visita]),
          update: jest.fn(async ({ data }: any) => Object.assign(visita, data)),
          updateMany: jest.fn(async ({ where, data }: any) => {
            if (!casaVisita(where)) return { count: 0 };
            Object.assign(visita, data);
            return { count: 1 };
          }),
        },
        users: { findMany: jest.fn(async () => []) },
        acessos_Facial: {
          create: jest.fn(async ({ data }: any) => {
            acessos.push(data);
            return { id: acessos.length, ...data };
          }),
          findFirst: jest.fn(async ({ where }: any) => {
            const lista = acessos
              .filter(
                (a) =>
                  casaValor(a.tipo_pessoa, where.tipo_pessoa) &&
                  casaValor(a.id_pessoa, where.id_pessoa) &&
                  casaValor(a.evento, where.evento) &&
                  (!where.timestamp || casaData(a.timestamp, where.timestamp)),
              )
              .sort((x, y) => y.timestamp.getTime() - x.timestamp.getTime());
            return lista[0] ?? null;
          }),
        },
        regras_Acesso: { findMany: jest.fn(async () => []) },
        caminhos_Etapas: { findFirst: jest.fn(async () => null) },
        vagas: { count: jest.fn(async () => 0), findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
      },
      {
        get: (alvo: any, prop) =>
          prop in alvo ? alvo[prop] : new Proxy({}, { get: () => qualquer() }),
      },
    );
    const accessState = new AccessStateService();
    // O cooldown de 15 s é pela hora real; aqui as passagens são simuladas pelo timestamp.
    accessState.shouldDebounce = () => false;
    const svc = new FacialService(
      prisma, {} as any, { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn(() => null) } as any,
      { registrar: jest.fn() } as any, accessState, {} as any,
    );
    // Re-sync do rosto em segundo plano não interessa aqui.
    svc.syncPessoa = jest.fn(async () => undefined);
    const reconhecer = (em: Date) =>
      svc.processWebhook('tok', {
        event: 'recognized',
        external_id: `pessoa_${PESSOA_ID}`,
        person_id: `pessoa_${PESSOA_ID}`,
        confidence: 0.99,
        timestamp: em.toISOString(),
      });
    return { visita, acessos, prisma, reconhecer };
  }

  it('visita aberta (entrada pelo interfone há 1 h) passa no facial auto → saída, sem "Suspeita de anti-passback"', async () => {
    const agora = Date.now();
    const { visita, acessos, reconhecer } = montar({ data_entrada: new Date(agora - 3600_000) });

    await reconhecer(new Date(agora));

    const passagens = acessos.filter((a) => a.evento === 'entrada' || a.evento === 'saida');
    expect(passagens.map((a) => a.evento)).toEqual(['saida']);
    expect(passagens[0].nome_pessoa).not.toContain('anti-passback');
    expect(visita.data_saida).not.toBeNull();
  });

  it('interfone marca a entrada e o facial reconhece 20 s depois → uma entrada só (sem saída falsa)', async () => {
    const agora = Date.now();
    const entradaInterfone = new Date(agora - 20_000);
    const { visita, acessos, reconhecer } = montar({ data_entrada: entradaInterfone });

    const r = await reconhecer(new Date(agora));

    expect(r).toEqual(expect.objectContaining({ ok: true }));
    // Mesma passagem: nada novo no histórico e a visita segue aberta com a entrada do interfone.
    expect(acessos.filter((a) => a.evento === 'entrada' || a.evento === 'saida')).toEqual([]);
    expect(visita.data_entrada).toEqual(entradaInterfone);
    expect(visita.data_saida).toBeNull();
  });

  it('a passagem seguinte (depois dos 120 s) é a saída, sem a marca de anti-passback', async () => {
    const T = Date.now();
    const { visita, acessos, reconhecer } = montar({ data_entrada: new Date(T - 20_000) });

    await reconhecer(new Date(T)); // 20 s depois da entrada pelo interfone: descartada
    jest.setSystemTime(T + 30 * 60_000);
    await reconhecer(new Date(T + 30 * 60_000)); // 30 min depois: saída

    const passagens = acessos.filter((a) => a.evento === 'entrada' || a.evento === 'saida');
    expect(passagens.map((a) => a.evento)).toEqual(['saida']);
    expect(passagens[0].nome_pessoa).toBe('Vinicius Vilela Rufini');
    expect(visita.data_saida).not.toBeNull();
  });

  it('C1: entrou PELO FACIAL às T e passa no facial às T+60 s → saída gravada e baixa da visita', async () => {
    const T = Date.now();
    const { visita, acessos, prisma, reconhecer } = montar({});

    await reconhecer(new Date(T)); // entrada
    jest.setSystemTime(T + 60_000);
    await reconhecer(new Date(T + 60_000)); // saída real, 60 s depois

    const passagens = acessos.filter((a) => a.evento === 'entrada' || a.evento === 'saida');
    expect(passagens.map((a) => a.evento)).toEqual(['entrada', 'saida']);
    expect(visita.data_saida).toEqual(new Date(T + 60_000));
    // Saída de visita avulsa revoga a liberação de uso único.
    expect(visita.liberado).toBe(0);
    expect(prisma.visitas.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ data_saida: new Date(T + 60_000) }) }),
    );
  });

  it('C1: a janela usa a hora do servidor — aparelho 5 min atrasado ainda é a mesma passagem do interfone', async () => {
    const T = Date.now();
    const entradaInterfone = new Date(T - 20_000);
    const { visita, acessos, reconhecer } = montar({ data_entrada: entradaInterfone });

    const r = await reconhecer(new Date(T - 5 * 60_000));

    expect(r).toEqual(expect.objectContaining({ mesmaPassagem: true }));
    expect(acessos.filter((a) => a.evento === 'entrada' || a.evento === 'saida')).toEqual([]);
    expect(visita.data_saida).toBeNull();
  });

  it('visita que saiu com o PIN mantido: o facial reentra na mesma visita (entrada registrada)', async () => {
    const agora = Date.now();
    const { visita, acessos, reconhecer } = montar({
      data_entrada: new Date(agora - 3 * 3600_000),
      data_saida: new Date(agora - 2 * 3600_000),
    });

    await reconhecer(new Date(agora));

    const passagens = acessos.filter((a) => a.evento === 'entrada' || a.evento === 'saida');
    expect(passagens.map((a) => a.evento)).toEqual(['entrada']);
    expect(passagens[0].nome_pessoa).not.toContain('anti-passback');
    expect(visita.data_saida).toBeNull();
  });
});
