import { VisitantesService, mantemLiberadoNaSaida } from './visitantes.service';

/**
 * Segurança 11/12 (auditoria seg-visitas): nenhum acesso continua valendo depois que deveria acabar.
 */
const H = 60 * 60 * 1000;
const D = 24 * H;

describe('mantemLiberadoNaSaida — A2: prestador segue a regra do visitante', () => {
  it('prestador sem término: não mantém', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 1 })).toBe(false);
  });
  it('prestador de um dia (termina hoje): não mantém', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 1, data_hora_termino: new Date(Date.now() + 60_000) }, Date.now())).toBe(
      mantemLiberadoNaSaida({ dias_semana: 'seg', data_hora_termino: new Date(Date.now() + 60_000) }, Date.now()),
    );
    expect(mantemLiberadoNaSaida({ is_prestador: 1, data_hora_termino: new Date(Date.now() - 60_000) })).toBe(false);
  });
  it('prestador que vale além de hoje: mantém', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 1, data_hora_termino: new Date(Date.now() + 30 * D) })).toBe(true);
  });
  it('prestador de um dia com vaga vigente: mantém', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 1 }, Date.now(), true)).toBe(true);
  });
});

describe('validar PIN — A1: visita sem término não vale', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });
  const base = (extra: Record<string, unknown> = {}) => ({
    id: 1000009, id_condominio: 1, codigo_acesso: '123456', data_saida: null, data_entrada: null,
    bloqueado: 0, liberado: 1, is_visitante: 1, is_prestador: 0, dias_semana: null,
    data_hora_inicio: new Date(Date.now() - 6 * H), data_hora_termino: null,
    ...extra,
  });
  function pessoasVisitas(extra: Record<string, unknown> = {}) {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const prisma: any = {
      isConnected: true,
      pessoas: {},
      visitas: {
        findFirst: jest.fn(async () => ({
          ...base(extra),
          pessoa: { nome: 'QA', bloqueado: 0, doc_identificacao: null, foto_documento: null, foto_pessoa: null },
          apartamento: { bloco: 'A', apto: '106' }, criadoPor: null,
        })),
      },
    };
    return new VisitantesService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  }
  function legado(extra: Record<string, unknown> = {}) {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const prisma: any = {
      isConnected: true,
      visitantes: {
        findFirst: jest.fn(async () => ({
          ...base(extra), nome: 'QA', doc_identificacao: null, foto_documento: null, foto_pessoa: null,
          apartamento: { bloco: 'A', apto: '106' }, criadoPor: null,
        })),
      },
    };
    return new VisitantesService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  }
  describe.each([['Pessoas/Visitas', pessoasVisitas], ['legado', legado]])('%s', (_, svc) => {
    it('fora, sem término: expirado (antes dizia ATIVO para sempre)', async () => {
      await expect(svc().validarCodigo(1, '123456')).rejects.toThrow(/expirou/);
    });
    it('dentro, sem término: ainda valida para a SAÍDA', async () => {
      const r: any = await svc({ data_entrada: new Date(Date.now() - H) }).validarCodigo(1, '123456');
      expect(r.acao).toBe('saida');
    });
  });
});

describe('atualizarPessoa — A6: desbloquear só religa visitas vigentes', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });
  function montar(tipo: 'visitante' | 'prestador' = 'prestador') {
    const prisma: any = {
      isConnected: true,
      pessoas: {
        findUnique: jest.fn(async () => ({ id: 20, id_condominio: 1, nome: 'P', bloqueado: 1, tipo_pessoa: tipo })),
        update: jest.fn(async () => ({})),
      },
      visitas: { updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const svc = new VisitantesService(
      prisma, {} as any, { isDataUrl: () => false } as any, {} as any, { registrar: jest.fn() } as any, {} as any,
      { emitToCondominio: jest.fn() } as any,
    );
    jest.spyOn(svc as any, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    return { svc, prisma };
  }
  const religadas = (prisma: any) =>
    prisma.visitas.updateMany.mock.calls.filter(([a]: any) => a.data.liberado === 1).map(([a]: any) => a.where);

  it('desbloqueio por registro: religa só prestador com término futuro', async () => {
    const { svc, prisma } = montar();
    const antes = Date.now();
    await svc.atualizarPessoa(1, 20, { bloqueado: 0 } as any);
    const w = religadas(prisma);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ id_pessoa: 20, is_prestador: 1, data_hora_termino: { gt: expect.any(Date) } });
    expect(w[0].data_hora_termino.gt.getTime()).toBeGreaterThanOrEqual(antes);
    // Todas as outras perdem a liberação (nenhuma fica com liberado intocado): bloqueado=0 em todas.
    const todas = prisma.visitas.updateMany.mock.calls.map(([a]: any) => a.data.bloqueado);
    expect(todas.every((b: number) => b === 0)).toBe(true);
  });

  // Regressões 11/12 (ponto 12): no SQL, `is_prestador <> 1` não pega NULL — a linha com
  // is_prestador nulo e término futuro ficava fora dos dois updateMany (bloqueado antigo).
  it('desbloqueio por registro: o complemento pega is_prestador NULL', async () => {
    const { svc, prisma } = montar();
    await svc.atualizarPessoa(1, 20, { bloqueado: 0 } as any);
    const desliga = prisma.visitas.updateMany.mock.calls.map(([a]: any) => a).find((a: any) => a.data.liberado === 0);
    expect(desliga.where.OR).toEqual(expect.arrayContaining([{ is_prestador: null }, { is_prestador: { not: 1 } }]));
  });

  it('desbloqueio com is_prestador=1 junto: também só as vigentes', async () => {
    const { svc, prisma } = montar();
    await svc.atualizarPessoa(1, 20, { bloqueado: 0, is_prestador: 1 } as any);
    const w = religadas(prisma);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ id_pessoa: 20, data_hora_termino: { gt: expect.any(Date) } });
  });
});
