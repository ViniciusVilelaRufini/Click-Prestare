import { MobileAuthService } from './mobile-auth.service';

/**
 * IA de diagnóstico, entrega 3 (R7): a foto trocada pelo app (Perfil > Editar > foto, `/moradores/update`)
 * não chegava ao facial de quem já estava `synced` — o `tickSyncRetry` só refaz os pendentes. O update
 * agora sincroniza quando `foto_pessoa` mudou (o sync confere consentimento e idade). Entrega A: pela
 * `facial.syncDepoisDeFotoNova`, que avalia a foto antes.
 */
const FOTO_ATUAL = 'https://bucket.s3.amazonaws.com/moradores/atual.jpg';

function montar(opts: { fotoNova: string; sync?: jest.Mock } ) {
  const tx: any = { moradores: { update: jest.fn(async () => ({})) }, users: { update: jest.fn(async () => ({})) } };
  const prisma: any = {
    isConnected: true,
    moradores: {
      findUnique: jest.fn(async () => ({
        id: 10, id_user: 40, id_condominio: 1, email: 'v@x.com', nome: 'V', data_nascimento: new Date('1980-01-01'),
        extra2: null, foto_pessoa: FOTO_ATUAL, face_sync_error: null,
        user: { id: 40, email: 'v@x.com', login: 'v@x.com', photo: FOTO_ATUAL, profile_image: FOTO_ATUAL },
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
    uploadDataUrl: jest.fn(async () => opts.fotoNova),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
  };
  // Entrega A: a foto nova vai pela avaliação antes do sync (syncDepoisDeFotoNova chama o syncMorador).
  const facial: any = {
    syncMorador: jest.fn(async () => ({})),
    syncDepoisDeFotoNova: opts.sync ?? jest.fn(async () => ({})),
    avaliarFotoAoSalvar: jest.fn(),
  };
  const tenant: any = { assertEntidade: jest.fn(async () => undefined), assertPermissaoFuncionario: jest.fn(async () => undefined) };
  const svc = new MobileAuthService(prisma, { sign: jest.fn(() => 'tok') } as any, {} as any, storage, facial, tenant, {} as any, {} as any, {} as any, {} as any);
  return { svc, facial, tx };
}

const titular = { sub: 40, typeAccess: 'Morador', user: { id: 40 } } as any;

describe('saveMorador (app) — foto nova vai ao facial', () => {
  it('saveMorador: foto nova pelo app chama syncDepoisDeFotoNova uma vez', async () => {
    const { svc, facial, tx } = montar({ fotoNova: 'https://bucket.s3.amazonaws.com/moradores/nova.jpg' });
    await svc.saveMorador({ morador: { id: 10, photo: 'data:image/jpeg;base64,AAAA' } }, true, titular);
    expect(tx.moradores.update.mock.calls[0][0].data).toMatchObject({ foto_pessoa: 'https://bucket.s3.amazonaws.com/moradores/nova.jpg' });
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledTimes(1);
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 10);
  });

  it('saveMorador: mesma foto não sincroniza nem avalia', async () => {
    // O app reenvia a URL atual num simples "Salvar".
    const { svc, facial } = montar({ fotoNova: FOTO_ATUAL });
    await svc.saveMorador({ morador: { id: 10, nome: 'V', photo: FOTO_ATUAL } }, true, titular);
    expect(facial.syncMorador).not.toHaveBeenCalled();
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
  });

  it('saveMorador: edição sem foto não sincroniza nem avalia', async () => {
    const { svc, facial } = montar({ fotoNova: FOTO_ATUAL });
    await svc.saveMorador({ morador: { id: 10, nome: 'Novo nome' } }, true, titular);
    expect(facial.syncMorador).not.toHaveBeenCalled();
    expect(facial.syncDepoisDeFotoNova).not.toHaveBeenCalled();
  });

  it('saveMorador: falha do sync não derruba a edição', async () => {
    const sync = jest.fn(async () => { throw new Error('terminal offline'); });
    const { svc } = montar({ fotoNova: 'https://bucket.s3.amazonaws.com/moradores/nova.jpg', sync });
    await expect(
      svc.saveMorador({ morador: { id: 10, photo: 'data:image/jpeg;base64,AAAA' } }, true, titular),
    ).resolves.toBeDefined();
    expect(sync).toHaveBeenCalledTimes(1);
  });
});
