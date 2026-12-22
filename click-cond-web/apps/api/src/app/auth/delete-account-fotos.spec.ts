jest.mock('../common/storage/fotos-sem-referencia', () => ({
  ...jest.requireActual('../common/storage/fotos-sem-referencia'),
  apagarFotosSemReferencia: jest.fn(async () => ({ apagadas: 0, mantidas: 0, falhas: 0 })),
}));
import { apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { MobileAuthService } from './mobile-auth.service';

/**
 * C10 (12/12): a exclusão da conta apagava as linhas e deixava no bucket a foto do perfil e o rosto e o
 * documento de cada cadastro de morador — sem chave em lugar nenhum, impossível de achar depois.
 */
describe('MobileAuthService.deleteAccount — arquivos das fotos', () => {
  function montar(opts: { deleteFalha?: boolean } = {}) {
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn(async () => ({
          login: 'm@t',
          email: 'm@t',
          photo: 'https://pub/sindicos/p.jpg',
          profile_image: null,
        })),
      },
      funcionarios_Portaria: { deleteMany: jest.fn(async () => ({ count: 0 })) },
      funcionarios: { findMany: jest.fn(async () => []) },
      sindicos_Condominios: { findMany: jest.fn(async () => []) },
      moradores: {
        findMany: jest.fn(async () => [
          { id: 11, face_id: null, id_condominio: 1, foto_pessoa: 'https://pub/moradores/r.jpg', foto_documento: 'https://pub/moradores/d.jpg' },
        ]),
      },
      apartamentos_Users: { findMany: jest.fn(async () => []) },
      financeiro: { updateMany: jest.fn(async () => ({ count: 0 })) },
      comunicados_Leituras: { updateMany: jest.fn(async () => ({ count: 0 })) },
      $executeRaw: jest.fn(async () => {
        if (opts.deleteFalha) throw new Error('FK');
        return 1;
      }),
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };
    const storage: any = { enabled: true };
    const facial: any = { unsyncMoradorExcluido: jest.fn(async () => true) };
    const svc = new MobileAuthService(prisma, {} as any, {} as any, storage, facial, {} as any, {} as any, {} as any, {} as any, {} as any);
    (svc as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    return { svc, prisma, storage };
  }

  beforeEach(() => (apagarFotosSemReferencia as jest.Mock).mockClear());

  it('depois do DELETE, apaga a foto do perfil e o rosto/documento dos cadastros de morador (se nada mais os referencia)', async () => {
    const { svc, prisma, storage } = montar();
    await expect(svc.deleteAccount(5)).resolves.toEqual({ success: true });
    expect(apagarFotosSemReferencia).toHaveBeenCalledTimes(1);
    const [p, s, urls, prefixos] = (apagarFotosSemReferencia as jest.Mock).mock.calls[0];
    expect(p).toBe(prisma);
    expect(s).toBe(storage);
    expect(urls).toEqual(
      expect.arrayContaining(['https://pub/sindicos/p.jpg', 'https://pub/moradores/r.jpg', 'https://pub/moradores/d.jpg']),
    );
    expect(prefixos).toEqual(expect.arrayContaining(['moradores/', 'sindicos/']));
  });

  it('DELETE recusado: nenhum arquivo é apagado', async () => {
    const { svc } = montar({ deleteFalha: true });
    await expect(svc.deleteAccount(5)).rejects.toThrow('FK');
    expect(apagarFotosSemReferencia).not.toHaveBeenCalled();
  });
});
