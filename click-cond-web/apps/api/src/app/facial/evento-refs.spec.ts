/**
 * Eventos de acesso: origem e pessoa tipadas (plano 2026-11-30, T2).
 *
 * Cada escritor de `Acessos_Facial` no FacialService grava, além do legado
 * (`face_id`, `tipo_pessoa`, `id_pessoa` iguais a hoje), a origem do evento e o
 * id da pessoa na coluna do espaço certo (Moradores, Prestadores_servico,
 * Pessoas, Visitas, Visitantes, operador). Mocks, sem banco.
 */
let FacialService: any;

const MIN = 60 * 1000;

describe('FacialService — evento grava origem e pessoa tipadas', () => {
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
    confianca_minima: 0, id_area_social: null, nome: 'Facial Social', webhook_token: 'tok',
  };
  const QR = { ...FACIAL, id: 2, tipo: 'qrcode_reader', nome: 'Leitor QR' };
  const TAG = { ...FACIAL, id: 3, tipo: 'tag_reader', nome: 'Leitor Garagem' };
  const LPR = { ...FACIAL, id: 4, tipo: 'lpr', nome: 'Câmera LPR' };
  const PORTAO = { id: 20, id_condominio: 1, tipo: 'botoeira', ativo: 1, nome: 'Portão' };

  /** Mapa de tabelas com dados; cada `find*` filtra por igualdade simples dos campos do where. */
  function build(opts: {
    device?: any;
    moradores?: any[];
    prestadores?: any[];
    visitantes?: any[];
    pessoas?: any[];
    visitas?: any[];
    tags?: any[];
    veiculos?: any[];
    vagas?: any[];
    create?: jest.Mock;
  } = {}) {
    const device = opts.device ?? FACIAL;
    const casa = (row: any, where: any) =>
      Object.entries(where ?? {}).every(([k, f]: [string, any]) => {
        if (k === 'OR' || k === 'AND' || k === 'id_condominio') return true;
        if (f === undefined) return true;
        if (f && typeof f === 'object' && 'in' in f) return f.in.includes(row[k]);
        if (f && typeof f === 'object') return true;
        return row[k] === f;
      });
    const tabela = (linhas: any[] = [], incluir?: (r: any) => any) => ({
      findFirst: jest.fn(async ({ where }: any = {}) => {
        const r = linhas.find((l) => casa(l, where));
        return r ? (incluir ? incluir(r) : r) : null;
      }),
      findUnique: jest.fn(async ({ where }: any = {}) => {
        const r = linhas.find((l) => casa(l, where));
        return r ? (incluir ? incluir(r) : r) : null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) =>
        linhas.filter((l) => casa(l, where)).map((r) => (incluir ? incluir(r) : r)),
      ),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
      count: jest.fn(async () => 0),
    });
    const visitas = opts.visitas ?? [];
    const pessoas = (opts.pessoas ?? []).map((p) => ({ ...p }));
    const prisma: any = {
      isConnected: true,
      facial_Devices: {
        findFirst: jest.fn(async () => device),
        findUnique: jest.fn(async () => device),
        findMany: jest.fn(async () => [PORTAO]),
        count: jest.fn(async () => 1),
      },
      moradores: tabela(opts.moradores),
      prestadores_servico: tabela(opts.prestadores),
      visitantes: tabela(opts.visitantes),
      pessoas: tabela(pessoas, (p) => ({ ...p, visitas: visitas.filter((v) => v.id_pessoa === p.id) })),
      visitas: tabela(visitas, (v) => ({ ...v, pessoa: pessoas.find((p) => p.id === v.id_pessoa) ?? null })),
      tags: tabela(opts.tags),
      veiculos: tabela(opts.veiculos),
      vagas: { ...tabela(opts.vagas), findMany: jest.fn(async () => []) },
      acessos_Facial: {
        create: opts.create ?? jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
        findFirst: jest.fn(async () => null),
      },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      users: { findMany: jest.fn(async () => []) },
      reservas_Areas: { findFirst: jest.fn(async () => null) },
    };
    const client: any = {
      triggerRelay: jest.fn(async () => ({ ok: true })),
      enrollPerson: jest.fn(async () => ({ faceId: 'x' })),
      updatePerson: jest.fn(async () => undefined),
      removePerson: jest.fn(async () => undefined),
    };
    const accessState: any = {
      shouldDebounce: jest.fn(() => false),
      checkAntiPassback: jest.fn(() => 'allow'),
      hasPresenca: jest.fn(() => false),
      setPresenca: jest.fn(),
    };
    const realtime = { emitirPortaria: jest.fn() };
    const svc = new FacialService(
      prisma, client, { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn(() => null) } as any, { registrar: jest.fn() } as any,
      accessState, { isOnline: jest.fn(() => true) } as any, { assertCondominio: jest.fn() } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
      undefined, undefined, undefined, undefined, realtime as any,
    );
    jest.spyOn(svc as any, 'toConfig').mockImplementation((d: any) => d);
    jest.spyOn(svc as any, 'fetchPhotoAsBase64').mockResolvedValue('BASE64');
    jest.spyOn(svc as any, 'syncPessoa').mockResolvedValue(undefined);
    jest.spyOn(svc as any, 'syncVisitante').mockResolvedValue(undefined);
    return { svc, prisma, client, realtime };
  }

  const gravado = (prisma: any, i = 0) => prisma.acessos_Facial.create.mock.calls[i][0].data;
  const ler = (extra: Record<string, any>) => ({ timestamp: new Date().toISOString(), ...extra });

  const COLUNAS_PESSOA = ['id_morador', 'id_pessoa_ref', 'id_visita', 'id_visitante', 'id_prestador'];

  // Visita migrada liberada agora (janela de 4 h), ainda sem entrada.
  function visitaLiberada(extra: Record<string, unknown> = {}) {
    const agora = Date.now();
    return {
      id: 1000100, id_pessoa: 2000100, id_condominio: 1, id_apartamento: 101,
      is_visitante: 1, is_prestador: 0, liberado: 1, bloqueado: 0,
      codigo_acesso: '654321', tag_rfid: null, dias_semana: null,
      data_hora_inicio: new Date(agora - 10 * MIN),
      data_hora_termino: new Date(agora + 4 * 60 * MIN),
      data_entrada: null, data_saida: null, auth_status: null,
      created_at: new Date(agora - 10 * MIN),
      ...extra,
    };
  }
  const PESSOA = {
    id: 2000100, id_condominio: 1, nome: 'Vera Visita', tipo_pessoa: 'visitante',
    face_id: 'pessoa_2000100', bloqueado: 0,
  };

  // --------------------------------------------------------------- rosto
  describe('reconhecimento facial (external_id)', () => {
    it('external_id morador_X: origem facial, id_morador X, id_pessoa legado X', async () => {
      const { svc, prisma } = build({ moradores: [{ id: 12, id_condominio: 1, nome: 'Ana', tipo: 'morador', face_id: null }] });
      await svc.processWebhook('tok', ler({ external_id: 'morador_12' }));
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({
        origem: 'facial', id_morador: 12, id_pessoa: 12, tipo_pessoa: 'morador', face_id: 'morador_12', evento: 'entrada',
      }));
      expect(d.id_prestador).toBeUndefined();
    });

    it('external_id prestador_servico_X: tipo_pessoa funcionario com id_prestador X e sem id_morador', async () => {
      const { svc, prisma } = build({ prestadores: [{ id: 3, id_condominio: 1, nome: 'Zé Jardim', face_id: null }] });
      await svc.processWebhook('tok', ler({ external_id: 'prestador_servico_3' }));
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({ origem: 'facial', tipo_pessoa: 'funcionario', id_pessoa: 3, id_prestador: 3 }));
      expect(d.id_morador).toBeUndefined();
    });

    it('morador com tipo funcionario (face_id do Control iD): id_morador', async () => {
      const { svc, prisma } = build({
        moradores: [{ id: 15, id_condominio: 1, nome: 'Porteiro Morador', tipo: 'funcionario', face_id: '777' }],
      });
      await svc.processWebhook('tok', ler({ external_id: '777' }));
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({ origem: 'facial', tipo_pessoa: 'funcionario', id_pessoa: 15, id_morador: 15 }));
      expect(d.id_prestador).toBeUndefined();
    });

    it('visitante migrado, entrada liberada: id_visita = Visitas.id, id_pessoa_ref = Pessoas.id, id_pessoa legado = Visitas.id', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma } = build({ pessoas: [PESSOA], visitas: [visitaLiberada()] });
      await svc.processWebhook('tok', ler({ external_id: 'pessoa_2000100' }));
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({
        origem: 'facial', evento: 'entrada', tipo_pessoa: 'visitante',
        id_pessoa: 1000100, id_visita: 1000100, id_pessoa_ref: 2000100,
      }));
      expect(d.id_visitante).toBeUndefined();
    });

    it('visitante migrado negado sem visita ativa: id_pessoa_ref, id_visita null', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma } = build({ pessoas: [PESSOA], visitas: [] });
      await expect(svc.processWebhook('tok', ler({ external_id: 'pessoa_2000100' }))).rejects.toThrow(/nenhuma visita/);
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({
        evento: 'negado', origem: 'facial', id_pessoa: 2000100, id_pessoa_ref: 2000100,
      }));
      expect(d.id_visita).toBeUndefined();
    });

    it('flag desligada, visitante_X: id_visitante X', async () => {
      const agora = Date.now();
      const { svc, prisma } = build({
        visitantes: [{
          id: 5, id_condominio: 1, nome: 'Velho Visitante', is_prestador: 0, liberado: 1, bloqueado: 0,
          face_id: null, data_hora_inicio: new Date(agora - MIN), data_hora_termino: new Date(agora + 60 * MIN),
          data_entrada: null, data_saida: null, dias_semana: null, id_apartamento: null,
        }],
      });
      await svc.processWebhook('tok', ler({ external_id: 'visitante_5' }));
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({ origem: 'facial', evento: 'entrada', id_pessoa: 5, id_visitante: 5 }));
      expect(d.id_visita).toBeUndefined();
      expect(d.id_pessoa_ref).toBeUndefined();
    });

    it('flag desligada, visitante negado por falta de liberação: id_visitante X', async () => {
      const agora = Date.now();
      const { svc, prisma } = build({
        visitantes: [{
          id: 6, id_condominio: 1, nome: 'Sem Liberação', is_prestador: 0, liberado: 0, bloqueado: 0,
          face_id: null, data_hora_inicio: new Date(agora - MIN), data_hora_termino: new Date(agora + 60 * MIN),
          data_entrada: null, data_saida: null, dias_semana: null,
        }],
      });
      await expect(svc.processWebhook('tok', ler({ external_id: 'visitante_6' }))).rejects.toThrow(/não foi autorizada/);
      expect(gravado(prisma)).toEqual(expect.objectContaining({ evento: 'negado', origem: 'facial', id_pessoa: 6, id_visitante: 6 }));
    });

    it('não identificado: origem facial e nenhuma coluna de pessoa', async () => {
      const { svc, prisma } = build();
      await expect(svc.processWebhook('tok', ler({ external_id: 'morador_999' }))).rejects.toThrow();
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({ evento: 'negado', origem: 'facial', tipo_pessoa: 'desconhecido' }));
      for (const c of COLUNAS_PESSOA) expect(d[c]).toBeUndefined();
    });
  });

  // ------------------------------------------------------------------ QR
  describe('QR Code', () => {
    it('QR dinâmico negado: origem qrcode_dinamico e nenhuma coluna de pessoa', async () => {
      const { svc, prisma } = build({ device: QR });
      await expect(
        svc.processWebhook('tok', ler({ qrcode: 'P1' + 'A'.repeat(26) })),
      ).rejects.toThrow(/Acesso negado/);
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({ evento: 'negado', origem: 'qrcode_dinamico', tipo_pessoa: 'desconhecido' }));
      for (const c of COLUNAS_PESSOA) expect(d[c]).toBeUndefined();
    });

    it('QR estático do morador: origem qrcode', async () => {
      const { svc, prisma } = build({
        device: QR,
        moradores: [{ id: 12, id_condominio: 1, nome: 'Ana', tipo: 'morador', qrcode_acesso: 'QR-ANA-FORTE-0001' }],
      });
      await svc.processWebhook('tok', ler({ qrcode: 'QR-ANA-FORTE-0001' }));
      expect(gravado(prisma)).toEqual(expect.objectContaining({ origem: 'qrcode', id_morador: 12, id_pessoa: 12 }));
    });

    it('PIN da visita lido como QR: origem pin e id_visita', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma } = build({ device: QR, pessoas: [PESSOA], visitas: [visitaLiberada()] });
      await svc.processWebhook('tok', ler({ external_id: '654321' }));
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({
        origem: 'pin', evento: 'entrada', id_visita: 1000100, id_pessoa_ref: 2000100, id_pessoa: 1000100, face_id: '654321',
      }));
    });

    it('PIN da visita negado por validade futura: origem pin, id_pessoa_ref e id_visita da credencial', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const futura = visitaLiberada({ data_hora_inicio: new Date(Date.now() + 60 * MIN) });
      const { svc, prisma } = build({ device: QR, pessoas: [PESSOA], visitas: [futura] });
      await expect(svc.processWebhook('tok', ler({ external_id: '654321' }))).rejects.toThrow(/ainda não iniciou/);
      expect(gravado(prisma)).toEqual(expect.objectContaining({
        evento: 'negado', origem: 'pin', id_pessoa: 2000100, id_pessoa_ref: 2000100, id_visita: 1000100,
      }));
    });
  });

  // ----------------------------------------------------------- tag / placa
  describe('tag e placa', () => {
    it('tag do veículo: origem tag e id_morador do dono', async () => {
      const ANA = { id: 11, nome: 'Ana', tipo: 'morador', id_condominio: 1 };
      const { svc, prisma } = build({
        device: TAG,
        tags: [{ id: 70, codigo: 'ABC999', ativo: 1, veiculos: [{ id: 5, ativo: 1, morador: ANA }] }],
      });
      await svc.processWebhook('tok', ler({ card_uid: 'ABC999' }));
      expect(gravado(prisma)).toEqual(expect.objectContaining({ origem: 'tag', id_morador: 11, id_pessoa: 11, face_id: 'ABC999' }));
    });

    it('LPR: origem placa e id_morador do dono do veículo', async () => {
      const ANA = { id: 11, nome: 'Ana', tipo: 'morador', id_condominio: 1 };
      const { svc, prisma } = build({ device: LPR });
      prisma.veiculos.findMany = jest.fn(async () => [{ id: 5, placa: 'ABC1D23', morador: { ...ANA, apartamento: '101' } }]);
      await svc.processWebhook('tok', ler({ placa: 'ABC1D23' }));
      expect(gravado(prisma)).toEqual(expect.objectContaining({ origem: 'placa', id_morador: 11, face_id: 'ABC1D23' }));
    });

    it('LPR pela vaga da visita: id_pessoa_ref da Pessoa e id_visita da vaga no negado', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      // A Pessoa da vaga não tem visita ativa agora: nega e registra a Pessoa e a Visita da vaga.
      const { svc, prisma } = build({ device: LPR, pessoas: [PESSOA], visitas: [] });
      prisma.veiculos.findMany = jest.fn(async () => []);
      prisma.vagas.findFirst = jest.fn(async () => ({
        id: 9, placa: 'ABC1D23', visitante: null, beneficiario: null, titular: { id: 1, nome: 'T', tipo: 'morador' },
        visita: { id: 1000100, is_prestador: 0, pessoa: { id: 2000100, nome: 'Vera Visita' } },
      }));
      await expect(svc.processWebhook('tok', ler({ placa: 'ABC1D23' }))).rejects.toThrow(/nenhuma visita/);
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({
        evento: 'negado', origem: 'placa', id_pessoa: 2000100, id_pessoa_ref: 2000100, id_visita: 1000100,
      }));
      expect(d.id_visitante).toBeUndefined();
    });

    it('LPR pela vaga do visitante legado: id_visitante', async () => {
      const { svc, prisma } = build({ device: LPR });
      prisma.veiculos.findMany = jest.fn(async () => []);
      prisma.vagas.findFirst = jest.fn(async () => ({
        id: 9, placa: 'ABC1D23', visita: null, beneficiario: null, titular: { id: 1, nome: 'T', tipo: 'morador' },
        visitante: { id: 44, is_prestador: 0, nome: 'Velho' },
      }));
      // Visitantes.findUnique(44) não existe no mock → NotFound (sem evento); confere via resolverPlaca.
      const r = await (svc as any).resolverPlaca('ABC1D23', 1, new Date());
      expect(r).toEqual(expect.objectContaining({ espaco: 'visitante_legado', idPessoa: 44 }));
      expect(r.idVisita).toBeUndefined();
      void prisma;
    });

    it('ponte: o evento da botoeira herda origem e refs da leitura', async () => {
      const ANA = { id: 11, nome: 'Ana', tipo: 'morador', id_condominio: 1 };
      const { svc, prisma } = build({
        device: TAG,
        tags: [{ id: 70, codigo: 'ABC999', ativo: 1, veiculos: [{ id: 5, ativo: 1, morador: ANA }] }],
      });
      await svc.processWebhook('tok', ler({ card_uid: 'ABC999' }));
      expect(prisma.acessos_Facial.create).toHaveBeenCalledTimes(2);
      expect(gravado(prisma, 1)).toEqual(expect.objectContaining({
        id_device: 20, evento: 'acionado_auto', origem: 'tag', id_morador: 11, id_pessoa: 11,
      }));
    });

    it('ponte do PIN da visita migrada: origem pin, id_pessoa_ref e id_visita (id_pessoa legado = Pessoa)', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma } = build({ device: QR, pessoas: [PESSOA], visitas: [visitaLiberada()] });
      await svc.processWebhook('tok', ler({ external_id: '654321' }));
      expect(gravado(prisma, 1)).toEqual(expect.objectContaining({
        id_device: 20, evento: 'acionado_auto', origem: 'pin', id_pessoa: 2000100, id_pessoa_ref: 2000100, id_visita: 1000100,
      }));
    });
  });

  // ------------------------------------------------- aberturas pela nuvem
  describe('aberturas sem leitura', () => {
    const BOTOEIRA = { id: 20, id_condominio: 1, tipo: 'botoeira', ativo: 1, nome: 'Portão', id_area_social: null };

    it('triggerDevice: origem manual; tipo_sub funcionario_portaria → id_operador_portaria', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.triggerDevice(20, { sub: 7, nome: 'Porteiro', tipo_sub: 'funcionario_portaria' });
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({
        origem: 'manual', face_id: 'trigger_manual', tipo_pessoa: 'operador', id_pessoa: 7, id_operador_portaria: 7,
      }));
      expect(d.id_operador_user).toBeUndefined();
    });

    it('triggerDevice: sem tipo_sub → id_operador_user', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.triggerDevice(20, { sub: 3, nome: 'Síndico' });
      const d = gravado(prisma);
      expect(d).toEqual(expect.objectContaining({ origem: 'manual', id_operador_user: 3, id_pessoa: 3 }));
      expect(d.id_operador_portaria).toBeUndefined();
    });

    it('abrirDispositivoInterno sem refs: interfone:pedido:5 vira origem portaria_virtual e id_pedido 5', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.abrirDispositivoInterno(20, {
        origem: 'interfone', tipoPessoa: 'visitante', idPessoa: null, nomePessoa: 'Fulano', credencial: 'interfone:pedido:5',
      });
      expect(gravado(prisma)).toEqual(expect.objectContaining({
        origem: 'portaria_virtual', id_pedido: 5, face_id: 'interfone:pedido:5', evento: 'acionado_auto',
      }));
    });

    it('abrirDispositivoInterno com refs: grava id_chamada, id_visita e id_pessoa_ref do ctx', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.abrirDispositivoInterno(20, {
        origem: 'interfone', tipoPessoa: 'visitante', idPessoa: 2000100, nomePessoa: 'Fulano',
        credencial: 'interfone:portaria:64',
        refs: { id_chamada: 64, id_visita: 1000100, id_pessoa_ref: 2000100 },
      });
      expect(gravado(prisma)).toEqual(expect.objectContaining({
        origem: 'portaria_interfone', id_chamada: 64, id_visita: 1000100, id_pessoa_ref: 2000100,
        id_pessoa: 2000100, face_id: 'interfone:portaria:64',
      }));
    });

    it('abrirDispositivoInterno direto pelo interfone com refs da chamada: interfone_direto + id_chamada', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.abrirDispositivoInterno(20, {
        origem: 'interfone', tipoPessoa: 'visitante', nomePessoa: 'Interfone 101',
        refs: { origem: 'interfone_direto', id_chamada: 80 },
      });
      expect(gravado(prisma)).toEqual(expect.objectContaining({ origem: 'interfone_direto', id_chamada: 80, face_id: 'interfone' }));
    });

    it('delivery_portao: origem delivery_portao', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.abrirDispositivoInterno(20, {
        origem: 'delivery_portao', tipoPessoa: 'entregador', idPessoa: null, nomePessoa: 'Entregador', credencial: 'delivery:4',
      });
      expect(gravado(prisma)).toEqual(expect.objectContaining({ origem: 'delivery_portao', face_id: 'delivery:4' }));
    });

    it('registrarAberturaExterna (DTMF): mesma origem e refs do ctx', async () => {
      const { svc, prisma } = build({ device: BOTOEIRA });
      await svc.registrarAberturaExterna(20, {
        origem: 'interfone', tipoPessoa: 'visitante', idPessoa: 2000100, nomePessoa: 'Fulano', nota: 'DTMF',
        credencial: 'interfone:morador:9', refs: { id_chamada: 9, id_pessoa_ref: 2000100 },
      });
      expect(gravado(prisma)).toEqual(expect.objectContaining({
        origem: 'morador_interfone', id_chamada: 9, id_pessoa_ref: 2000100, face_id: 'interfone:morador:9',
      }));
    });
  });

  // ------------------------------------------ aviso ao Monitoramento
  describe('acesso:liberado (de onde a pessoa veio)', () => {
    const BOTOEIRA = { ...PORTAO, id_area_social: null };
    const assentar = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
    const liberados = async (realtime: any) => {
      await assentar();
      return realtime.emitirPortaria.mock.calls.filter((c: any[]) => c[1] === 'acesso:liberado').map(([cond, , d]: any[]) => ({ cond, ...d }));
    };
    const ANA = { id: 12, id_condominio: 1, nome: 'Ana', tipo: 'morador', face_id: null, apartamento: '12' };

    it('rosto no terminal: avisa pela porta dele e o acesso:reconhecido continua saindo', async () => {
      const { svc, realtime } = build({ moradores: [ANA] });
      await svc.processWebhook('tok', ler({ external_id: 'morador_12' }));
      expect(await liberados(realtime)).toEqual([expect.objectContaining({
        cond: 1, id_device: 1, sentido: 'entrada', origem: 'rosto',
        pessoa: { chave: 'morador:12', tipo: 'morador', nome: 'Ana', unidade: { bloco: null, apto: '12' } },
      })]);
      expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'acesso:reconhecido', expect.objectContaining({ id_device: 1 }));
    });

    it('PIN no leitor: um aviso só, pelo portão que abriu, sem o PIN', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, realtime } = build({ device: QR, pessoas: [PESSOA], visitas: [visitaLiberada()] });
      await svc.processWebhook('tok', ler({ external_id: '654321' }));
      const r = await liberados(realtime);
      expect(r).toEqual([expect.objectContaining({
        id_device: 20, sentido: 'entrada', origem: 'pin', pessoa: expect.objectContaining({ chave: 'pessoa:2000100', nome: 'Vera Visita' }),
      })]);
      expect(JSON.stringify(r)).not.toContain('654321');
    });

    it('QR do morador com o portão falhando: nada abriu, nada avisa', async () => {
      const { svc, client, realtime } = build({ device: QR, moradores: [{ ...ANA, qrcode_acesso: 'QR-ANA-FORTE-0001' }] });
      client.triggerRelay.mockResolvedValue({ ok: false, error: 'sem resposta' });
      await svc.processWebhook('tok', ler({ qrcode: 'QR-ANA-FORTE-0001' }));
      expect(await liberados(realtime)).toEqual([]);
    });

    it('porteiro: abriu avisa sem nome; falhou não avisa', async () => {
      const { svc, client, realtime } = build({ device: BOTOEIRA });
      await svc.triggerDevice(20, { sub: 7, nome: 'Carlos', tipo_sub: 'funcionario_portaria' });
      expect(await liberados(realtime)).toEqual([expect.objectContaining({ id_device: 20, origem: 'porteiro', sentido: null, pessoa: null })]);
      realtime.emitirPortaria.mockClear();
      client.triggerRelay.mockResolvedValue({ ok: false, error: 'sem resposta' });
      await expect(svc.triggerDevice(20, { sub: 7, nome: 'Carlos' })).rejects.toThrow(/Falha ao acionar/);
      expect(await liberados(realtime)).toEqual([]);
    });

    it('interfone liberou pelo terminal, que manda também o "porta aberta" sem pessoa e o rosto dela: um aviso só', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma, realtime } = build({ pessoas: [PESSOA], visitas: [visitaLiberada({ data_entrada: new Date() })] });
      await svc.abrirDispositivoInterno(1, {
        origem: 'interfone', tipoPessoa: 'visitante', idPessoa: 2000100, nomePessoa: 'Vera Visita',
        credencial: 'interfone:pedido:5', refs: { id_visita: 1000100, id_pessoa_ref: 2000100 },
      });
      await svc.processWebhook('tok', ler({ event: 'door_open' }));
      await expect(svc.processWebhook('tok', ler({ external_id: 'pessoa_2000100' }))).resolves.toMatchObject({ mesmaPassagem: true });
      expect(prisma.acessos_Facial.create).toHaveBeenCalledTimes(1);
      expect(await liberados(realtime)).toEqual([expect.objectContaining({ origem: 'portaria_virtual' })]);
    });

    it('entrada já marcada pela portaria e o terminal abre pelo rosto: avisa, mesmo sem gravar outro acesso', async () => {
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const { svc, prisma, realtime } = build({ pessoas: [PESSOA], visitas: [visitaLiberada({ data_entrada: new Date(Date.now() - 40_000) })] });
      await svc.processWebhook('tok', ler({ external_id: 'pessoa_2000100' }));
      expect(prisma.acessos_Facial.create).not.toHaveBeenCalled();
      expect(await liberados(realtime)).toEqual([expect.objectContaining({ origem: 'rosto', sentido: 'entrada' })]);
    });

    it('reenvio do agente de um acesso antigo: grava e não avisa', async () => {
      const { svc, prisma, realtime } = build({ moradores: [ANA] });
      await svc.processWebhook('tok', ler({ external_id: 'morador_12', backlog: true, timestamp: new Date(Date.now() - 60_000).toISOString() }));
      expect(prisma.acessos_Facial.create).toHaveBeenCalledTimes(1);
      expect(await liberados(realtime)).toEqual([]);
    });

    it('cadastro apagado no meio do caminho: avisa que abriu, sem dizer quem', async () => {
      const create = jest.fn()
        .mockRejectedValueOnce(Object.assign(new Error('fk'), { code: 'P2003' }))
        .mockImplementation(async ({ data }: any) => ({ id: 2, ...data }));
      const { svc, realtime } = build({ create, moradores: [ANA] });
      await svc.processWebhook('tok', ler({ external_id: 'morador_12' }));
      expect(await liberados(realtime)).toEqual([expect.objectContaining({ origem: 'rosto', pessoa: null })]);
    });

    it('tempo real fora do ar ou unidade que não responde: a porta abre e o acesso é gravado sem esperar', async () => {
      const { svc, prisma, realtime } = build({ device: { ...FACIAL }, moradores: [ANA] });
      realtime.emitirPortaria.mockImplementation(() => { throw new Error('caiu'); });
      await expect(svc.processWebhook('tok', ler({ external_id: 'morador_12' }))).resolves.toMatchObject({ ok: true });
      const outro = build({ device: BOTOEIRA });
      outro.prisma.interfone_Pedidos = { findFirst: jest.fn(() => new Promise(() => undefined)) };
      await expect(outro.svc.abrirDispositivoInterno(20, {
        origem: 'interfone', tipoPessoa: 'visitante', nomePessoa: 'Fulano', credencial: 'interfone:pedido:5',
      })).resolves.toEqual({ ok: true });
      expect(outro.prisma.interfone_Pedidos.findFirst).toHaveBeenCalled();
      expect(prisma.acessos_Facial.create).toHaveBeenCalledTimes(1);
    });
  });

  // ---------------------------------------------------------- FK (P2003)
  describe('cadastro apagado no meio do caminho (P2003)', () => {
    const erroFk = () => Object.assign(new Error('Foreign key constraint failed on the field: `fk_acfac_morador`'), { code: 'P2003' });

    it('registrarEvento: P2003 regrava só com a origem e o webhook não falha', async () => {
      const create = jest.fn()
        .mockRejectedValueOnce(erroFk())
        .mockImplementation(async ({ data }: any) => ({ id: 2, ...data }));
      const { svc, prisma } = build({
        create,
        moradores: [{ id: 12, id_condominio: 1, nome: 'Ana', tipo: 'morador', face_id: null }],
      });
      const res = await svc.processWebhook('tok', ler({ external_id: 'morador_12' }));
      expect(res).toEqual(expect.objectContaining({ ok: true, evento: 'entrada' }));
      expect(prisma.acessos_Facial.create).toHaveBeenCalledTimes(2);
      const primeira = gravado(prisma, 0);
      const segunda = gravado(prisma, 1);
      expect(primeira.id_morador).toBe(12);
      // Legado igual; só os ids tipados saem.
      expect(segunda).toEqual(expect.objectContaining({
        origem: 'facial', id_pessoa: 12, tipo_pessoa: 'morador', face_id: 'morador_12', evento: 'entrada', nome_pessoa: 'Ana',
      }));
      for (const c of COLUNAS_PESSOA) expect(segunda[c]).toBeUndefined();
    });

    it('P2003 também na abertura do interfone: o evento é gravado sem os ids', async () => {
      const create = jest.fn()
        .mockRejectedValueOnce(erroFk())
        .mockImplementation(async ({ data }: any) => ({ id: 2, ...data }));
      const { svc, prisma } = build({ create, device: { ...PORTAO, id_area_social: null } });
      const r = await svc.abrirDispositivoInterno(20, {
        origem: 'interfone', tipoPessoa: 'visitante', idPessoa: 2000100, nomePessoa: 'Fulano',
        credencial: 'interfone:pedido:5', refs: { id_visita: 1000100, id_pessoa_ref: 2000100 },
      });
      expect(r).toEqual({ ok: true });
      const segunda = gravado(prisma, 1);
      expect(segunda).toEqual(expect.objectContaining({ origem: 'portaria_virtual', id_pessoa: 2000100, face_id: 'interfone:pedido:5' }));
      expect(segunda.id_pedido).toBeUndefined();
      expect(segunda.id_visita).toBeUndefined();
      expect(segunda.id_pessoa_ref).toBeUndefined();
    });

    it('outro erro do banco continua propagando como hoje (sem regravar)', async () => {
      const create = jest.fn().mockRejectedValue(Object.assign(new Error('timeout'), { code: 'P1008' }));
      const { svc } = build({ create });
      await expect(
        (svc as any).registrarEvento(FACIAL, {
          face_id: 'x', tipo_pessoa: 'morador', id_pessoa: 1, nome_pessoa: 'A', evento: 'entrada', refs: { origem: 'facial', id_morador: 1 },
        }),
      ).rejects.toThrow('timeout');
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('refs inválidas não chegam ao INSERT (origem fora da lista, id <= 0)', async () => {
      const { svc, prisma } = build();
      await (svc as any).registrarEvento(FACIAL, {
        face_id: 'x', tipo_pessoa: 'morador', id_pessoa: 1, nome_pessoa: 'A', evento: 'entrada',
        refs: { origem: 'botoeira', id_morador: 0, id_visita: -3 },
      });
      const d = gravado(prisma);
      expect(d.origem).toBeUndefined();
      expect(d.id_morador).toBeUndefined();
      expect(d.id_visita).toBeUndefined();
    });
  });
});
