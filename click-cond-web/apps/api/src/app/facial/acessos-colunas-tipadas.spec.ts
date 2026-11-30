/**
 * Leitores de `Acessos_Facial` dentro do FacialService (plano 2026-11-30, T5): as decisões do webhook
 * (dedup do backlog, alternância entrada/saída, anti-passback, presença) e os históricos do app leem a
 * pessoa pela coluna tipada do espaço, com o legado só para linhas sem pessoa tipada.
 *
 * O mock de `acessos_Facial.findFirst/findMany` AVALIA o `where` contra as linhas guardadas, para que os
 * testes digam qual evento a decisão enxerga (e não só a forma da consulta).
 */
let FacialService: any;

const MIN = 60 * 1000;

/** Avaliador mínimo de `where` do Prisma (igualdade, null, in, gte/lte, OR, AND). */
function casa(row: any, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, f]: [string, any]) => {
    if (f === undefined) return true;
    if (k === 'OR') return (f as any[]).some((w) => casa(row, w));
    if (k === 'AND') return (f as any[]).every((w) => casa(row, w));
    const v = row[k] ?? null;
    if (f === null) return v === null;
    if (f instanceof Date) return v instanceof Date && v.getTime() === f.getTime();
    if (typeof f === 'object') {
      if ('in' in f && !f.in.includes(v)) return false;
      if ('gte' in f && !(v >= f.gte)) return false;
      if ('lte' in f && !(v <= f.lte)) return false;
      if ('not' in f && f.not === null && v === null) return false;
      return true;
    }
    return v === f;
  });
}

