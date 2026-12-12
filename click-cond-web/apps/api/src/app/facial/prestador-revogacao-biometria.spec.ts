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

  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const PRESTADOR = {
    id: 5, id_condominio: 1, nome: 'Zé Jardineiro', foto_pessoa: 'https://b/prestadores/p.jpg', face_id: 'prestador_servico_5',
    dias_semana: 'seg,ter,qua,qui,sex,sab,dom', bloqueado: 0, data_hora_termino: null,
  };
  const VISITANTE = {
    id: 8, id_condominio: 1, nome: 'Lia Souza', foto_pessoa: 'https://b/visitantes/v.jpg', face_id: 'visitante_8', is_prestador: 0, doc_identificacao: null,
  };

  const PESSOA = {
    id: 30, id_condominio: 1, nome: 'Rodrigo Alves', tipo_pessoa: 'visitante', doc_identificacao: null, bloqueado: 0,
    foto_pessoa: 'https://b/visitantes/1-recorte.jpg', face_id: 'pessoa_30', visitas: [],
  };

  beforeEach(() => {
    prisma = {
      isConnected: true,
      prestadores_servico: { findUnique: jest.fn(async () => ({ ...PRESTADOR })), update: jest.fn(async () => ({})) },
      visitantes: { findUnique: jest.fn(async () => ({ ...VISITANTE })), update: jest.fn(async () => ({})) },
      pessoas: { findUnique: jest.fn(async () => ({ ...PESSOA })), update: jest.fn(async () => ({})) },
      facial_Devices: { findMany: jest.fn(async () => [{ id: 1 }]) },
    };
    auditoria.registrar.mockClear();
    service = new FacialService(prisma, {} as any, {} as any, {} as any, auditoria, {} as any, {} as any, {} as any, {} as any, consentimentosTerceiros);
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

  // 12/12 (revisão da integração): a regra "sem declaração = tira o rosto" pega também quem nunca
  // declarou (cadastro antigo), não só quem revogou. Cada remoção fica na auditoria do condomínio,
  // para o síndico entender por que alguém deixou de entrar pelo rosto.
  const auditoriaDaRemocao = (entidade_id: number, nome: string) =>
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        id_condominio: 1,
        acao: 'BIOMETRIA_SEM_DECLARACAO',
        modulo: 'facial',
        entidade_id,
        autor_tipo: 'sistema',
        descricao: expect.stringMatching(new RegExp(`${nome}.*declaração`)),
      }),
    );

  it('prestador: a remoção por falta de declaração fica na auditoria', async () => {
    jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(true);
    await service.syncPrestadorServicoComLock(5, {});
    auditoriaDaRemocao(5, 'Zé Jardineiro');
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('visitante legado: a remoção por falta de declaração fica na auditoria', async () => {
    jest.spyOn(service, 'unsyncVisitante').mockResolvedValue(true);
    await service.syncVisitanteComLock(8, {});
    auditoriaDaRemocao(8, 'Lia Souza');
  });

  it('pessoa: a remoção por falta de declaração fica na auditoria', async () => {
    jest.spyOn(service, 'unsyncPessoa').mockResolvedValue(true);
    await service.syncPessoaComLock(30, {});
    expect(prisma.pessoas.update).toHaveBeenCalledWith({
      where: { id: 30 },
      data: { face_id: null, face_sync_status: null, face_sync_error: null },
    });
    auditoriaDaRemocao(30, 'Rodrigo Alves');
  });

  it('remoção pendente (terminal fora do ar) ou nada a remover: não registra (só a remoção que aconteceu)', async () => {
    jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(false);
    jest.spyOn(service, 'markPrestadorSyncStatus').mockResolvedValue(undefined);
    await service.syncPrestadorServicoComLock(5, {});
    prisma.visitantes.findUnique.mockResolvedValue({ ...VISITANTE, face_id: null });
    await service.syncVisitanteComLock(8, {});
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('auditoria fora do ar não impede a remoção do rosto', async () => {
    auditoria.registrar.mockRejectedValueOnce(new Error('banco fora'));
    jest.spyOn(service, 'unsyncPrestadorServico').mockResolvedValue(true);
    const r = await service.syncPrestadorServicoComLock(5, {});
    expect(r).toMatchObject({ removed: true, reason: 'sem_consentimento_biometria' });
  });
});
