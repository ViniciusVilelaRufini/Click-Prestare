import { MobileAuthService } from './mobile-auth.service';

/**
 * Entrega A (17/12): a foto trocada pelo app (Perfil > Editar ou o síndico pelo app) vai pela avaliação ao
 * salvar antes do sync (syncDepoisDeFotoNova). A mesma URL reenviada não dispara nada, como antes.
 */
const ATUAL = 'https://bucket/moradores/atual.jpg';
const NOVA = 'https://bucket/moradores/nova.jpg';

function app() {
  const tx: any = { moradores: { update: jest.fn(async () => ({})) }, users: { update: jest.fn(async () => ({})) } };
  const prisma: any = {
    isConnected: true,
    moradores: {
      findUnique: jest.fn(async () => ({
        id: 10, id_user: 40, id_condominio: 1, email: 'v@x.com', nome: 'V', data_nascimento: new Date('1980-01-01'),
        extra2: null, foto_pessoa: ATUAL,
        user: { id: 40, email: 'v@x.com', login: 'v@x.com', photo: ATUAL, profile_image: ATUAL },
      })),
      count: jest.fn(async () => 0),
    },
    users: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
    sindicos_Condominios: { count: jest.fn(async () => 0) },
    funcionarios: { count: jest.fn(async () => 0) },
    apartamentos_Users: { count: jest.fn(async () => 0) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const storage: any = {
    isDataUrl: (v: string) => String(v).startsWith('data:'),
    uploadDataUrl: jest.fn(async () => NOVA),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
  };
  const facial: any = {
    syncMorador: jest.fn(async () => ({})),
    syncDepoisDeFotoNova: jest.fn(async () => ({})),
    avaliarFotoAoSalvar: jest.fn(),
  };
  const tenant: any = { assertEntidade: jest.fn(async () => undefined), assertPermissaoFuncionario: jest.fn(async () => undefined) };
  const svc = new MobileAuthService(prisma, { sign: jest.fn(() => 'tok') } as any, {} as any, storage, facial, tenant);
  return { svc, facial };
}

const titular = { sub: 40, typeAccess: 'Morador', user: { id: 40 } } as any;
const sindico = { sub: 9, nome: 'Síndico X', typeAccess: 'Sindico', user: { id: 9 } } as any;
const flush = () => new Promise((r) => setImmediate(r));

describe('saveMorador — foto nova pela avaliação antes do sync', () => {
  it('app (saveMorador): autoedição com foto nova → syncDepoisDeFotoNova("morador")', async () => {
    const { svc, facial } = app();
    await svc.saveMorador({ morador: { id: 10, photo: 'data:image/jpeg;base64,AAA' } }, true, titular);
    await flush();
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 10);
    expect(facial.syncMorador).not.toHaveBeenCalled();
  });

  it('app: síndico troca a foto pelo app → também pela avaliação', async () => {
    const { svc, facial } = app();
    await svc.saveMorador({ morador: { id: 10, photo: 'data:image/jpeg;base64,AAA' } }, true, sindico);
    await flush();
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 10);
  });

  it('app: mesma URL → nenhum sync (como hoje)', async () => {
    const { svc, facial } = app();
    await svc.saveMorador({ morador: { id: 10, nome: 'V', photo: ATUAL } }, true, titular);
    await flush();
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    expect(facial.syncMorador).not.toHaveBeenCalled();
  });
});
