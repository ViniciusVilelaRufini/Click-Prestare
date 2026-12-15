import type { FacialDeviceClientService } from './facial-device-client.service';
import { numeroQrFacial } from './credencial-facial.util';
import { ConflitoIdNoAparelhoError } from './facial-device-client.service';

/**
 * PIN e QR do visitante no terminal facial (spec 5.1): um usuário só por visitante no aparelho,
 * ID = PIN, senha = PIN, cartão = número do QR do facial; `Facial_Credenciais` registra o que foi
 * gravado e é a fonte da remoção.
 */
let FacialService: any;

describe('FacialService: credencial (PIN/QR) no terminal facial', () => {
  const envAntes = process.env.FACIAL_QR_SEGREDO;
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    process.env.FACIAL_QR_SEGREDO = 'segredo-de-teste';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    if (envAntes === undefined) delete process.env.FACIAL_QR_SEGREDO;
    else process.env.FACIAL_QR_SEGREDO = envAntes;
  });

  // Tabela Facial_Credenciais em memória (o repositório real roda sobre ela).
  let linhas: any[];
  let seq: number;
  const casa = (l: any, where: any = {}) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('in' in v) return v.in.includes(l[k]);
        if ('not' in v) return l[k] !== v.not;
      }
      return l[k] === v;
    });
  const ordenar = (arr: any[], orderBy?: any) =>
    orderBy?.id === 'desc' ? [...arr].sort((a, b) => b.id - a.id) : [...arr].sort((a, b) => a.id - b.id);
  const facialCredenciais = {
    findFirst: jest.fn(async ({ where, orderBy }: any) => ordenar(linhas.filter((l) => casa(l, where)), orderBy)[0] ?? null),
    findMany: jest.fn(async ({ where, orderBy }: any) => ordenar(linhas.filter((l) => casa(l, where)), orderBy)),
    create: jest.fn(async ({ data }: any) => {
      const l = { id: ++seq, criado_em: new Date(), removido_em: null, erro: null, ...data };
      linhas.push(l);
      return l;
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const l = linhas.find((x) => x.id === where.id);
      Object.assign(l, data);
      return l;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const alvo = linhas.filter((l) => casa(l, where));
      alvo.forEach((l) => Object.assign(l, data));
      return { count: alvo.length };
    }),
  };

  const mockPrisma: any = {
    pessoas: { findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    facial_Devices: { findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn(async () => ({ count: 1 })) },
    moradores: { findMany: jest.fn().mockResolvedValue([]) },
    visitantes: { findMany: jest.fn().mockResolvedValue([]) },
    prestadores_servico: { findMany: jest.fn().mockResolvedValue([]) },
    facial_Credenciais: facialCredenciais,
    vagas: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    regras_Acesso: { findMany: jest.fn().mockResolvedValue([]) },
    isConnected: true,
  };
  const client: jest.Mocked<
    Pick<FacialDeviceClientService, 'enrollPerson' | 'updatePerson' | 'removePerson' | 'listUserIds' | 'removeUsers'>
  > = {
    enrollPerson: jest.fn(),
    updatePerson: jest.fn(),
    removePerson: jest.fn(),
    listUserIds: jest.fn(),
    removeUsers: jest.fn(),
  };
  // Agente Local conectado (PIN/cartão só vão por ele).
  // C1: o agente novo declara `credencial_facial` (sem ela o terminal é "só rosto").
  const agente = { isOnline: jest.fn(() => true), agenteFalaCredencial: jest.fn(async (): Promise<boolean | null> => true) };
  const consentimentosTerceiros: any = { autorizouBiometria: jest.fn() };
  const auditoria = { registrar: jest.fn(async () => undefined) };

  const dahua = { id: 900, id_condominio: 1, ip: '10.0.0.5', porta: 80, fabricante: 'intelbras', ativo: 1, tipo: 'facial', ids_alheios: null };
  const hik = { ...dahua, id: 901, fabricante: 'hikvision' };

  const visita = (extra: any = {}) => ({
    id: 77,
    liberado: 1,
    bloqueado: 0,
    is_prestador: 0,
    codigo_acesso: '123456',
    data_hora_inicio: new Date(Date.now() - 10_000),
    data_hora_termino: new Date(Date.now() + 3_600_000),
    data_entrada: null,
    data_saida: null,
    dias_semana: null,
    ...extra,
  });
  const pessoa = (extra: any = {}) => ({
    id: 30,
    id_condominio: 1,
    nome: 'Visitante PIN',
    tipo_pessoa: 'visitante',
    doc_identificacao: null,
    foto_pessoa: null,
    face_id: null,
    face_sync_status: null,
    bloqueado: 0,
    visitas: [visita()],
    ...extra,
  });

  let service: any;
  beforeEach(() => {
    jest.clearAllMocks();
    linhas = [];
    seq = 0;
    service = new FacialService(
      mockPrisma,
      client,
      {} as any,
      {} as any,
      auditoria as any,
      {} as any,
      agente as any,
      { assertCondominio: jest.fn() } as any,
      { autorizouBiometria: jest.fn().mockResolvedValue(true) } as any,
      consentimentosTerceiros,
    );
    client.enrollPerson.mockImplementation(async (_d: any, p: any) => ({ faceId: p.externalId }));
    client.updatePerson.mockResolvedValue(undefined);
    client.removePerson.mockResolvedValue(undefined);
    client.removeUsers.mockResolvedValue(undefined);
    agente.isOnline.mockReturnValue(true);
    agente.agenteFalaCredencial.mockResolvedValue(true);
    consentimentosTerceiros.autorizouBiometria.mockResolvedValue(true);
    mockPrisma.facial_Devices.findMany.mockResolvedValue([dahua]);
    jest.spyOn(service as any, 'fetchPhotoAsBase64').mockResolvedValue('base64foto');
  });
  const usar = (p: any) => mockPrisma.pessoas.findUnique.mockResolvedValue(p);

  it('visitante sem foto com PIN válido grava usuário id=PIN com senha e cartão (dahua)', async () => {
    usar(pessoa());
    await service.syncPessoa(30);

    expect(client.enrollPerson).toHaveBeenCalledTimes(1);
    const [cfg, payload] = client.enrollPerson.mock.calls[0];
    expect(cfg).toEqual(expect.objectContaining({ id: 900 }));
    expect(payload.externalId).toBe('123456');
    expect(payload.fotoBase64).toBeUndefined();
    expect(payload.credencial).toEqual({
      senha: '123456',
      cartao: numeroQrFacial(77, '123456'),
      modo: 'id_e_senha',
      nova: true,
    });
    expect((service as any).fetchPhotoAsBase64).not.toHaveBeenCalled();
    expect(linhas).toEqual([
      expect.objectContaining({ id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' }),
    ]);
  });

  it('foto sem consentimento biométrico e PIN válido: o rosto sai e o usuário do PIN vai sem foto', async () => {
    consentimentosTerceiros.autorizouBiometria.mockResolvedValue(false);
    jest.spyOn(service as any, 'registrarRostoSemDeclaracao').mockResolvedValue(undefined);
    usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg', face_id: 'pessoa_30' }));
    await service.syncPessoa(30);

    expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), 'pessoa_30', 'pessoa_30');
    expect(client.enrollPerson).toHaveBeenCalledTimes(1);
    const payload = client.enrollPerson.mock.calls[0][1];
    expect(payload.externalId).toBe('123456');
    expect(payload.fotoBase64).toBeUndefined();
    expect((service as any).fetchPhotoAsBase64).not.toHaveBeenCalled();
  });

  it('com rosto e PIN: um enroll só, id=PIN, com foto e credencial, userTimes do rosto', async () => {
    // Referência: o mesmo visitante sem PIN (como hoje) — janela e usos que o rosto leva.
    usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg', visitas: [visita({ codigo_acesso: null })] }));
    await service.syncPessoa(30);
    const rostoHoje = client.enrollPerson.mock.calls[0][1];
    expect(rostoHoje.externalId).toBe('pessoa_30');
    expect(rostoHoje.credencial).toBeUndefined();

    jest.clearAllMocks();
    client.enrollPerson.mockImplementation(async (_d: any, p: any) => ({ faceId: p.externalId }));
    usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg' }));
    await service.syncPessoa(30);

    expect(client.enrollPerson).toHaveBeenCalledTimes(1);
    expect(client.updatePerson).not.toHaveBeenCalled();
    const payload = client.enrollPerson.mock.calls[0][1];
    expect(payload.externalId).toBe('123456');
    expect(payload.fotoBase64).toBe('base64foto');
    expect(payload.credencial).toEqual(expect.objectContaining({ senha: '123456', modo: 'id_e_senha' }));
    // Um contador só no aparelho (UseTime) para rosto, senha e QR: os mesmos usos e a mesma janela.
    expect(payload.userTimes).toBe(rostoHoje.userTimes);
    expect(payload.userTimes).toBeGreaterThan(0);
    expect(payload.validFrom).toBe(rostoHoje.validFrom);
    expect(payload.validTo).toBe(rostoHoje.validTo);
    // Nenhum segundo usuário (pessoa_30) com o rosto.
    expect(client.enrollPerson.mock.calls.some((c: any) => c[1].externalId === 'pessoa_30')).toBe(false);
  });

  it('hikvision: credencial modo so_pin e sem cartão', async () => {
    mockPrisma.facial_Devices.findMany.mockResolvedValue([hik]);
    usar(pessoa());
    await service.syncPessoa(30);

    expect(client.enrollPerson).toHaveBeenCalledTimes(1);
    const payload = client.enrollPerson.mock.calls[0][1];
    expect(payload.externalId).toBe('123456');
    expect(payload.credencial).toEqual({ senha: '123456', modo: 'so_pin', nova: true });
    expect(payload.credencial).not.toHaveProperty('cartao');
  });

  it('PIN em ids_alheios do device: status conflito, nenhum enroll com id=PIN nesse device', async () => {
    mockPrisma.facial_Devices.findMany.mockResolvedValue([
      { ...dahua, ids_alheios: JSON.stringify(['123456', '555555']) },
      { ...dahua, id: 902, ids_alheios: '{malformado' },
    ]);
    usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg' }));
    await service.syncPessoa(30);

    const noAlheio = client.enrollPerson.mock.calls.filter((c: any) => c[0].id === 900).map((c: any) => c[1]);
    // O rosto segue como pessoa_N, sem credencial; o ID alheio nunca é gravado nem removido.
    expect(noAlheio).toHaveLength(1);
    expect(noAlheio[0].externalId).toBe('pessoa_30');
    expect(noAlheio[0].credencial).toBeUndefined();
    expect(client.updatePerson.mock.calls.some((c: any) => c[0].id === 900 && c[1] === '123456')).toBe(false);
    expect(client.removePerson.mock.calls.some((c: any) => c[1] === '123456')).toBe(false);
    expect(linhas).toContainEqual(expect.objectContaining({ id_device: 900, id_no_aparelho: '123456', status: 'conflito' }));
    // O outro terminal (ids_alheios malformado = nenhum) grava normalmente.
    expect(client.enrollPerson.mock.calls.some((c: any) => c[0].id === 902 && c[1].externalId === '123456')).toBe(true);
    expect(linhas).toContainEqual(expect.objectContaining({ id_device: 902, id_no_aparelho: '123456', status: 'gravada' }));
  });

  it('visita encerrada (codigo_acesso null): remove o id=PIN do aparelho e marca removida', async () => {
    linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
    usar(pessoa({ visitas: [visita({ codigo_acesso: null, liberado: 0, data_entrada: new Date(Date.now() - 7_200_000), data_saida: new Date(Date.now() - 60_000) })] }));
    const r = await service.syncPessoa(30);

    expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), '123456', '123456');
    expect(client.enrollPerson).not.toHaveBeenCalled();
    expect(linhas[0]).toEqual(expect.objectContaining({ status: 'removida', removido_em: expect.any(Date) }));
    expect(r).toEqual(expect.objectContaining({ ok: true }));
  });

  it('visita ainda valendo com o PIN zerado: o id=PIN sai e o rosto volta como pessoa_N', async () => {
    linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
    usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg', face_id: 'pessoa_30', visitas: [visita({ codigo_acesso: null })] }));
    await service.syncPessoa(30);

    expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), '123456', '123456');
    const ordemRemove = client.removePerson.mock.invocationCallOrder[0];
    const escrita = [...client.updatePerson.mock.invocationCallOrder, ...client.enrollPerson.mock.invocationCallOrder];
    expect(escrita).toHaveLength(1);
    expect(ordemRemove).toBeLessThan(escrita[0]);
    expect(linhas[0].status).toBe('removida');
  });

  it('PIN trocado: remove o id antigo antes de gravar o novo', async () => {
    linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '111111', status: 'gravada' });
    usar(pessoa());
    await service.syncPessoa(30);

    expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), '111111', '111111');
    const iRemoveAntigo = client.removePerson.mock.calls.findIndex((c: any) => c[1] === '111111');
    expect(client.removePerson.mock.invocationCallOrder[iRemoveAntigo]).toBeLessThan(
      client.enrollPerson.mock.invocationCallOrder[0],
    );
    expect(client.enrollPerson.mock.calls[0][1].externalId).toBe('123456');
    expect(linhas.find((l) => l.id_no_aparelho === '111111').status).toBe('removida');
    expect(linhas.find((l) => l.id_no_aparelho === '123456').status).toBe('gravada');
  });

  it('remoção que falha no aparelho: credencial segue gravada e o novo PIN não é gravado', async () => {
    linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '111111', status: 'gravada' });
    client.removePerson.mockRejectedValue(new Error('agente offline'));
    usar(pessoa());
    const r = await service.syncPessoa(30);

    expect(client.enrollPerson).not.toHaveBeenCalled();
    expect(linhas[0].status).toBe('gravada');
    expect(r.ok).toBe(false);
  });

  it('unsyncPessoa remove também os ids de credencial (nunca assume pessoa_N)', async () => {
    linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
    linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '654321', status: 'conflito' });
    const ok = await service.unsyncPessoa(30, null, 1);

    expect(ok).toBe(true);
    expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), '123456', '123456');
    expect(client.removePerson.mock.calls.some((c: any) => c[1] === '654321')).toBe(false);
    expect(linhas[0].status).toBe('removida');
    expect(linhas[1].status).toBe('conflito');
  });

  it('sem PIN e sem foto: retorno no_photo como hoje', async () => {
    usar(pessoa({ visitas: [visita({ codigo_acesso: null })] }));
    const r = await service.syncPessoa(30);

    expect(r).toEqual({ skipped: true, reason: 'no_photo' });
    expect(client.enrollPerson).not.toHaveBeenCalled();
    expect(client.updatePerson).not.toHaveBeenCalled();
    expect(client.removePerson).not.toHaveBeenCalled();
  });

  it('o PIN não aparece em log', async () => {
    const logs: string[] = [];
    const logger = (service as any).logger;
    for (const k of ['log', 'warn', 'error', 'debug']) {
      jest.spyOn(logger, k).mockImplementation((...a: any[]) => {
        logs.push(a.map(String).join(' '));
      });
    }
    client.enrollPerson.mockRejectedValue(new Error('falhou'));
    usar(pessoa());
    await service.syncPessoa(30);
    expect(logs.join('\n')).not.toContain('123456');
    expect(logs.join('\n')).not.toContain(numeroQrFacial(77, '123456'));
  });
  describe('sem o Agente Local (HTTP direto)', () => {
    it('com rosto e PIN: vai só o rosto como pessoa_N, sem credencial e sem registro', async () => {
      agente.isOnline.mockReturnValue(false);
      usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg' }));
      await service.syncPessoa(30);

      expect(client.enrollPerson).toHaveBeenCalledTimes(1);
      const payload = client.enrollPerson.mock.calls[0][1];
      expect(payload.externalId).toBe('pessoa_30');
      expect(payload.credencial).toBeUndefined();
      expect([...client.enrollPerson.mock.calls, ...client.updatePerson.mock.calls].some((c: any) => c.includes('123456'))).toBe(false);
      expect(linhas).toEqual([]);
    });

    const controlId = { ...dahua, id: 903, fabricante: 'control_id' };
    const gravadaNoControlId = () =>
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 903, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });

    it('Control iD sem agente, PIN zerado e rosto valendo: a credencial gravada não é tocada e a pessoa fica pendente', async () => {
      agente.isOnline.mockReturnValue(false);
      mockPrisma.facial_Devices.findMany.mockResolvedValue([controlId]);
      gravadaNoControlId();
      usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg', visitas: [visita({ codigo_acesso: null })] }));
      const r = await service.syncPessoa(30);

      expect(client.removePerson.mock.calls.some((c: any) => c[1] === '123456')).toBe(false);
      expect(linhas[0].status).toBe('gravada');
      expect(r.ok).toBe(false);
      expect(mockPrisma.pessoas.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ face_sync_status: 'pending' }) }),
      );
    });

    it('Control iD sem agente, PIN valendo com usuário do PIN já gravado: nada é escrito (nem pessoa_N ao lado)', async () => {
      agente.isOnline.mockReturnValue(false);
      mockPrisma.facial_Devices.findMany.mockResolvedValue([controlId]);
      gravadaNoControlId();
      usar(pessoa({ foto_pessoa: 'https://bucket.s3.amazonaws.com/visitantes/30.jpg', face_id: 'pessoa_30' }));
      const r = await service.syncPessoa(30);

      expect(client.enrollPerson).not.toHaveBeenCalled();
      expect(client.updatePerson).not.toHaveBeenCalled();
      expect(client.removePerson).not.toHaveBeenCalled();
      expect(linhas[0].status).toBe('gravada');
      expect(r.ok).toBe(false);
    });

    it('unsyncPessoa sem agente: a credencial fica gravada, nenhuma remoção dela por HTTP, e devolve falha', async () => {
      agente.isOnline.mockReturnValue(false);
      mockPrisma.facial_Devices.findMany.mockResolvedValue([controlId]);
      gravadaNoControlId();
      const ok = await service.unsyncPessoa(30, null, 1);

      expect(ok).toBe(false);
      expect(client.removePerson.mock.calls.some((c: any) => c[1] === '123456')).toBe(false);
      expect(linhas[0].status).toBe('gravada');
    });

    it('revogação sem agente (visita encerrada): pendente, credencial segue gravada', async () => {
      agente.isOnline.mockReturnValue(false);
      mockPrisma.facial_Devices.findMany.mockResolvedValue([controlId]);
      gravadaNoControlId();
      usar(pessoa({ visitas: [visita({ codigo_acesso: null, liberado: 0, data_saida: new Date(Date.now() - 60_000) })] }));
      const r = await service.syncPessoa(30);

      expect(r).toEqual(expect.objectContaining({ ok: false, reason: 'remocao_pendente' }));
      expect(client.removePerson.mock.calls.some((c: any) => c[1] === '123456')).toBe(false);
      expect(linhas[0].status).toBe('gravada');
    });

    it('só PIN (sem rosto): nada é gravado nem removido e o sync fica pendente', async () => {
      agente.isOnline.mockReturnValue(false);
      usar(pessoa());
      const r = await service.syncPessoa(30);

      expect(client.enrollPerson).not.toHaveBeenCalled();
      expect(client.removePerson).not.toHaveBeenCalled();
      expect(linhas).toEqual([]);
      expect(r.ok).toBe(false);
      expect(r.status).toBe('pending');
    });
  });

  describe('terminal que sai de operação', () => {
    it('hikvision (a listagem não traz o PIN): o usuário do PIN sai um a um antes de virar removida', async () => {
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 901, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
      client.listUserIds.mockResolvedValue(['pessoa_30', 'morador_5']);
      const r = await (service as any).limparRostosDoTerminalQueSai({ ...hik, nome: 'Hik', api_user: 'a', api_password: 'b' });

      expect(client.removeUsers).toHaveBeenCalledWith(expect.objectContaining({ id: 901 }), ['pessoa_30', 'morador_5']);
      expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 901 }), '123456', '123456');
      expect(linhas[0].status).toBe('removida');
      expect(r).toEqual({ rostos_removidos: 3 });
    });

    it('hikvision: o PIN que não sai recusa a operação e a credencial segue gravada', async () => {
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 901, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
      client.listUserIds.mockResolvedValue([]);
      client.removePerson.mockRejectedValue(new Error('falhou user 123456'));
      const err = await (service as any)
        .limparRostosDoTerminalQueSai({ ...hik, nome: 'Hik', api_user: 'a', api_password: 'b' })
        .catch((e: any) => e);

      expect(err).toBeInstanceOf(Error);
      expect(String(err.message)).not.toContain('123456');
      expect(linhas[0].status).toBe('gravada');
    });
  });

  describe('varredura de fantasmas (Dahua lista todos os IDs)', () => {
    it('PIN nosso ativo fica; numérico alheio nunca sai e vai para ids_alheios; nosso já removido sai; log mascarado', async () => {
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 31, id_visita: 78, id_no_aparelho: '222222', status: 'removida', gravada_em: new Date() });
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 32, id_visita: 79, id_no_aparelho: '333333', status: 'conflito' });
      client.listUserIds.mockResolvedValue(['123456', '654321', '222222', '333333', 'pessoa_99']);
      // 2º avistamento (regra dos dois avistamentos da varredura horária).
      await (service as any).estado.definir('facial:candidatos-fantasma:900', { '222222': Date.now() - 31 * 60 * 1000, 'pessoa_99': Date.now() - 31 * 60 * 1000 }, 3 * 60 * 60 * 1000);
      usar(pessoa()); // a visita 77 ainda tem o PIN 123456: a credencial vale
      const logs: string[] = [];
      jest.spyOn((service as any).logger, 'log').mockImplementation((...a: any[]) => {
        logs.push(a.map(String).join(' '));
      });

      await (service as any).tickFantasmas();

      expect(client.removeUsers).toHaveBeenCalledTimes(1);
      expect(client.removeUsers.mock.calls[0][1]).toEqual(['222222', 'pessoa_99']);
      expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({
        where: { id: 900 },
        data: { ids_alheios: JSON.stringify(['333333', '654321']) },
      });
      expect(client.enrollPerson).not.toHaveBeenCalled();
      expect(client.removePerson).not.toHaveBeenCalled();
      const texto = logs.join('\n');
      for (const id of ['123456', '654321', '222222']) expect(texto).not.toContain(id);
    });

    it('A6: usuário do PIN cuja visita não o permite mais sai pelo sync da pessoa', async () => {
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
      client.listUserIds.mockResolvedValue(['123456']);
      // PIN zerado na saída: a visita acabou.
      usar(pessoa({ visitas: [visita({ codigo_acesso: null, liberado: 0, data_entrada: new Date(Date.now() - 7_200_000), data_saida: new Date(Date.now() - 60_000) })] }));

      await (service as any).tickFantasmas();

      expect(client.removeUsers).not.toHaveBeenCalled();
      expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), '123456', '123456');
      expect(linhas[0].status).toBe('removida');
    });
  });
  describe('N1: marca pendente alcança quem só tem o usuário do PIN', () => {
    it('pessoaRevogadaComRosto inclui as pessoas com credencial ativa; sem elas, o filtro é o de antes', () => {
      const { pessoaRevogadaComRosto } = require('./facial.service');
      const agora = new Date();
      const [semCred] = pessoaRevogadaComRosto(agora);
      expect(semCred.AND[0]).toMatchObject({ face_id: { not: null } });
      const [bloq, semVisita] = pessoaRevogadaComRosto(agora, [30, 31]);
      for (const f of [bloq, semVisita]) {
        expect(f.AND[0].AND[0]).toEqual({ OR: [{ face_id: { not: null } }, { id: { in: [30, 31] } }] });
        expect(f.AND[0].AND[1]).toEqual({ OR: [{ face_sync_status: null }, { face_sync_status: { not: 'revoked' } }] });
      }
    });

    it('syncAllForCondominio(onlyPending) passa as pessoas com credencial ao filtro N1', async () => {
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada' });
      const prev = process.env.PESSOAS_MIGRATION_ENABLED;
      process.env.PESSOAS_MIGRATION_ENABLED = 'true';
      try {
        (service as any)._estado = { obter: jest.fn(async () => null) };
        jest.spyOn(service as any, 'reservarBulk').mockResolvedValue(() => undefined);
        await service.syncAllForCondominio(1, { onlyPending: true }).catch(() => undefined);
        const where = mockPrisma.pessoas.findMany.mock.calls[0][0].where;
        expect(JSON.stringify(where)).toContain('{"id":{"in":[30]}}');
      } finally {
        if (prev === undefined) delete process.env.PESSOAS_MIGRATION_ENABLED;
        else process.env.PESSOAS_MIGRATION_ENABLED = prev;
      }
    });

    it('revogação do morador: o pending na mesma transação inclui quem só tem a credencial', async () => {
      const { RevogarAcessosDoMoradorService } = require('../moradores/revogar-acessos-do-morador.service');
      const p: any = {
        visitas: {
          updateMany: jest.fn(async () => ({ count: 1 })),
          findMany: jest.fn(async () => [{ id_pessoa: 30 }]),
        },
        pessoas: { updateMany: jest.fn(async () => ({ count: 1 })) },
        facial_Credenciais: { findMany: jest.fn(async () => [{ id_pessoa: 30 }]) },
        $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
      };
      const svc = new RevogarAcessosDoMoradorService(p, { syncVisitante: jest.fn(async () => ({})) } as any, undefined);
      await svc.aplicar(
        { idUser: 41, unidades: [{ idApto: 7, idCondominio: 1 }], visitas: [{ id: 77, id_condominio: 1 }], visitantes: [], vagas: [], convites: [] },
        'teste',
      );
      expect(p.facial_Credenciais.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id_pessoa: { in: [30] }, status: { in: ['gravada', 'erro'] } } }),
      );
      expect(p.pessoas.updateMany).toHaveBeenCalledWith({
        where: { OR: [{ face_id: { not: null } }, { id: { in: [30] } }], visitas: { some: { id: { in: [77] } } } },
        data: { face_sync_status: 'pending' },
      });
    });
  });
  describe('Task 9 (nuvem): nova, nosso, conflito, cartões antigos, QR não gravado, ids_alheios', () => {
    const FOTO = 'https://bucket.s3.amazonaws.com/visitantes/30.jpg';
    const encerrada = () =>
      visita({ codigo_acesso: null, liberado: 0, data_entrada: new Date(Date.now() - 7_200_000), data_saida: new Date(Date.now() - 60_000) });
    const linha = (extra: any) => {
      const l = { id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada', erro: null, gravada_em: null, removido_em: null, ...extra };
      linhas.push(l);
      return l;
    };
    const removeuId = (id: string) => client.removePerson.mock.calls.some((c: any) => c[1] === id);

    describe('ruling 6/7: credencial.nova', () => {
      it('1º envio vai com nova: true', async () => {
        usar(pessoa());
        await service.syncPessoa(30);
        expect(client.enrollPerson.mock.calls[0][1].credencial.nova).toBe(true);
      });

      it('retry de linha erro (nunca gravada) é enroll com nova: true', async () => {
        linha({ status: 'erro', erro: 'gravação não confirmada' });
        usar(pessoa());
        await service.syncPessoa(30);
        expect(client.updatePerson).not.toHaveBeenCalled();
        expect(client.enrollPerson).toHaveBeenCalledTimes(1);
        expect(client.enrollPerson.mock.calls[0][1].credencial.nova).toBe(true);
        expect(linhas[0].status).toBe('gravada');
      });

      it('depois de gravada vai como update com nova: false', async () => {
        linha({ status: 'gravada', gravada_em: new Date() });
        usar(pessoa());
        await service.syncPessoa(30);
        expect(client.enrollPerson).not.toHaveBeenCalled();
        expect(client.updatePerson).toHaveBeenCalledTimes(1);
        expect(client.updatePerson.mock.calls[0][2].credencial.nova).toBe(false);
      });
    });

    describe('ruling 7: só remove do aparelho o que foi gravado', () => {
      it('visita encerrada com linha erro nunca gravada: o ID não sai do aparelho, a linha é encerrada', async () => {
        linha({ status: 'erro' });
        usar(pessoa({ visitas: [encerrada()] }));
        await service.syncPessoa(30);
        expect(removeuId('123456')).toBe(false);
        expect(linhas[0].status).toBe('removida');
      });

      it('erro depois de gravada (gravada_em) sai do aparelho', async () => {
        linha({ status: 'erro', gravada_em: new Date() });
        usar(pessoa({ visitas: [encerrada()] }));
        await service.syncPessoa(30);
        expect(removeuId('123456')).toBe(true);
        expect(linhas[0].status).toBe('removida');
      });

      it('unsyncPessoa: erro nunca gravada não sai do aparelho (nem com o agente fora a linha trava)', async () => {
        linha({ status: 'erro' });
        const ok = await service.unsyncPessoa(30, null, 1);
        expect(ok).toBe(true);
        expect(removeuId('123456')).toBe(false);
        expect(linhas[0].status).toBe('removida');
      });

      it('PIN trocado: o antigo nunca gravado não sai do aparelho; o novo é gravado', async () => {
        linha({ id_no_aparelho: '111111', status: 'erro' });
        usar(pessoa());
        await service.syncPessoa(30);
        expect(removeuId('111111')).toBe(false);
        expect(linhas.find((l) => l.id_no_aparelho === '111111').status).toBe('removida');
        expect(client.enrollPerson.mock.calls[0][1].externalId).toBe('123456');
      });
    });

    it('minor T4: a remoção marca só a linha da pessoa, não a de outra que reusou o PIN', async () => {
      const minha = linha({ id_pessoa: 30 });
      const outra = linha({ id_pessoa: 31, id_visita: 78, status: 'erro' });
      await service.unsyncPessoa(30, null, 1);
      expect(minha.status).toBe('removida');
      expect(outra.status).toBe('erro');
    });

    describe('ruling 4: conflito do agente', () => {
      const conflitoNoPin = () =>
        client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
          if (p.externalId === '123456') throw new ConflitoIdNoAparelhoError();
          return { faceId: p.externalId };
        });

      it('com rosto: linha conflito, ID em ids_alheios, rosto vai como pessoa_N sem credencial; sync ok', async () => {
        conflitoNoPin();
        usar(pessoa({ foto_pessoa: FOTO }));
        const r = await service.syncPessoa(30);

        expect(linhas).toEqual([expect.objectContaining({ id_device: 900, id_no_aparelho: '123456', status: 'conflito' })]);
        expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({ where: { id: 900 }, data: { ids_alheios: JSON.stringify(['123456']) } });
        const rosto = client.enrollPerson.mock.calls.map((c: any) => c[1]).filter((p: any) => p.externalId === 'pessoa_30');
        expect(rosto).toHaveLength(1);
        expect(rosto[0].fotoBase64).toBe('base64foto');
        expect(rosto[0].credencial).toBeUndefined();
        expect(removeuId('123456')).toBe(false);
        expect(r.ok).toBe(true);
      });

      it('sem rosto: nada fica no aparelho, nada removido com o ID alheio', async () => {
        conflitoNoPin();
        usar(pessoa());
        await service.syncPessoa(30);
        expect(linhas[0].status).toBe('conflito');
        expect(client.enrollPerson).toHaveBeenCalledTimes(1);
        expect(removeuId('123456')).toBe(false);
      });

      it('conflito com um ID que é nosso (credencial gravada de outra pessoa): não vira alheio, a outra fica', async () => {
        conflitoNoPin();
        const outra = linha({ id_pessoa: 31, id_visita: 78, status: 'gravada', gravada_em: new Date() });
        usar(pessoa());
        await service.syncPessoa(30);
        expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalled();
        expect(linhas.find((l) => l.id_pessoa === 30).status).toBe('conflito');
        expect(outra.status).toBe('gravada');
        expect(removeuId('123456')).toBe(false);
      });

      it('depois do conflito, nada mais vai com aquele ID para aquele aparelho (mesmo sem ids_alheios gravado)', async () => {
        linha({ status: 'conflito' });
        usar(pessoa({ foto_pessoa: FOTO }));
        await service.syncPessoa(30);
        const todos = [...client.enrollPerson.mock.calls, ...client.updatePerson.mock.calls];
        expect(todos.some((c: any) => c[1] === '123456' || c[1]?.externalId === '123456')).toBe(false);
        expect(client.enrollPerson.mock.calls.some((c: any) => c[1].externalId === 'pessoa_30')).toBe(true);
        expect(removeuId('123456')).toBe(false);
      });
    });

    it('ruling 9: cartoesAntigos leva os QR das visitas anteriores do mesmo PIN no terminal (sem conflito)', async () => {
      linha({ id_visita: 70, id_pessoa: 29, status: 'removida', gravada_em: new Date() });
      linha({ id_visita: 71, id_pessoa: 30, status: 'removida' });
      linha({ id_visita: 72, id_pessoa: 28, status: 'conflito' });
      linha({ id_visita: 69, id_device: 902, status: 'removida' });
      usar(pessoa());
      await service.syncPessoa(30);
      const cred = client.enrollPerson.mock.calls[0][1].credencial;
      expect([...cred.cartoesAntigos].sort()).toEqual([numeroQrFacial(70, '123456'), numeroQrFacial(71, '123456')].sort());
    });

    it('sem visita anterior, sem cartoesAntigos', async () => {
      usar(pessoa());
      await service.syncPessoa(30);
      expect(client.enrollPerson.mock.calls[0][1].credencial).not.toHaveProperty('cartoesAntigos');
    });

    it('cartão nao_gravado: credencial gravada com a marca e pessoa pendente; gravado no próximo sync limpa', async () => {
      client.enrollPerson.mockResolvedValue({ faceId: '123456', cartao: 'nao_gravado' } as any);
      usar(pessoa());
      const r1 = await service.syncPessoa(30);
      expect(linhas[0]).toEqual(expect.objectContaining({ status: 'gravada', erro: 'qr_nao_gravado' }));
      expect(r1.ok).toBe(false);
      expect(mockPrisma.pessoas.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ face_sync_status: 'pending' }) }),
      );

      client.updatePerson.mockResolvedValue({ cartao: 'gravado' } as any);
      const r2 = await service.syncPessoa(30);
      expect(client.updatePerson.mock.calls[0][2].credencial.cartao).toBe(numeroQrFacial(77, '123456'));
      expect(linhas[0].erro).toBeNull();
      expect(r2.ok).toBe(true);
    });

    describe('varredura (tickFantasmas)', () => {
      it('Dahua: ids_alheios é reconciliado pela listagem (entra o novo, sai o que sumiu)', async () => {
        mockPrisma.facial_Devices.findMany.mockResolvedValue([{ ...dahua, ids_alheios: JSON.stringify(['111111', '333333']) }]);
        client.listUserIds.mockResolvedValue(['333333', '654321']);
        await (service as any).tickFantasmas();
        expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({ where: { id: 900 }, data: { ids_alheios: JSON.stringify(['333333', '654321']) } });
        expect(client.removeUsers).not.toHaveBeenCalled();
      });

      it('Hikvision (listagem sem numéricos): ids_alheios não perde nada', async () => {
        mockPrisma.facial_Devices.findMany.mockResolvedValue([{ ...hik, ids_alheios: JSON.stringify(['111111']) }]);
        client.listUserIds.mockResolvedValue(['pessoa_30']);
        mockPrisma.pessoas.findMany.mockResolvedValue([{ id: 30, face_id: 'pessoa_30' }]);
        usar(pessoa({ foto_pessoa: FOTO, face_id: 'pessoa_30' }));
        await (service as any).tickFantasmas();
        expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalled();
        mockPrisma.pessoas.findMany.mockResolvedValue([]);
      });

      it('Dahua: erro nunca gravada no aparelho não sai e não é alheio; removida nunca gravada é alheio', async () => {
        linha({ id_no_aparelho: '444444', status: 'erro' });
        linha({ id_no_aparelho: '222222', id_pessoa: 31, id_visita: 78, status: 'removida' });
        usar(pessoa({ visitas: [visita({ codigo_acesso: '444444' })] }));
        client.listUserIds.mockResolvedValue(['444444', '222222']);
        await (service as any).tickFantasmas();
        expect(client.removeUsers).not.toHaveBeenCalled();
        expect(removeuId('444444')).toBe(false);
        expect(removeuId('222222')).toBe(false);
        expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({ where: { id: 900 }, data: { ids_alheios: JSON.stringify(['222222']) } });
      });

      it('minor T4 (A6 Hik/Control iD): credencial gravada sem direito sai pelo banco, mesmo fora da listagem', async () => {
        mockPrisma.facial_Devices.findMany.mockResolvedValue([hik]);
        linha({ id_device: 901, gravada_em: new Date() });
        client.listUserIds.mockResolvedValue([]);
        usar(pessoa({ visitas: [encerrada()] }));
        await (service as any).tickFantasmas();
        expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 901 }), '123456', '123456');
        expect(linhas[0].status).toBe('removida');
      });

      it('A6 de pessoa apagada: linha nunca gravada é só encerrada (o ID não sai do aparelho)', async () => {
        mockPrisma.facial_Devices.findMany.mockResolvedValue([hik]);
        linha({ id_device: 901, status: 'erro' });
        client.listUserIds.mockResolvedValue([]);
        mockPrisma.pessoas.findUnique.mockResolvedValue(null);
        await (service as any).tickFantasmas();
        expect(removeuId('123456')).toBe(false);
        expect(linhas[0].status).toBe('removida');
      });
    });

    it('terminal que sai (Dahua): numérico alheio e erro nunca gravada não são apagados', async () => {
      linha({ id_no_aparelho: '444444', status: 'erro' });
      linha({ id_no_aparelho: '123456', status: 'gravada', gravada_em: new Date() });
      client.listUserIds.mockResolvedValue(['pessoa_30', '654321', '444444', '123456']);
      await (service as any).limparRostosDoTerminalQueSai({ ...dahua, nome: 'Dahua', api_user: 'a', api_password: 'b' });
      expect(client.removeUsers).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), ['pessoa_30', '123456']);
      expect(linhas.every((l) => l.status === 'removida')).toBe(true);
    });
  });
  describe('T9 fix round 1', () => {
    const controlId = { ...dahua, id: 903, fabricante: 'control_id' };
    const linha = (extra: any) => {
      const l = { id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada', erro: null, gravada_em: null, removido_em: null, criado_em: new Date(Date.now() - 60_000), ...extra };
      linhas.push(l);
      return l;
    };
    const removeuId = (id: string) => client.removePerson.mock.calls.some((c: any) => c[1] === id);
    // Fake timers congelam setImmediate: escoa as promessas do segundo plano.
    const escoar = async () => {
      for (let i = 0; i < 50; i++) await Promise.resolve();
    };

    describe('Ruling 12: Control iD lista ids internos (não PIN)', () => {
      it('terminal que sai: ids internos numéricos saem; o PIN nosso sai um a um mesmo com id interno igual listado', async () => {
        linha({ id_device: 903, id_no_aparelho: '123456', gravada_em: new Date() });
        client.listUserIds.mockResolvedValue(['123456', '777777']);
        const r = await (service as any).limparRostosDoTerminalQueSai({ ...controlId, nome: 'CID', api_user: 'a', api_password: 'b' });
        expect(client.removeUsers).toHaveBeenCalledWith(expect.objectContaining({ id: 903 }), ['123456', '777777']);
        expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 903 }), '123456', '123456');
        expect(linhas[0].status).toBe('removida');
        expect(r).toEqual({ rostos_removidos: 3 });
      });

      it('varredura: id interno numérico fora do banco é fantasma (como antes do T4) e não vai para ids_alheios', async () => {
        mockPrisma.facial_Devices.findMany.mockResolvedValue([controlId]);
        linha({ id_device: 903, id_no_aparelho: '345678', status: 'conflito' });
        client.listUserIds.mockResolvedValue(['234567', '345678']);
        // 2º avistamento (regra dos dois avistamentos da varredura horária).
        await (service as any).estado.definir('facial:candidatos-fantasma:903', { '234567': Date.now() - 31 * 60 * 1000, '345678': Date.now() - 31 * 60 * 1000 }, 3 * 60 * 60 * 1000);
        await (service as any).tickFantasmas();
        expect(client.removeUsers).toHaveBeenCalledWith(expect.objectContaining({ id: 903 }), ['234567', '345678']);
        expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalled();
      });
    });

    describe('Ruling 13: resultado do agente que chega depois do prazo', () => {
      const atrasado = (extra: any = {}) => ({
        deviceId: 900,
        enfileiradoEm: new Date(),
        result: { ok: true },
        command: { id: 'c1', type: 'enroll', externalId: '123456', nome: 'V', credencial: { senha: '123456', modo: 'id_e_senha', nova: true } },
        ...extra,
      });

      it('linha erro sem gravada_em vira gravada (nossa) e a pessoa é re-sincronizada naquele aparelho', async () => {
        const l = linha({ status: 'erro' });
        const sync = jest.spyOn(service as any, 'syncPessoaComLock').mockResolvedValue({ ok: true });
        await (service as any).gravacaoAtrasada(atrasado());
        expect(l).toMatchObject({ status: 'gravada', gravada_em: expect.any(Date) });
        await escoar();
        expect(sync).toHaveBeenCalledWith(30, { deviceIds: [900] });
      });

      it('linha encerrada no banco sem nunca ter gravado volta a ser nossa (para a remoção a alcançar)', async () => {
        const l = linha({ status: 'removida', removido_em: new Date() });
        jest.spyOn(service as any, 'syncPessoaComLock').mockResolvedValue({ ok: true });
        await (service as any).gravacaoAtrasada(atrasado());
        expect(l).toMatchObject({ status: 'gravada', gravada_em: expect.any(Date), removido_em: null });
      });

      it('falso conflito: linha volta a gravada, ID sai de ids_alheios e o pessoa_N duplicado sai', async () => {
        const l = linha({ status: 'conflito' });
        mockPrisma.facial_Devices.findUnique = jest.fn().mockResolvedValue({ ...dahua, ids_alheios: JSON.stringify(['123456', '555555']) });
        jest.spyOn(service as any, 'syncPessoaComLock').mockResolvedValue({ ok: true });
        await (service as any).gravacaoAtrasada(atrasado());
        expect(l.status).toBe('gravada');
        expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({ where: { id: 900 }, data: { ids_alheios: JSON.stringify(['555555']) } });
        await escoar();
        expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), 'pessoa_30', 'pessoa_30');
        delete mockPrisma.facial_Devices.findUnique;
      });

      it('linha mais nova que o comando (PIN de outra visita depois) não é tocada', async () => {
        const l = linha({ status: 'erro', id_pessoa: 31, criado_em: new Date(Date.now() + 60_000) });
        await (service as any).gravacaoAtrasada(atrasado());
        expect(l.status).toBe('erro');
        expect(l.gravada_em).toBeNull();
      });

      it('resultado com falha, sem credencial ou de outro tipo: nada muda', async () => {
        const l = linha({ status: 'erro' });
        await (service as any).gravacaoAtrasada(atrasado({ result: { ok: false } }));
        await (service as any).gravacaoAtrasada(atrasado({ command: { id: 'c2', type: 'enroll', externalId: '123456' } }));
        await (service as any).gravacaoAtrasada(atrasado({ command: { id: 'c3', type: 'remove', faceId: '123456', credencial: { senha: '123456' } } }));
        expect(l.status).toBe('erro');
      });

      it('o serviço se inscreve nos resultados atrasados do agente', () => {
        const aoResultadoAtrasado = jest.fn();
        new FacialService(mockPrisma, client, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any,
          { isOnline: () => true, aoResultadoAtrasado } as any, {} as any, {} as any, {} as any);
        expect(aoResultadoAtrasado).toHaveBeenCalledWith(expect.any(Function));
      });
    });

    describe('Ruling 14: QR não gravado repetido no mesmo aparelho', () => {
      it('no 3º nao_gravado seguido o aparelho vira qr_no_facial nao_le e a pessoa não fica pendente por isso', async () => {
        client.enrollPerson.mockResolvedValue({ faceId: '123456', cartao: 'nao_gravado' } as any);
        client.updatePerson.mockResolvedValue({ cartao: 'nao_gravado' } as any);
        usar(pessoa());
        const r1 = await service.syncPessoa(30);
        const r2 = await service.syncPessoa(30);
        expect(r1.ok).toBe(false);
        expect(r2.ok).toBe(false);
        expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: { qr_no_facial: 'nao_le' } }));
        const r3 = await service.syncPessoa(30);
        // M5: só onde o síndico não definiu nada (qr_no_facial nulo), com auditoria "sistema".
        expect(mockPrisma.facial_Devices.updateMany).toHaveBeenCalledWith({ where: { id: 900, qr_no_facial: null }, data: { qr_no_facial: 'nao_le' } });
        expect(auditoria.registrar).toHaveBeenCalledWith(
          expect.objectContaining({ usuario_nome: 'sistema', acao: 'DEVICE_CHANGE', modulo: 'facial', entidade_id: 900, detalhes: expect.objectContaining({ qr_no_facial: 'nao_le' }) }),
        );
        expect(r3.ok).toBe(true);
      });

      it('M5: síndico forçou "lê" — o 3º nao_gravado não sobrescreve nem audita', async () => {
        mockPrisma.facial_Devices.findMany.mockResolvedValue([{ ...dahua, qr_no_facial: 'le' }]);
        mockPrisma.facial_Devices.updateMany.mockResolvedValue({ count: 0 });
        client.enrollPerson.mockResolvedValue({ faceId: '123456', cartao: 'nao_gravado' } as any);
        client.updatePerson.mockResolvedValue({ cartao: 'nao_gravado' } as any);
        usar(pessoa());
        for (let i = 0; i < 3; i++) await service.syncPessoa(30);
        expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: { qr_no_facial: 'nao_le' } }));
        expect(auditoria.registrar).not.toHaveBeenCalledWith(expect.objectContaining({ detalhes: expect.objectContaining({ qr_no_facial: 'nao_le' }) }));
        mockPrisma.facial_Devices.updateMany.mockResolvedValue({ count: 1 });
      });

      it('gravado no meio zera a contagem', async () => {
        client.enrollPerson.mockResolvedValue({ faceId: '123456', cartao: 'nao_gravado' } as any);
        client.updatePerson
          .mockResolvedValueOnce({ cartao: 'nao_gravado' } as any)
          .mockResolvedValueOnce({ cartao: 'gravado' } as any)
          .mockResolvedValue({ cartao: 'nao_gravado' } as any);
        usar(pessoa());
        for (let i = 0; i < 4; i++) await service.syncPessoa(30);
        expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: { qr_no_facial: 'nao_le' } }));
      });
    });

    it('Ruling 15 (mantido): removida com gravada_em ainda no aparelho Dahua sai na varredura', async () => {
      linha({ id_no_aparelho: '222222', status: 'removida', gravada_em: new Date() });
      client.listUserIds.mockResolvedValue(['222222']);
      // 2º avistamento (regra dos dois avistamentos da varredura horária).
      await (service as any).estado.definir('facial:candidatos-fantasma:900', { '222222': Date.now() - 31 * 60 * 1000 }, 3 * 60 * 60 * 1000);
      await (service as any).tickFantasmas();
      expect(client.removeUsers).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), ['222222']);
    });
  });

  describe('C1: agente sem a capacidade credencial_facial (nuvem nova + agente antigo)', () => {
    const FOTO = 'https://bucket.s3.amazonaws.com/visitantes/30.jpg';

    it('agente sem a capacidade: enroll só com pessoa_N (rosto), sem credencial, nenhum ID = PIN, nada em Facial_Credenciais', async () => {
      agente.agenteFalaCredencial.mockResolvedValue(false);
      usar(pessoa({ foto_pessoa: FOTO }));
      await service.syncPessoa(30);
      expect(client.enrollPerson).toHaveBeenCalledTimes(1);
      const payload = client.enrollPerson.mock.calls[0][1];
      expect(payload.externalId).toBe('pessoa_30');
      expect(payload.credencial).toBeUndefined();
      expect(client.enrollPerson.mock.calls.some((c: any) => c[1].externalId === '123456')).toBe(false);
      expect(client.updatePerson.mock.calls.some((c: any) => c[2]?.credencial)).toBe(false);
      expect(linhas).toEqual([]);
    });

    it('agente sem a capacidade e visitante só com PIN (sem rosto): nada é gravado (nem ID = PIN)', async () => {
      agente.agenteFalaCredencial.mockResolvedValue(false);
      usar(pessoa());
      await service.syncPessoa(30);
      expect(client.enrollPerson).not.toHaveBeenCalled();
      expect(client.updatePerson).not.toHaveBeenCalled();
      expect(linhas).toEqual([]);
    });

    it('agente com a capacidade: fluxo novo (ID = PIN com senha e cartão)', async () => {
      agente.agenteFalaCredencial.mockResolvedValue(true);
      usar(pessoa({ foto_pessoa: FOTO }));
      await service.syncPessoa(30);
      const payload = client.enrollPerson.mock.calls[0][1];
      expect(payload.externalId).toBe('123456');
      expect(payload.credencial).toEqual(expect.objectContaining({ senha: '123456', modo: 'id_e_senha' }));
    });

    it('capacidade desconhecida (sem poll recente): tratado como agente fora — rosto como pessoa_N, nada de credencial', async () => {
      agente.agenteFalaCredencial.mockResolvedValue(null);
      usar(pessoa({ foto_pessoa: FOTO }));
      await service.syncPessoa(30);
      expect(client.enrollPerson).toHaveBeenCalledTimes(1);
      expect(client.enrollPerson.mock.calls[0][1].externalId).toBe('pessoa_30');
      expect(client.enrollPerson.mock.calls[0][1].credencial).toBeUndefined();
      expect(linhas).toEqual([]);
    });

    it('capacidade desconhecida com PIN nosso já gravado: nada é escrito nem removido (pendente até saber)', async () => {
      agente.agenteFalaCredencial.mockResolvedValue(null);
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada', gravada_em: new Date(), erro: null, removido_em: null });
      usar(pessoa({ foto_pessoa: FOTO }));
      const r = await service.syncPessoa(30);
      expect(client.enrollPerson).not.toHaveBeenCalled();
      expect(client.removePerson).not.toHaveBeenCalled();
      expect(linhas[0].status).toBe('gravada');
      expect(r.ok).toBe(false);
    });
  });

  describe('C2 (nuvem): credencial recusada não tira o rosto', () => {
    const FOTO = 'https://bucket.s3.amazonaws.com/visitantes/30.jpg';
    const ehPin = (p: any) => p.externalId === '123456';

    it('credencial recusada mantém o rosto como pessoa_N: grava pessoa_N só com rosto, linha erro e pessoa pendente (retenta a credencial)', async () => {
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
        if (ehPin(p)) throw new Error('Control iD: create_objects pins recusado pelo aparelho (HTTP 400)');
        return { faceId: p.externalId };
      });
      usar(pessoa({ foto_pessoa: FOTO }));
      const r = await service.syncPessoa(30);
      const rosto = client.enrollPerson.mock.calls.map((c: any) => c[1]).find((p: any) => p.externalId === 'pessoa_30');
      expect(rosto).toBeDefined();
      expect(rosto.fotoBase64).toBe('base64foto');
      expect(rosto.credencial).toBeUndefined();
      expect(linhas).toEqual([expect.objectContaining({ id_no_aparelho: '123456', status: 'erro' })]);
      expect(r.ok).toBe(false);
      expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalled();

      // Próximo sync: a credencial é tentada de novo (o rosto pessoa_N sai antes, um contador só).
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => ({ faceId: p.externalId }));
      jest.clearAllMocks();
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => ({ faceId: p.externalId }));
      usar(pessoa({ foto_pessoa: FOTO, face_id: 'pessoa_30' }));
      const r2 = await service.syncPessoa(30);
      expect(client.removePerson).toHaveBeenCalledWith(expect.objectContaining({ id: 900 }), 'pessoa_30', 'pessoa_30');
      expect(client.enrollPerson.mock.calls[0][1].externalId).toBe('123456');
      expect(linhas[0].status).toBe('gravada');
      expect(r2.ok).toBe(true);
    });

    it('falha transitória (tempo esgotado): nada de pessoa_N ao lado (o usuário do PIN pode estar no aparelho)', async () => {
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
        if (ehPin(p)) throw new Error('Tempo esgotado: o agente local não respondeu.');
        return { faceId: p.externalId };
      });
      usar(pessoa({ foto_pessoa: FOTO }));
      const r = await service.syncPessoa(30);
      expect(client.enrollPerson.mock.calls.some((c: any) => c[1].externalId === 'pessoa_30')).toBe(false);
      expect(linhas[0].status).toBe('erro');
      expect(r.ok).toBe(false);
    });

    it('sem rosto: a recusa só deixa a linha erro (nada a gravar como pessoa_N)', async () => {
      client.enrollPerson.mockRejectedValue(new Error('rosto recusado'));
      usar(pessoa());
      const r = await service.syncPessoa(30);
      expect(client.enrollPerson).toHaveBeenCalledTimes(1);
      expect(linhas[0].status).toBe('erro');
      expect(r.ok).toBe(false);
    });
  });

  describe('I1 (nuvem): conflito logo depois de um erro de transporte do mesmo ID é nosso', () => {
    const linhaErro = (erro: string) =>
      linhas.push({ id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'erro', erro, gravada_em: null, removido_em: null, criado_em: new Date() });

    it('Ruling 16: falha do AGENTE depois de confirmar o ID livre + conflito no reenvio: não vira ID alheio nem conflito; o próximo envio vai com nova=false e grava', async () => {
      linhaErro('falha ao gravar o usuário: socket hang up');
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
        if (p.credencial?.nova === true) throw new ConflitoIdNoAparelhoError();
        return { faceId: p.externalId };
      });
      usar(pessoa());
      const r = await service.syncPessoa(30);
      expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalled();
      expect(linhas.filter((l) => l.status === 'conflito')).toEqual([]);
      expect(linhas[0].status).toBe('erro');
      expect(r.ok).toBe(false);

      const r2 = await service.syncPessoa(30);
      const ultimo = client.enrollPerson.mock.calls[client.enrollPerson.mock.calls.length - 1][1];
      expect(ultimo.credencial.nova).toBe(false);
      expect(linhas[0].status).toBe('gravada');
      expect(r2.ok).toBe(true);
    });

    it.each([
      ['tempo esgotado da nuvem (o agente pode nem ter executado)', 'Tempo esgotado: o agente local não respondeu.'],
      ['marca de envio sem confirmação', 'gravação não confirmada'],
    ])('Ruling 16: %s + conflito no reenvio → alheio (conflito + ids_alheios), nenhum reenvio com nova=false', async (_n, erro) => {
      linhaErro(erro);
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
        if (p.externalId === '123456') throw new ConflitoIdNoAparelhoError();
        return { faceId: p.externalId };
      });
      usar(pessoa());
      await service.syncPessoa(30);
      expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({ where: { id: 900 }, data: { ids_alheios: JSON.stringify(['123456']) } });
      expect(linhas[0].status).toBe('conflito');
      expect(linhas[0].erro).not.toBe('talvez_nosso_resposta_perdida');
      // O próximo sync não manda nada com esse ID para o aparelho (nunca nova=false por cima do alheio).
      mockPrisma.facial_Devices.findMany.mockResolvedValue([{ ...dahua, ids_alheios: JSON.stringify(['123456']) }]);
      const antes = client.enrollPerson.mock.calls.length;
      await service.syncPessoa(30);
      expect(client.enrollPerson.mock.calls.slice(antes).some((c: any) => c[1].credencial)).toBe(false);
      expect(client.updatePerson.mock.calls.some((c: any) => c[2]?.credencial?.nova === false)).toBe(false);
    });

    it('Ruling 16: falha do agente depois do insert ("falha depois de gravar o usuário") também conta como talvez nosso', async () => {
      linhaErro('falha depois de gravar o usuário: ECONNRESET');
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
        if (p.credencial?.nova === true) throw new ConflitoIdNoAparelhoError();
        return { faceId: p.externalId };
      });
      usar(pessoa());
      await service.syncPessoa(30);
      expect(mockPrisma.facial_Devices.update).not.toHaveBeenCalled();
      expect(linhas[0]).toEqual(expect.objectContaining({ status: 'erro', erro: 'talvez_nosso_resposta_perdida' }));
    });

    it('erro de recusa do aparelho + conflito no reenvio: continua alheio (ids_alheios + conflito)', async () => {
      linhaErro('Control iD: create_objects pins recusado pelo aparelho (HTTP 400)');
      client.enrollPerson.mockImplementation(async (_d: any, p: any) => {
        if (p.externalId === '123456') throw new ConflitoIdNoAparelhoError();
        return { faceId: p.externalId };
      });
      usar(pessoa());
      await service.syncPessoa(30);
      expect(mockPrisma.facial_Devices.update).toHaveBeenCalledWith({ where: { id: 900 }, data: { ids_alheios: JSON.stringify(['123456']) } });
      expect(linhas[0].status).toBe('conflito');
    });
  });
});
