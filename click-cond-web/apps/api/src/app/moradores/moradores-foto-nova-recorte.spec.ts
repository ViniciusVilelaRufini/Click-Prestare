import { MoradoresService } from './moradores.service';

/**
 * Entrega A (17/12): só a foto que ESTE pedido gravou (não vazia e diferente da anterior) passa pela avaliação
 * ao salvar (syncDepoisDeFotoNova). Editar sem trocar a foto, ou reenviar a mesma URL, segue o sync de hoje e
 * não marca nada para recorte.
 */
describe('MoradoresService — foto nova vai pela avaliação antes do sync', () => {
  const FOTO = 'https://bucket/moradores/rosto.jpg';

  function facialMock() {
    return {
      syncMorador: jest.fn().mockResolvedValue({}),
      syncDepoisDeFotoNova: jest.fn().mockResolvedValue({}),
    };
  }

  function harnessUpdate(over: any = {}) {
    const registro: any = {
      id: 5, id_condominio: 1, id_user: 50, nome: 'Ana', documento: null, email: 'ana@x.com', telefone: '11999990000',
      tipo: 'proprietario', bloco: 'A', apartamento: '101', data_nascimento: new Date('1980-04-19'),
      foto_pessoa: FOTO, foto_documento: null, tag_rfid: null, qrcode_acesso: null, face_id: 'F1', extra2: null,
      user: { id: 50, photo: FOTO, profile_image: FOTO, apartamentosUsers: [] },
      ...over,
    };
    const prisma: any = {
      isConnected: true,
      moradores: {
        findUnique: jest.fn().mockResolvedValue(registro),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...registro, ...data })),
        count: jest.fn().mockResolvedValue(0),
      },
      users: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn().mockResolvedValue({}) },
      apartamentos_Users: {
        findMany: jest.fn().mockResolvedValue([{ id: 900, id_apto: 10, apartamento: { bloco: 'A', apto: '101' } }]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn(), create: jest.fn(), deleteMany: jest.fn(), updateMany: jest.fn(),
      },
      apartamentos: { findUnique: jest.fn().mockResolvedValue({ id: 10, id_condominio: 1, bloco: 'A', apto: '101' }) },
      sindicos_Condominios: { count: jest.fn().mockResolvedValue(0) },
      funcionarios: { count: jest.fn().mockResolvedValue(0) },
      funcionarios_Portaria: { count: jest.fn().mockResolvedValue(0) },
      visitantes: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    prisma.$transaction = jest.fn((fn: any) => fn(prisma));
    const storage: any = {
      isDataUrl: (v: string) => String(v).startsWith('data:'),
      uploadDataUrl: jest.fn().mockResolvedValue('https://bucket/moradores/nova.jpg'),
      exigirArquivoDoRegistro: jest.fn(async () => undefined),
    };
    const facial = facialMock();
    const service = new MoradoresService(prisma, {} as any, storage, facial as any, { registrar: jest.fn().mockResolvedValue({}) } as any, {} as any);
    return { service, prisma, facial };
  }

  function harnessCreate() {
    const tx: any = {
      users: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 99 }), update: jest.fn() },
      apartamentos: { findUnique: jest.fn().mockResolvedValue({ id: 10, id_condominio: 1, bloco: 'A', apto: '101' }) },
      apartamentos_Users: { create: jest.fn().mockResolvedValue({}) },
      moradores: { create: jest.fn(async ({ data }: any) => ({ id: 31, ...data })) },
    };
    const prisma: any = {
      isConnected: true,
      $transaction: jest.fn(async (fn: any) => fn(tx)),
      apartamentos: { findUnique: jest.fn().mockResolvedValue({ id: 10, id_condominio: 1, bloco: 'A', apto: '101' }) },
      funcionarios_Portaria: { count: jest.fn().mockResolvedValue(0) },
      moradores: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockResolvedValue({ id: 31, nome: 'X', id_user: 99, user: { photo: null, apartamentosUsers: [] } }),
      },
      visitantes: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const storage: any = {
      isDataUrl: (v: string) => String(v ?? '').startsWith('data:'),
      exigirArquivoDoRegistro: jest.fn(async () => undefined),
      uploadDataUrl: jest.fn(async () => 'https://bucket/moradores/nova.jpg'),
      deleteUrl: jest.fn(async () => true),
    };
    const facial = facialMock();
    const service = new MoradoresService(
      prisma,
      { sendWelcomeMorador: jest.fn().mockResolvedValue({}) } as any,
      storage,
      facial as any,
      { registrar: jest.fn().mockResolvedValue({}) } as any,
      { enviarMorador: jest.fn().mockResolvedValue({ enviado: false }) } as any,
    );
    return { service, facial };
  }

  it('morador: editar a unidade sem trocar a foto → syncMorador direto, sem syncDepoisDeFotoNova', async () => {
    const { service, facial } = harnessUpdate();
    await service.update(5, { telefone: '17999990000', id_apartamento: 10 } as any);
    expect(facial.syncMorador).toHaveBeenCalledWith(5);
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
  });

  it('morador: editar o telefone sem trocar a foto → nenhuma avaliação', async () => {
    const { service, facial } = harnessUpdate();
    await service.update(5, { telefone: '17999990000' } as any);
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
  });

  it('morador: reenviar a mesma URL de foto → sem syncDepoisDeFotoNova', async () => {
    const { service, facial } = harnessUpdate();
    await service.update(5, { telefone: '17999990000', foto_pessoa: FOTO } as any);
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
  });

  it('morador: trocar a foto → syncDepoisDeFotoNova("morador", id) e não syncMorador direto', async () => {
    const { service, facial } = harnessUpdate();
    await service.update(5, { foto_pessoa: 'data:image/jpeg;base64,AAA' } as any);
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 5);
    expect(facial.syncMorador).not.toHaveBeenCalled();
  });

  it('morador: remover a foto → sync de hoje (tira o rosto), sem avaliação', async () => {
    const { service, facial } = harnessUpdate();
    await service.update(5, { foto_pessoa: null } as any);
    expect(facial.syncMorador).toHaveBeenCalledWith(5);
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
  });

  it('morador: criar com foto → syncDepoisDeFotoNova; criar sem foto → sync de hoje (nenhum)', async () => {
    const a = harnessCreate();
    await a.service.create({
      nome: 'Ana', id_apartamento: 10, id_condominio: 1, data_nascimento: '1980-04-19', foto_pessoa: 'data:image/jpeg;base64,AAA',
    } as any);
    expect(a.facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 31);
    expect(a.facial.syncMorador).not.toHaveBeenCalled();

    const b = harnessCreate();
    await b.service.create({ nome: 'Ana', id_apartamento: 10, id_condominio: 1 } as any);
    expect(b.facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    expect(b.facial.syncMorador).not.toHaveBeenCalled();
  });
});
