/**
 * C11 (12/12): o porteiro desmarca "Autorizo biometria" do prestador a pedido dele, mas o sync via o
 * consentimento falso e só devolvia `skipped` — o rosto ficava no terminal abrindo o portão e o
 * tickFantasmas registrava "revogação disparada" toda hora sem efeito. Agora o ramo sem consentimento
 * faz o mesmo que o da Pessoa: tira o rosto dos aparelhos e, se algum estiver fora, deixa 'pending'
 * para a retentativa.
 */
let FacialService: any;

describe('FacialService — revogar a biometria tira o rosto (prestador e visitante legado)', () => {
  beforeAll(() => {
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });

  const consentimentosTerceiros: any = { autorizouBiometria: jest.fn() };
  let prisma: any;
  let service: any;

  const PRESTADOR = {
    id: 5, id_condominio: 1, foto_pessoa: 'https://b/prestadores/p.jpg', face_id: 'prestador_servico_5',
    dias_semana: 'seg,ter,qua,qui,sex,sab,dom', bloqueado: 0, data_hora_termino: null,
  };
  const VISITANTE = {
    id: 8, id_condominio: 1, foto_pessoa: 'https://b/visitantes/v.jpg', face_id: 'visitante_8', is_prestador: 0, doc_identificacao: null,
  };

  beforeEach(() => {
    prisma = {
      isConnected: true,
      prestadores_servico: { findUnique: jest.fn(async () => ({ ...PRESTADOR })), update: jest.fn(async () => ({})) },
      visitantes: { findUnique: jest.fn(async () => ({ ...VISITANTE })), update: jest.fn(async () => ({})) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 1 }]) },
    };
    service = new FacialService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, consentimentosTerceiros);
    consentimentosTerceiros.autorizouBiometria.mockReset().mockResolvedValue(false);
  });

  it('prestador com rosto e consentimento revogado: remove dos terminais e zera o face_id', async () => {
    const unsync = jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(true);
    const r = await service.syncPrestadorServicoComLock(5, {});
    expect(unsync).toHaveBeenCalledWith(5, 'prestador_servico_5', 1);
    expect(prisma.prestadores_servico.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
    });
    expect(r).toMatchObject({ removed: true, reason: 'sem_consentimento_biometria' });
  });

  it('prestador: terminal fora do ar na remoção → face_id fica e status pending (retentativa)', async () => {
    jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(false);
    const mark = jest.spyOn(service, 'markPrestadorSyncStatus').mockResolvedValue(undefined);
    const r = await service.syncPrestadorServicoComLock(5, {});
    expect(mark).toHaveBeenCalledWith(5, 'pending');
    expect(prisma.prestadores_servico.update).not.toHaveBeenCalled();
    expect(r).toEqual({ ok: false, removed: false, reason: 'remocao_pendente' });
  });

  it('prestador bloqueado E com consentimento revogado: o rosto sai mesmo assim (E3 não fica refém da ordem)', async () => {
    prisma.prestadores_servico.findUnique.mockResolvedValue({ ...PRESTADOR, bloqueado: 1 });
    const unsync = jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(true);
    await service.syncPrestadorServicoComLock(5, {});
    expect(unsync).toHaveBeenCalled();
  });

  it('prestador sem rosto no terminal e sem consentimento: nada a remover', async () => {
    prisma.prestadores_servico.findUnique.mockResolvedValue({ ...PRESTADOR, face_id: null });
    const unsync = jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(true);
    const r = await service.syncPrestadorServicoComLock(5, {});
    expect(unsync).not.toHaveBeenCalled();
    expect(r).toEqual({ skipped: true, reason: 'sem_consentimento_biometria' });
  });

  it('visitante legado com rosto e consentimento revogado: remove e zera o face_id', async () => {
    const unsync = jest.spyOn(service, 'unsyncVisitante').mockResolvedValue(true);
    await service.syncVisitanteComLock(8, {});
    expect(unsync).toHaveBeenCalledWith(8, 'visitante_8', 1);
    expect(prisma.visitantes.update).toHaveBeenCalledWith({
      where: { id: 8 },
      data: { face_id: null, face_sync_status: null, face_sync_error: null, face_enrolled_at: null },
    });
  });

  it('visitante legado: remoção falhou → pending', async () => {
    jest.spyOn(service, 'unsyncVisitante').mockResolvedValue(false);
    const r = await service.syncVisitanteComLock(8, {});
    expect(prisma.visitantes.update).toHaveBeenCalledWith({ where: { id: 8 }, data: { face_sync_status: 'pending' } });
    expect(r).toEqual({ ok: false, removed: false, reason: 'remocao_pendente' });
  });
});
