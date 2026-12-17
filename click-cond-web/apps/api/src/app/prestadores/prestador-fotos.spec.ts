jest.mock('../common/storage/fotos-sem-referencia', () => ({
  ...jest.requireActual('../common/storage/fotos-sem-referencia'),
  apagarFotosSemReferencia: jest.fn(async () => ({ apagadas: 0, mantidas: 0, falhas: 0 })),
}));
import { apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { PrestadoresService } from './prestadores.service';

/**
 * C10 (12/12): remover o prestador ou trocar a foto dele deixava o rosto e o documento antigos no bucket,
 * sem nenhuma linha apontando para eles. O arquivo sai depois do commit, só se nada mais o referencia.
 */
describe('PrestadoresService — arquivos das fotos', () => {
  const sindico = { sub: 51, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' } as any;
  const ANTIGA = 'https://pub/prestadores/antiga.jpg';
  const DOC = 'https://pub/prestadores/doc.jpg';

  function build() {
    const prestador = {
      id: 1, id_condominio: 1, id_apartamento: null, face_id: null, email: null, nome: 'Eletricista',
      telefone: null, foto_pessoa: ANTIGA, foto_documento: DOC, bloqueado: 0,
    };
    const prisma: any = {
      isConnected: true,
      prestadores_servico: {
        findUnique: jest.fn(async () => ({ ...prestador })),
        findFirst: jest.fn(async () => null),
        update: jest.fn(async ({ data }: any) => ({ ...prestador, ...data })),
        delete: jest.fn(async () => ({})),
      },
      funcionarios_Portaria: { findFirst: jest.fn(async () => null) },
      users: { findFirst: jest.fn(async () => null) },
      funcionarios: { findFirst: jest.fn(async () => null) },
    };
    prisma.$transaction = jest.fn(async (fn: any) => (typeof fn === 'function' ? fn(prisma) : Promise.all(fn)));
    const tenant: any = {
      assertCondominio: jest.fn(async () => undefined),
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
    };
    const storage: any = { enabled: true, isDataUrl: () => false, uploadDataUrl: jest.fn(), exigirArquivoDoRegistro: jest.fn(async () => undefined) };
    const facial: any = {
      syncPrestadorServico: jest.fn(async () => ({})),
      unsyncPrestadorServico: jest.fn(async () => ({})),
      syncDepoisDeFotoNova: jest.fn(async () => ({})),
      avaliarFotoAoSalvar: jest.fn(),
    };
    return { svc: new PrestadoresService(prisma, storage, facial, tenant), prisma, storage, facial };
  }

  beforeEach(() => (apagarFotosSemReferencia as jest.Mock).mockClear());

  it('remove: depois do delete, apaga o rosto e o documento', async () => {
    const { svc, prisma, storage } = build();
    await svc.remove(1, 1, sindico);
    expect(apagarFotosSemReferencia).toHaveBeenCalledWith(prisma, storage, [ANTIGA, DOC], ['prestadores/'], expect.anything());
  });

  it('update com foto nova: apaga só a foto antiga substituída', async () => {
    const { svc, prisma, storage } = build();
    await svc.update(1, { foto_pessoa: 'https://pub/prestadores/nova.jpg' } as any, 1, sindico);
    expect(apagarFotosSemReferencia).toHaveBeenCalledWith(prisma, storage, [ANTIGA], ['prestadores/'], expect.anything());
  });

  it('update sem trocar a foto: nada a apagar', async () => {
    const { svc } = build();
    await svc.update(1, { nome: 'Outro', foto_pessoa: ANTIGA } as any, 1, sindico);
    const chamadas = (apagarFotosSemReferencia as jest.Mock).mock.calls;
    expect(chamadas.every(([, , urls]) => urls.length === 0)).toBe(true);
  });

  describe('Entrega A: foto nova passa pela avaliação antes do sync', () => {
    it('prestador: update com foto nova → syncDepoisDeFotoNova("prestador", id); sem foto → syncPrestadorServico', async () => {
      const a = build();
      await a.svc.update(1, { foto_pessoa: 'https://pub/prestadores/nova.jpg' } as any, 1, sindico);
      expect(a.facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('prestador', 1);
      expect(a.facial.syncPrestadorServico).not.toHaveBeenCalled();

      const b = build();
      await b.svc.update(1, { nome: 'Outro' } as any, 1, sindico);
      expect(b.facial.syncPrestadorServico).toHaveBeenCalledWith(1);
      expect(b.facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('prestador: update reenviando a mesma foto → sync de hoje, sem avaliação', async () => {
      const { svc, facial } = build();
      await svc.update(1, { nome: 'Outro', foto_pessoa: ANTIGA } as any, 1, sindico);
      expect(facial.syncPrestadorServico).toHaveBeenCalledWith(1);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });

    it('prestador: remover a foto → sync de hoje (tira o rosto), sem avaliação', async () => {
      const { svc, facial } = build();
      await svc.update(1, { foto_pessoa: null } as any, 1, sindico);
      expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
    });
  });
});
