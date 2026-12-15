/**
 * Conferência de um facial × nuvem (suporte remoto, Fase 3; regras do spec da etapa 2,
 * docs/superpowers/specs/2026-09-24-agente-etapa2-conferencia-facial-design.md).
 *
 * "Esperadas" = pessoas do condomínio com face_id, face_sync_status 'synced' e categoria permitida
 * no facial pelas Regras de Acesso. Faltando = esperadas fora do aparelho; sobrando = mesma regra da
 * varredura de fantasmas. `corrigir: false` nunca muda nada; lista incompleta nunca corrige.
 *
 * Mocks, sem banco e sem aparelho.
 */
import { nomeDoLockMysql } from '../common/lock-distribuido';

let FacialService: any;

describe('FacialService.conferirDispositivo', () => {
  beforeAll(() => {
    jest.useFakeTimers(); // neutraliza os setInterval/setTimeout do construtor
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => jest.useRealTimers());

  const DEVICE = (over: any = {}) => ({
    id: 7,
    id_condominio: 1,
    nome: 'Portão Social',
    tipo: 'facial',
    fabricante: 'intelbras',
    ativo: 1,
    ip: '10.0.0.9',
    porta: 80,
    api_user: 'admin',
    api_password: 'x',
    id_area_social: null,
    ...over,
  });

  type Linha = {
    id: number; nome: string; face_id: string | null; face_sync_status?: string | null; tipo?: string; is_prestador?: number;
    tipo_pessoa?: string; visitas?: any[];
  };

  /** findMany que respeita os filtros usados (face_id in / not null, face_sync_status). */
  const tabela = (linhas: Linha[]) =>
    jest.fn(async ({ where }: any = {}) =>
      linhas.filter((l) => {
        if (where?.face_id?.in && !where.face_id.in.includes(l.face_id)) return false;
        if (where?.id?.in && !where.id.in.includes(l.id)) return false;
        if (where?.face_id?.not === null && l.face_id == null) return false;
        if (where?.face_sync_status !== undefined && l.face_sync_status !== where.face_sync_status) return false;
        return true;
      }),
    );

  function build(o: {
    device?: any;
    idsNoAparelho?: string[] | Error;
    moradores?: Linha[];
    visitantes?: Linha[];
    prestadores?: Linha[];
    pessoas?: Linha[];
    regras?: any[];
    areasComReserva?: number[];
    lockOcupado?: boolean;
  }) {
    const device = o.device ?? DEVICE();
    const prisma: any = {
      isConnected: true,
      facial_Credenciais: {
        findMany: jest.fn(async () => []),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async (a: any) => a.data),
        update: jest.fn(async (a: any) => a.data),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      facial_Devices: {
        findUnique: jest.fn(async ({ where }: any) => (where.id === device.id ? device : null)),
        findMany: jest.fn(async ({ where }: any = {}) =>
          where?.id_area_social?.in?.includes(device.id_area_social) ? [{ id: device.id }] : [],
        ),
        update: jest.fn(async () => undefined),
      },
      areas_Sociais: { findMany: jest.fn(async () => (o.areasComReserva ?? []).map((id) => ({ id }))) },
      regras_Acesso: { findMany: jest.fn(async () => o.regras ?? []) },
      moradores: { findMany: tabela(o.moradores ?? []) },
      visitantes: { findMany: tabela(o.visitantes ?? []) },
      prestadores_servico: { findMany: tabela(o.prestadores ?? []) },
      pessoas: { findMany: tabela(o.pessoas ?? []) },
    };
    if (o.lockOcupado) {
      // GET_LOCK devolve 0: outra conferência/varredura está com o aparelho.
      prisma.queryRawDoLock = jest.fn(async () => [{ ok: 0 }]);
      prisma.$transaction = jest.fn(async (fn: any) => fn({ $queryRaw: prisma.queryRawDoLock }));
    }
    const client: any = {
      listUserIds: jest.fn(async () => {
        if (o.idsNoAparelho instanceof Error) throw o.idsNoAparelho;
        return o.idsNoAparelho ?? [];
      }),
      removeUsers: jest.fn(async () => undefined),
    };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const svc = new FacialService(
      prisma,
      client,
      { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn() } as any,
      auditoria as any,
      { shouldDebounce: jest.fn(() => false) } as any,
      { isOnline: jest.fn(() => true) } as any,
    );
    const sync = {
      morador: jest.spyOn(svc, 'syncMorador').mockResolvedValue({ ok: true } as any),
      visitante: jest.spyOn(svc, 'syncVisitante').mockResolvedValue({ ok: true } as any),
      prestador: jest.spyOn(svc, 'syncPrestadorServico').mockResolvedValue({ ok: true } as any),
      pessoa: jest.spyOn(svc, 'syncPessoa').mockResolvedValue({ ok: true } as any),
      tudo: jest.spyOn(svc, 'syncAllForCondominio').mockResolvedValue({ total: 3, started: true } as any),
    };
    return { svc, prisma, client, auditoria, sync };
  }

  const M = (id: number, nome: string, status: string | null = 'synced', tipo = 'morador'): Linha => ({
    id,
    nome,
    face_id: `morador_${id}`,
    face_sync_status: status,
    tipo,
  });

  it('conta aparelho, esperadas, faltando e sobrando sem mudar nada com corrigir: false', async () => {
    const { svc, client, sync, auditoria } = build({
      idsNoAparelho: ['morador_1', 'morador_99'],
      moradores: [M(1, 'Ana'), M(2, 'Bruno')],
    });

    const r = await svc.conferirDispositivo(7, { corrigir: false });

    expect(r).toMatchObject({
      noAparelho: 2,
      esperadas: 2,
      faltando: [{ face_id: 'morador_2', nome: 'Bruno', tipo: 'morador' }],
      sobrando: ['morador_99'],
      regravadas: 0,
      removidas: 0,
      recargaCompleta: false,
    });
    expect(r.erro).toBeUndefined();
    expect(client.removeUsers).not.toHaveBeenCalled();
    expect(sync.morador).not.toHaveBeenCalled();
    expect(sync.tudo).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('corrigir: pessoa synced ausente é regravada só naquele facial e a sobra sai', async () => {
    const { svc, client, sync } = build({
      idsNoAparelho: ['morador_1', 'morador_99'],
      moradores: [M(1, 'Ana'), M(2, 'Bruno')],
      prestadores: [{ id: 5, nome: 'Zelador', face_id: 'prestador_servico_5', face_sync_status: 'synced' }],
    });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.morador).toHaveBeenCalledTimes(1);
    expect(sync.morador).toHaveBeenCalledWith(2, expect.objectContaining({ deviceIds: [7] }));
    expect(sync.prestador).toHaveBeenCalledWith(5, expect.objectContaining({ deviceIds: [7] }));
    expect(client.removeUsers).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), ['morador_99']);
    expect(r).toMatchObject({ regravadas: 2, removidas: 1, recargaCompleta: false });
  });

  it('faltante que o sync tira (sem direito) conta como revogada, não regravada; skipped não conta', async () => {
    const { svc, sync } = build({
      idsNoAparelho: ['morador_1'],
      moradores: [M(1, 'Ana'), M(2, 'Bruno')],
      visitantes: [{ id: 3, nome: 'Visita vencida', face_id: 'visitante_3', face_sync_status: 'synced', is_prestador: 0 }],
      prestadores: [{ id: 5, nome: 'Zelador', face_id: 'prestador_servico_5', face_sync_status: 'synced' }],
    });
    sync.visitante.mockResolvedValue({ ok: true, removed: true, reason: 'nao_autorizado' } as any);
    sync.prestador.mockResolvedValue({ skipped: true, reason: 'no_facial_devices' } as any);

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r).toMatchObject({ regravadas: 1, revogadas: 1 });
  });

  it('remoção das sobras falhou: segue regravando e devolve as contagens com o erro', async () => {
    const { svc, client, sync } = build({ idsNoAparelho: ['morador_1', 'morador_99'], moradores: [M(1, 'Ana'), M(2, 'Bruno')] });
    client.removeUsers.mockRejectedValue(new Error('aparelho ocupado'));

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.morador).toHaveBeenCalledWith(2, expect.objectContaining({ deviceIds: [7] }));
    expect(r).toMatchObject({ regravadas: 1, removidas: 0, sobrandoTotal: 1 });
    expect(r.erro).toContain('aparelho ocupado');
  });

  describe('pessoas (modelagem Pessoas/Visitas)', () => {
    const antes = process.env.PESSOAS_MIGRATION_ENABLED;
    beforeEach(() => (process.env.PESSOAS_MIGRATION_ENABLED = 'true'));
    afterEach(() => {
      if (antes === undefined) delete process.env.PESSOAS_MIGRATION_ENABLED;
      else process.env.PESSOAS_MIGRATION_ENABLED = antes;
    });
    const visita = (is_prestador: number) => ({
      id: 100 + is_prestador, liberado: 1, bloqueado: 0, is_prestador,
      data_hora_inicio: new Date(Date.now() - 3600_000), data_hora_termino: new Date(Date.now() + 3600_000),
    });

    it('categoria vem da visita ativa (como no syncPessoa), não de tipo_pessoa', async () => {
      const { svc, sync } = build({
        idsNoAparelho: ['morador_1'],
        moradores: [M(1, 'Ana')],
        pessoas: [
          // Cadastro "de costume" visitante, mas hoje veio como prestador: esperado no facial só de prestador.
          { id: 8, nome: 'Eletricista', face_id: 'pessoa_8', face_sync_status: 'synced', tipo_pessoa: 'visitante', visitas: [visita(1)] },
          // Cadastro de prestador, visita comum hoje: não esperado.
          { id: 9, nome: 'Amigo', face_id: 'pessoa_9', face_sync_status: 'synced', tipo_pessoa: 'prestador', visitas: [visita(0)] },
          // Sem visita ativa: cai no tipo_pessoa.
          { id: 10, nome: 'Antigo', face_id: 'pessoa_10', face_sync_status: 'synced', tipo_pessoa: 'prestador', visitas: [] },
        ],
        regras: [{ permitir_morador: 1, permitir_visitante: 0, permitir_prestador: 1, permitir_funcionario: 0 }],
      });

      const r = await svc.conferirDispositivo(7, { corrigir: false });

      expect(r.faltando).toEqual([
        { face_id: 'pessoa_8', nome: 'Eletricista', tipo: 'prestador' },
        { face_id: 'pessoa_10', nome: 'Antigo', tipo: 'prestador' },
      ]);
      expect(sync.pessoa).not.toHaveBeenCalled();
    });
  });

  it('sem banco → erro, sem listar', async () => {
    const { svc, client, prisma } = build({ idsNoAparelho: ['morador_1'] });
    prisma.isConnected = false;

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.erro).toBe('banco indisponível');
    expect(client.listUserIds).not.toHaveBeenCalled();
  });

  it("face_sync_status = 'error' não é esperada nem regravada", async () => {
    const { svc, sync } = build({
      idsNoAparelho: ['morador_1'],
      moradores: [M(1, 'Ana'), M(2, 'Foto recusada', 'error')],
    });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.esperadas).toBe(1);
    expect(r.faltando).toEqual([]);
    expect(sync.morador).not.toHaveBeenCalled();
  });

  it('categoria negada pela Regra de Acesso do facial não conta como esperada', async () => {
    const { svc, sync } = build({
      idsNoAparelho: ['morador_1'],
      moradores: [M(1, 'Ana')],
      visitantes: [{ id: 3, nome: 'Visita', face_id: 'visitante_3', face_sync_status: 'synced', is_prestador: 0 }],
      // Regra ativa do facial: só morador.
      regras: [{ permitir_morador: 1, permitir_visitante: 0, permitir_prestador: 0, permitir_funcionario: 0 }],
    });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.esperadas).toBe(1);
    expect(r.faltando).toEqual([]);
    expect(sync.visitante).not.toHaveBeenCalled();
  });

  it('aparelho vazio com esperadas → recarga só daquele facial', async () => {
    const { svc, sync } = build({ idsNoAparelho: [], moradores: [M(1, 'Ana'), M(2, 'Bruno')] });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.tudo).toHaveBeenCalledWith(1, { onlyPending: false, deviceIds: [7] });
    expect(sync.morador).not.toHaveBeenCalled();
    expect(r).toMatchObject({ noAparelho: 0, esperadas: 2, recargaCompleta: true });
  });

  it('aparelho vazio sem esperadas → não faz nada', async () => {
    const { svc, sync, client } = build({ idsNoAparelho: [] });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.tudo).not.toHaveBeenCalled();
    expect(client.removeUsers).not.toHaveBeenCalled();
    expect(r).toMatchObject({ noAparelho: 0, esperadas: 0, recargaCompleta: false });
  });

  it('aparelho vazio com a carga do condomínio já rodando → erro claro, sem recarga', async () => {
    const { svc, sync } = build({ idsNoAparelho: [], moradores: [M(1, 'Ana')] });
    sync.tudo.mockResolvedValue({ alreadyRunning: true } as any);

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.recargaCompleta).toBe(false);
    expect(r.erro).toContain('já em andamento');
  });

  it('aparelho vazio com corrigir: false só informa', async () => {
    const { svc, sync } = build({ idsNoAparelho: [], moradores: [M(1, 'Ana')] });

    const r = await svc.conferirDispositivo(7, { corrigir: false });

    expect(sync.tudo).not.toHaveBeenCalled();
    expect(r).toMatchObject({ noAparelho: 0, esperadas: 1, recargaCompleta: false });
  });

  it('falha no listUserIds → nada removido/regravado e erro no resultado', async () => {
    const { svc, sync, client } = build({ idsNoAparelho: new Error('agente offline'), moradores: [M(1, 'Ana')] });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.erro).toContain('agente offline');
    expect(client.removeUsers).not.toHaveBeenCalled();
    expect(sync.morador).not.toHaveBeenCalled();
    expect(sync.tudo).not.toHaveBeenCalled();
  });

  it('respeita o limite de regravações por rodada (padrão 100)', async () => {
    const moradores = Array.from({ length: 130 }, (_, i) => M(i + 2, `Pessoa ${i + 2}`));
    const { svc, sync } = build({ idsNoAparelho: ['morador_1'], moradores: [M(1, 'Ana'), ...moradores] });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.morador).toHaveBeenCalledTimes(100);
    expect(r.regravadas).toBe(100);
    expect(r.faltandoTotal).toBe(130);
  });

  it('para de regravar quando passa do teto de tempo (o pedido de suporte expira em 5 min)', async () => {
    const { svc, sync } = build({ idsNoAparelho: ['morador_1'], moradores: [M(1, 'Ana'), M(2, 'B'), M(3, 'C'), M(4, 'D')] });
    // Cada regravação "leva" 2 min: depois da 2ª, o teto de 3 min já passou.
    sync.morador.mockImplementation(async () => {
      jest.setSystemTime(Date.now() + 2 * 60_000);
      return { ok: true } as any;
    });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.morador).toHaveBeenCalledTimes(2);
    expect(r.regravadas).toBe(2);
  });

  it('limite explícito', async () => {
    const { svc, sync } = build({ idsNoAparelho: ['morador_1'], moradores: [M(1, 'Ana'), M(2, 'B'), M(3, 'C'), M(4, 'D')] });

    await svc.conferirDispositivo(7, { corrigir: true, limite: 2 });

    expect(sync.morador).toHaveBeenCalledTimes(2);
  });

  it('listas do resultado são cortadas em 200 itens', async () => {
    const moradores = Array.from({ length: 250 }, (_, i) => M(i + 2, `Pessoa ${i + 2}`));
    const sobras = Array.from({ length: 230 }, (_, i) => `morador_${1000 + i}`);
    const { svc } = build({ idsNoAparelho: ['morador_1', ...sobras], moradores: [M(1, 'Ana'), ...moradores] });

    const r = await svc.conferirDispositivo(7, { corrigir: false });

    expect(r.faltando).toHaveLength(200);
    expect(r.sobrando).toHaveLength(200);
    expect(r).toMatchObject({ faltandoTotal: 250, sobrandoTotal: 230, esperadas: 251 });
  });

  it('facial de área com reserva: ninguém é esperado (nada regravado), mas a sobra sai', async () => {
    const { svc, sync, client } = build({
      device: DEVICE({ id_area_social: 3 }),
      areasComReserva: [3],
      idsNoAparelho: ['morador_1', 'morador_99'],
      moradores: [M(1, 'Ana'), M(2, 'Bruno')],
    });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.esperadas).toBe(0);
    expect(r.faltando).toEqual([]);
    expect(sync.morador).not.toHaveBeenCalled();
    expect(client.removeUsers).toHaveBeenCalledWith(expect.anything(), ['morador_99']);
  });

  it('facial de área com reserva vazio não dispara recarga', async () => {
    const { svc, sync } = build({
      device: DEVICE({ id_area_social: 3 }),
      areasComReserva: [3],
      idsNoAparelho: [],
      moradores: [M(1, 'Ana')],
    });

    await svc.conferirDispositivo(7, { corrigir: true });

    expect(sync.tudo).not.toHaveBeenCalled();
  });

  it('conferência já em andamento no aparelho → erro, sem listar nem mudar nada', async () => {
    const { svc, client, sync, prisma } = build({ lockOcupado: true, idsNoAparelho: ['morador_99'], moradores: [M(1, 'Ana')] });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.erro).toBe('conferência em andamento neste aparelho');
    expect(prisma.queryRawDoLock.mock.calls[0][1]).toBe(nomeDoLockMysql('facial:conferir:7'));
    expect(client.listUserIds).not.toHaveBeenCalled();
    expect(client.removeUsers).not.toHaveBeenCalled();
    expect(sync.morador).not.toHaveBeenCalled();
  });

  it.each([
    ['não é facial', { tipo: 'guarita' }],
    ['marca sem listagem', { fabricante: 'generico' }],
    ['desativado', { ativo: 0 }],
  ])('aparelho %s → erro, sem listar', async (_n, over) => {
    const { svc, client } = build({ device: DEVICE(over) });

    const r = await svc.conferirDispositivo(7, { corrigir: true });

    expect(r.erro).toBeTruthy();
    expect(client.listUserIds).not.toHaveBeenCalled();
  });

  describe('tickFantasmas usa o mesmo lock por aparelho', () => {
    it('aparelho com conferência em andamento é pulado pela varredura (nada listado nem removido)', async () => {
      const { svc, client, prisma } = build({ lockOcupado: true, idsNoAparelho: ['morador_99'] });
      prisma.facial_Devices.findMany = jest.fn(async () => [DEVICE()]);

      await svc.tickFantasmas();

      expect(prisma.queryRawDoLock.mock.calls[0][1]).toBe(nomeDoLockMysql('facial:conferir:7'));
      expect(client.listUserIds).not.toHaveBeenCalled();
      expect(client.removeUsers).not.toHaveBeenCalled();
    });

    it('lock que lança (ex.: pool esgotado) conta como falha do aparelho, sem remover nada', async () => {
      const { svc, client, prisma } = build({ idsNoAparelho: ['morador_99'] });
      prisma.facial_Devices.findMany = jest.fn(async () => [DEVICE()]);
      prisma.$transaction = jest.fn(async () => {
        throw new Error('Timed out fetching a new connection from the connection pool');
      });
      const estado = { definir: jest.fn(async () => undefined), listarPorPrefixo: jest.fn(async () => []), remover: jest.fn() };
      (svc as any)._estado = estado;

      await svc.tickFantasmas();

      expect(client.listUserIds).not.toHaveBeenCalled();
      expect(client.removeUsers).not.toHaveBeenCalled();
      expect(estado.definir).toHaveBeenCalledWith(
        'facial:fantasmas:1',
        expect.objectContaining({
          terminaisVarridos: 0,
          terminaisComFalha: [expect.objectContaining({ id: 7, erro: expect.stringContaining('connection pool') })],
        }),
        expect.any(Number),
      );
    });

    it('a varredura segue sem regravar quem falta (só remove sobras)', async () => {
      const { svc, client, prisma, sync } = build({ idsNoAparelho: ['morador_1', 'morador_99'], moradores: [M(1, 'Ana'), M(2, 'Bruno')] });
      prisma.facial_Devices.findMany = jest.fn(async () => [DEVICE()]);
      jest.spyOn(svc as any, 'revogarRostosIndevidos').mockResolvedValue(undefined);
      // 2º avistamento da regra da varredura horária (ver tick-fantasmas.spec).
      await (svc as any).estado.definir('facial:candidatos-fantasma:7', { morador_99: Date.now() - 31 * 60 * 1000 }, 3 * 60 * 60 * 1000);

      await svc.tickFantasmas();

      expect(client.removeUsers).toHaveBeenCalledWith(expect.anything(), ['morador_99']);
      expect(sync.morador).not.toHaveBeenCalled();
      expect(sync.tudo).not.toHaveBeenCalled();
    });
  });

  describe('corrigir só remove sobra cuja pessoa não existe mais', () => {
    it('pessoa que ainda existe (cadastro em andamento) e id sem tabela ficam aguardando; o resto sai', async () => {
      const { svc, client, auditoria } = build({
        // Usuário do instalador ('admin', '1') nem é sobra.
        idsNoAparelho: ['morador_1', 'morador_3', 'morador_99', 'visitante_5', 'admin', '1', 'pessoa_7', 'pessoa_8', 'prestador_servico_4'],
        moradores: [M(1, 'Ana'), { id: 3, nome: 'Carla', face_id: null, face_sync_status: 'pending', tipo: 'morador' }],
        pessoas: [{ id: 7, nome: 'Visita', face_id: null, face_sync_status: 'pending' }],
      });

      const r = await svc.conferirDispositivo(7, { corrigir: true });

      expect(client.removeUsers).toHaveBeenCalledTimes(1);
      expect(client.removeUsers.mock.calls[0][1]).toEqual(['morador_99', 'visitante_5', 'pessoa_8', 'prestador_servico_4']);
      expect(r).toMatchObject({
        removidas: 4,
        sobrandoTotal: 6,
        sobrandoAguardando: ['morador_3', 'pessoa_7'],
        sobrandoAguardandoTotal: 2,
      });
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'FANTASMAS_REMOVIDOS', detalhes: expect.objectContaining({ count: 4 }) }),
      );
    });

    it('Control iD: id interno (sem prefixo, a tabela não é conhecida) fica aguardando', async () => {
      const { svc, client } = build({ device: DEVICE({ fabricante: 'control_id' }), idsNoAparelho: ['4242'], moradores: [] });

      const r = await svc.conferirDispositivo(7, { corrigir: true });

      expect(client.removeUsers).not.toHaveBeenCalled();
      expect(r).toMatchObject({ sobrandoTotal: 1, sobrandoAguardando: ['4242'], sobrandoAguardandoTotal: 1 });
    });

    it('a existência é conferida no condomínio do aparelho', async () => {
      const { svc, prisma } = build({ idsNoAparelho: ['morador_1', 'morador_99'], moradores: [M(1, 'Ana')] });

      await svc.conferirDispositivo(7, { corrigir: true });

      const consulta = prisma.moradores.findMany.mock.calls.find((c: any[]) => c[0]?.where?.id?.in);
      expect(consulta[0].where).toEqual({ id: { in: [99] }, id_condominio: 1 });
    });

    it('todas as sobras aguardando → nada removido, sem auditoria', async () => {
      const { svc, client, auditoria } = build({
        idsNoAparelho: ['morador_3'],
        moradores: [{ id: 3, nome: 'Carla', face_id: null, face_sync_status: 'pending', tipo: 'morador' }],
      });

      const r = await svc.conferirDispositivo(7, { corrigir: true });

      expect(client.removeUsers).not.toHaveBeenCalled();
      expect(auditoria.registrar).not.toHaveBeenCalled();
      expect(r).toMatchObject({ removidas: 0, sobrandoAguardandoTotal: 1, sobrandoAguardando: ['morador_3'] });
    });

    it('consulta da existência falhou → tudo daquela tabela aguardando (nunca remove no escuro)', async () => {
      const { svc, client, prisma } = build({ idsNoAparelho: ['morador_99'], moradores: [] });
      prisma.moradores.findMany = jest.fn(async ({ where }: any = {}) => {
        if (where?.id?.in) throw new Error('banco caiu');
        return [];
      });

      const r = await svc.conferirDispositivo(7, { corrigir: true });

      expect(client.removeUsers).not.toHaveBeenCalled();
      expect(r.sobrandoAguardando).toEqual(['morador_99']);
    });

    it('conferencia.ver continua só leitura (sem consulta de existência nem aguardando)', async () => {
      const { svc, client, prisma } = build({ idsNoAparelho: ['morador_99'], moradores: [] });

      const r = await svc.conferirDispositivo(7, { corrigir: false });

      expect(client.removeUsers).not.toHaveBeenCalled();
      expect(prisma.moradores.findMany.mock.calls.some((c: any[]) => c[0]?.where?.id?.in)).toBe(false);
      expect(r.sobrandoAguardando).toBeUndefined();
      expect(r.sobrando).toEqual(['morador_99']);
    });

    it('remoção parcial: conta e audita o que saiu, com erro', async () => {
      const { svc, client, auditoria } = build({ idsNoAparelho: ['morador_98', 'morador_99'], moradores: [] });
      client.removeUsers.mockRejectedValue(Object.assign(new Error('prazo; o restante fica para a próxima rodada'), { removidos: 1 }));

      const r = await svc.conferirDispositivo(7, { corrigir: true });

      expect(r.removidas).toBe(1);
      expect(r.erro).toContain('prazo');
      expect(auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ detalhes: expect.objectContaining({ count: 1, tentados: 2, parcial: true }) }),
      );
    });
  });
});
