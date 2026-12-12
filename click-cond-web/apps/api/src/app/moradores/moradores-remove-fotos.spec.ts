jest.mock('../common/storage/fotos-sem-referencia', () => ({
  ...jest.requireActual('../common/storage/fotos-sem-referencia'),
  apagarFotosSemReferencia: jest.fn(async () => ({ apagadas: 0, mantidas: 0, falhas: 0 })),
}));
import { apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { MoradoresService } from './moradores.service';

/**
 * C10 (12/12): remover o morador no console apagava a linha e deixava no bucket o rosto e o documento
 * (biometria sem prazo). O arquivo sai depois do commit — só se nenhuma outra linha o referencia.
 */
describe('MoradoresService.remove — arquivos das fotos', () => {
  function montar(opts: { deleteFalha?: boolean } = {}) {
    const tx: any = {
      apartamentos: { findMany: jest.fn(async () => []) },
      apartamentos_Users: { deleteMany: jest.fn(async () => ({ count: 0 })) },
      moradores: {
        delete: jest.fn(async () => {
          if (opts.deleteFalha) throw Object.assign(new Error('FK'), { code: 'P2003' });
          return {};
        }),
      },
    };
    const prisma: any = {
      isConnected: true,
      moradores: {
        findUnique: jest.fn(async () => ({
          face_id: null,
          id_condominio: 1,
          nome: 'Ana',
          id_user: null,
          foto_pessoa: 'https://pub/moradores/r.jpg',
          foto_documento: 'https://pub/moradores/d.jpg',
        })),
      },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    };
    const storage: any = { enabled: true };
    const facial: any = { unsyncMoradorExcluido: jest.fn(async () => true) };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const svc = new MoradoresService(prisma, {} as any, storage, facial, auditoria, {} as any);
    (svc as any).carregarContextoMorador = jest.fn(async () => null);
    return { svc, prisma, storage };
  }

  beforeEach(() => (apagarFotosSemReferencia as jest.Mock).mockClear());

  it('depois do delete, apaga o rosto e o documento (se nada mais os referencia)', async () => {
    const { svc, prisma, storage } = montar();
    await svc.remove(9);
    expect(apagarFotosSemReferencia).toHaveBeenCalledWith(
      prisma,
      storage,
      ['https://pub/moradores/r.jpg', 'https://pub/moradores/d.jpg'],
      ['moradores/'],
      expect.anything(),
    );
  });

  it('delete recusado: nenhum arquivo é apagado', async () => {
    const { svc } = montar({ deleteFalha: true });
    await expect(svc.remove(9)).rejects.toThrow();
    expect(apagarFotosSemReferencia).not.toHaveBeenCalled();
  });
});
