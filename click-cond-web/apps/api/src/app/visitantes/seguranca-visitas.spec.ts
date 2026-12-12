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
  it('prestador com janela recorrente (> 24 h) valendo: mantém', () => {
    expect(mantemLiberadoNaSaida({ is_prestador: 1, data_hora_inicio: new Date(Date.now() - D), data_hora_termino: new Date(Date.now() + 30 * D) })).toBe(true);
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

describe('atualizarPessoa — E4: bloquear só marca, desbloquear não religa', () => {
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

  // Segurança 11/12 (E4): substitui o A6. Desbloquear só tira `bloqueado` — não religa nada (pedido
  // negado, vaga revogada e código desativado continuam revogados). Bloquear só marca.
  it('desbloquear não religa nenhuma visita: só bloqueado=0, sem tocar liberado nem PIN', async () => {
    const { svc, prisma } = montar();
    await svc.atualizarPessoa(1, 20, { bloqueado: 0 } as any);
    expect(religadas(prisma)).toHaveLength(0);
    const datas = prisma.visitas.updateMany.mock.calls.map(([a]: any) => a.data);
    expect(datas).toHaveLength(1);
    expect(datas[0]).toEqual({ bloqueado: 0 });
    expect(prisma.visitas.updateMany.mock.calls[0][0].where).toEqual({ id_pessoa: 20 });
    // N1: rosto a reconciliar marcado na mesma escrita da Pessoa.
    expect(prisma.pessoas.update.mock.calls[0][0].data).toMatchObject({ bloqueado: 0, face_sync_status: 'pending' });
  });

  it('desbloqueio com is_prestador=1 junto: também não religa', async () => {
    const { svc, prisma } = montar();
    await svc.atualizarPessoa(1, 20, { bloqueado: 0, is_prestador: 1 } as any);
    expect(religadas(prisma)).toHaveLength(0);
  });

  it('bloquear só marca bloqueado (não zera liberado nem PIN) e grava pending', async () => {
    const { svc, prisma } = montar();
    prisma.pessoas.findUnique.mockResolvedValue({ id: 20, id_condominio: 1, nome: 'P', bloqueado: 0, tipo_pessoa: 'prestador' });
    await svc.atualizarPessoa(1, 20, { bloqueado: 1 } as any);
    const data = prisma.visitas.updateMany.mock.calls[0][0].data;
    expect(data).toEqual({ bloqueado: 1 });
    expect(prisma.pessoas.update.mock.calls[0][0].data).toMatchObject({ bloqueado: 1, face_sync_status: 'pending' });
  });
});