describe('FacialService — leitores pela coluna tipada', () => {
  const flagOriginal = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    if (flagOriginal === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = flagOriginal;
  });
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
  });

  const FACIAL = {
    id: 1, id_condominio: 1, tipo: 'facial', sentido: 'entrada', ativo: 1,
    confianca_minima: 0, id_area_social: null, nome: 'Facial', webhook_token: 'tok',
  };
  const FACIAL_AUTO = { ...FACIAL, sentido: 'auto' };

  const MORADOR_FUNC = { id: 3, id_condominio: 1, nome: 'Morador Func', tipo: 'funcionario', face_id: null };
  const PRESTADOR = { id: 3, id_condominio: 1, nome: 'Zé Jardim', face_id: null };
  const PESSOA = { id: 2000100, id_condominio: 1, nome: 'Vera', tipo_pessoa: 'visitante', face_id: 'pessoa_2000100', bloqueado: 0 };

  const ha = (min: number) => new Date(Date.now() - min * MIN);
  /** Evento já gravado: colunas tipadas ausentes = NULL (linha antiga). */
  const ev = (x: Record<string, any>) => ({
    id_condominio: 1, id_morador: null, id_prestador: null, id_pessoa_ref: null, id_visitante: null, id_visita: null,
    face_id: 'x', nome_pessoa: 'x', ...x,
  });

  function build(opts: {
    device?: any; eventos?: any[]; moradores?: any[]; prestadores?: any[]; pessoas?: any[]; visitas?: any[];
    accessState?: any;
  } = {}) {
    const device = opts.device ?? FACIAL;
    const eventos = [...(opts.eventos ?? [])];
    const igual = (linhas: any[] = []) => ({
      findFirst: jest.fn(async ({ where }: any = {}) => linhas.find((l) => casa(l, { ...where, id_condominio: undefined })) ?? null),
      findUnique: jest.fn(async ({ where }: any = {}) => linhas.find((l) => casa(l, where)) ?? null),
      findMany: jest.fn(async ({ where }: any = {}) => linhas.filter((l) => casa(l, where))),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
      count: jest.fn(async () => 0),
    });
    const visitas = opts.visitas ?? [];
    const pessoas = opts.pessoas ?? [];
    const ordenados = (where: any) =>
      eventos.filter((e) => casa(e, where)).sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    const prisma: any = {
      isConnected: true,
      facial_Devices: { findFirst: jest.fn(async () => device), findMany: jest.fn(async () => []) },
      moradores: igual(opts.moradores),
      prestadores_servico: igual(opts.prestadores),
      visitantes: igual([]),
      pessoas: {
        ...igual(pessoas),
        findFirst: jest.fn(async ({ where }: any) => pessoas.find((p) => p.id === where.id || p.face_id === where.face_id) ?? null),
        findUnique: jest.fn(async ({ where }: any) => {
          const p = pessoas.find((x) => x.id === where.id);
          return p ? { ...p, visitas: visitas.filter((v) => v.id_pessoa === p.id) } : null;
        }),
      },
      visitas: {
        ...igual(visitas),
        findFirst: jest.fn(async ({ where }: any) => visitas.find((v) => casa(v, { ...where, id_condominio: undefined })) ?? null),
        findUnique: jest.fn(async ({ where }: any) => {
          const v = visitas.find((x) => x.id === where.id);
          return v ? { ...v, pessoa: pessoas.find((p) => p.id === v.id_pessoa) ?? null } : null;
        }),
      },
      tags: igual([]),
      vagas: { ...igual([]), findMany: jest.fn(async () => []) },
      acessos_Facial: {
        create: jest.fn(async ({ data }: any) => {
          eventos.push(data);
          return { id: eventos.length, ...data };
        }),
        findFirst: jest.fn(async ({ where }: any) => ordenados(where)[0] ?? null),
        findMany: jest.fn(async ({ where }: any) => ordenados(where)),
      },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      users: { findMany: jest.fn(async () => []) },
    };
    const accessState: any = opts.accessState ?? {
      shouldDebounce: jest.fn(() => false),
      checkAntiPassback: jest.fn(() => 'allow'),
      hasPresenca: jest.fn(() => false),
      setPresenca: jest.fn(),
    };
    const svc = new FacialService(
      prisma, { triggerRelay: jest.fn(async () => ({ ok: true })) } as any, { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn(() => null) } as any, { registrar: jest.fn() } as any,
      accessState, {} as any, { assertCondominio: jest.fn() } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
    );
    jest.spyOn(svc as any, 'toConfig').mockImplementation((d: any) => d);
    jest.spyOn(svc as any, 'syncPessoa').mockResolvedValue(undefined);
    return { svc, prisma, eventos, accessState };
  }

  const ler = (extra: Record<string, any>) => ({ timestamp: new Date().toISOString(), ...extra });
  const ultimoGravado = (eventos: any[]) => eventos[eventos.length - 1];

  describe('anti-passback (morador/funcionário)', () => {
    it('anti-passback de prestador não vê o último evento do morador-funcionário de mesmo id', async () => {
      const { svc, eventos } = build({
        prestadores: [PRESTADOR],
        eventos: [ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_morador: 3, evento: 'entrada', timestamp: ha(30) })],
      });
      const res = await svc.processWebhook('tok', ler({ external_id: 'prestador_servico_3' }));
      expect(res).toEqual(expect.objectContaining({ ok: true, evento: 'entrada' }));
      expect(ultimoGravado(eventos)).toEqual(expect.objectContaining({ evento: 'entrada', id_prestador: 3 }));
    });

    it('a entrada repetida do PRÓPRIO prestador (coluna tipada) continua negada', async () => {
      const { svc, eventos } = build({
        prestadores: [PRESTADOR],
        eventos: [ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_prestador: 3, evento: 'entrada', timestamp: ha(30) })],
      });
      await expect(svc.processWebhook('tok', ler({ external_id: 'prestador_servico_3' }))).rejects.toThrow(/Anti-passback/);
      expect(ultimoGravado(eventos)).toEqual(expect.objectContaining({ evento: 'negado', id_prestador: 3 }));
    });

    it('linha antiga (sem colunas tipadas) continua contando como hoje: nega a entrada repetida', async () => {
      const { svc } = build({
        prestadores: [PRESTADOR],
        eventos: [ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, evento: 'entrada', timestamp: ha(30) })],
      });
      await expect(svc.processWebhook('tok', ler({ external_id: 'prestador_servico_3' }))).rejects.toThrow(/Anti-passback/);
    });

    it('morador que virou funcionário: a entrada antiga como morador (id_morador) ainda conta', async () => {
      const { svc } = build({
        moradores: [MORADOR_FUNC],
        eventos: [ev({ tipo_pessoa: 'morador', id_pessoa: 3, id_morador: 3, evento: 'entrada', timestamp: ha(30) })],
      });
      await expect(svc.processWebhook('tok', ler({ external_id: 'morador_3' }))).rejects.toThrow(/Anti-passback/);
    });

    it('anti-passback filtra pelo condomínio do aparelho', async () => {
      const { svc, prisma } = build({ moradores: [{ ...MORADOR_FUNC, tipo: 'morador' }] });
      await svc.processWebhook('tok', ler({ external_id: 'morador_3' }));
      const consultas = prisma.acessos_Facial.findFirst.mock.calls.map((c: any[]) => c[0].where);
      expect(consultas.length).toBeGreaterThan(0);
      for (const w of consultas) expect(w.id_condominio).toBe(1);
    });
  });

  describe('alternância entrada/saída (terminal auto sem direção)', () => {
    it('morador-funcionário: alterna pelo próprio histórico, sem a entrada do prestador de mesmo id', async () => {
      const { svc, eventos } = build({
        device: FACIAL_AUTO,
        moradores: [MORADOR_FUNC],
        eventos: [
          ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_morador: 3, evento: 'saida', timestamp: ha(60) }),
          ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_prestador: 3, evento: 'entrada', timestamp: ha(10) }),
        ],
      });
      await svc.processWebhook('tok', ler({ external_id: 'morador_3' }));
      expect(ultimoGravado(eventos)).toEqual(expect.objectContaining({ evento: 'entrada', id_morador: 3 }));
    });

    it('morador: a última ENTRADA tipada vira saída', async () => {
      const { svc, eventos } = build({
        device: FACIAL_AUTO,
        moradores: [MORADOR_FUNC],
        eventos: [ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_morador: 3, evento: 'entrada', timestamp: ha(10) })],
      });
      await svc.processWebhook('tok', ler({ external_id: 'morador_3' }));
      expect(ultimoGravado(eventos)).toEqual(expect.objectContaining({ evento: 'saida', id_morador: 3 }));
    });

    it('visitante migrado sem visita aberta: continua ENTRADA (o estado real manda), mesmo com entrada tipada antiga no histórico', async () => {
      // Desvio consciente do plano: o histórico só é consultado para visitante quando NENHUMA visita está
      // aberta (pessoa fora). Ler a entrada antiga gravada com o id da Visita (via id_pessoa_ref) devolveria
      // "saída" e negaria a entrada legítima ("não está no condomínio") — o laço que o código evita.
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const visitaNova = {
        id: 1000200, id_pessoa: 2000100, id_condominio: 1, id_apartamento: null, is_prestador: 0, liberado: 1, bloqueado: 0,
        data_hora_inicio: ha(5), data_hora_termino: new Date(Date.now() + 60 * MIN), dias_semana: null,
        data_entrada: null, data_saida: null, auth_status: null, codigo_acesso: null, tag_rfid: null, created_at: ha(5),
      };
      const { svc, eventos } = build({
        device: FACIAL_AUTO,
        pessoas: [PESSOA],
        visitas: [visitaNova],
        eventos: [ev({ tipo_pessoa: 'visitante', id_pessoa: 1000100, id_visita: 1000100, id_pessoa_ref: 2000100, evento: 'entrada', timestamp: ha(120) })],
      });
      await svc.processWebhook('tok', ler({ external_id: 'pessoa_2000100' }));
      expect(ultimoGravado(eventos)).toEqual(expect.objectContaining({ evento: 'entrada', id_visita: 1000200 }));
    });
  });

  describe('dedup do backlog e presença', () => {
    it('dedup do backlog casa pelo id_pessoa_ref (sucesso gravado com o id da Visita)', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const ts = ha(30);
      const { svc, prisma } = build({
        pessoas: [PESSOA],
        eventos: [ev({ tipo_pessoa: 'visitante', id_pessoa: 1000100, id_visita: 1000100, id_pessoa_ref: 2000100, evento: 'entrada', timestamp: new Date(ts.getTime() + 2000) })],
      });
      const res = await svc.processWebhook('tok', { external_id: 'pessoa_2000100', backlog: true, timestamp: ts.toISOString() });
      expect(res).toEqual({ ok: true, backlog: true, deduped: true });
      expect(prisma.acessos_Facial.create).not.toHaveBeenCalled();
    });

    it('dedup do backlog não engole o evento de OUTRA pessoa de mesmo id legado', async () => {
      const ts = ha(30);
      const { svc, prisma } = build({
        prestadores: [PRESTADOR],
        eventos: [ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_morador: 3, evento: 'entrada', timestamp: ts })],
      });
      const res = await svc.processWebhook('tok', { external_id: 'prestador_servico_3', backlog: true, timestamp: ts.toISOString() });
      expect(res).not.toEqual(expect.objectContaining({ deduped: true }));
      expect(prisma.acessos_Facial.create).toHaveBeenCalled();
    });

    it('presença do morador semeada pelo último evento dele (coluna tipada)', async () => {
      const { svc, accessState } = build({
        moradores: [{ ...MORADOR_FUNC, tipo: 'morador' }],
        eventos: [
          ev({ tipo_pessoa: 'morador', id_pessoa: 3, id_morador: 3, evento: 'saida', timestamp: ha(60) }),
          ev({ tipo_pessoa: 'funcionario', id_pessoa: 3, id_prestador: 3, evento: 'entrada', timestamp: ha(10) }),
        ],
      });
      await svc.processWebhook('tok', ler({ external_id: 'morador_3' }));
      expect(accessState.setPresenca).toHaveBeenCalledWith(1, 'morador', 3, 'fora');
    });
  });

  describe('históricos do app (listAcessosPessoa)', () => {
    it('listAcessosPessoa(morador) traz evento com id_morador e linha antiga só com id_pessoa', async () => {
      const { svc } = build({
        eventos: [
          ev({ id: 1, tipo_pessoa: 'funcionario', id_pessoa: 3, id_morador: 3, evento: 'entrada', timestamp: ha(10), nome_pessoa: 'A' }),
          ev({ id: 2, tipo_pessoa: 'morador', id_pessoa: 3, evento: 'saida', timestamp: ha(20), nome_pessoa: 'A' }),
          ev({ id: 3, tipo_pessoa: 'funcionario', id_pessoa: 3, id_prestador: 3, evento: 'entrada', timestamp: ha(5), nome_pessoa: 'P' }),
          ev({ id: 4, tipo_pessoa: 'morador', id_pessoa: 4, id_morador: 4, evento: 'entrada', timestamp: ha(5), nome_pessoa: 'B' }),
        ],
      });
      const lista = await svc.listAcessosPessoa('morador', 3);
      expect(lista.map((a: any) => a.id)).toEqual([1, 2]);
    });

    it('listAcessosPessoa(visitante) migrado: where inclui id_pessoa_ref e id_visita, legado só sem id_pessoa_ref', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const visita = { id: 1000100, id_pessoa: 2000100, id_condominio: 1, data_entrada: null, data_saida: null, created_at: ha(100) };
      const { svc, prisma } = build({
        pessoas: [PESSOA],
        visitas: [visita],
        eventos: [
          ev({ id: 1, tipo_pessoa: 'visitante', id_pessoa: 1000100, id_visita: 1000100, id_pessoa_ref: 2000100, evento: 'entrada', timestamp: ha(50) }),
          ev({ id: 2, tipo_pessoa: 'visitante', id_pessoa: 2000100, evento: 'negado', timestamp: ha(60) }),
          ev({ id: 3, tipo_pessoa: 'prestador', id_pessoa: 2000100, id_pessoa_ref: 2000999, evento: 'negado', timestamp: ha(40) }),
          ev({ id: 4, tipo_pessoa: 'visitante', id_pessoa: null, id_visita: 1000100, evento: 'negado', timestamp: ha(30) }),
        ],
      });
      const lista = await svc.listAcessosPessoa('visitante', 2000100);
      const where = prisma.acessos_Facial.findMany.mock.calls[0][0].where;
      expect(JSON.stringify(where)).toContain('id_pessoa_ref');
      expect(JSON.stringify(where)).toContain('id_visita');
      expect(lista.map((a: any) => a.id).sort()).toEqual([1, 2, 4]);
    });

    it('listAcessosPessoa(visitante) legado: id_visitante + linha antiga', async () => {
      const { svc, prisma } = build({
        eventos: [
          ev({ id: 1, tipo_pessoa: 'prestador', id_pessoa: 5, id_visitante: 5, evento: 'entrada', timestamp: ha(10) }),
          ev({ id: 2, tipo_pessoa: 'visitante', id_pessoa: 5, evento: 'saida', timestamp: ha(20) }),
          ev({ id: 3, tipo_pessoa: 'visitante', id_pessoa: 6, id_visitante: 6, evento: 'negado', timestamp: ha(5) }),
        ],
      });
      const v = { id: 5, id_condominio: 1, nome: 'Velho', doc_identificacao: null, data_entrada: null, data_saida: null, created_at: ha(100) };
      prisma.visitantes.findUnique = jest.fn(async () => v);
      prisma.visitantes.findMany = jest.fn(async () => [v]);
      const lista = await svc.listAcessosPessoa('visitante', 5);
      expect(lista.map((a: any) => a.id).sort()).toEqual([1, 2]);
    });
  });
});
