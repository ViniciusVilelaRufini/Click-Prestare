import { MobileAuthService } from './mobile-auth.service';
import { refFoto } from '../diagnostico/envios.service';

/**
 * Entrega A (Task 9): a selfie do próprio titular sem prova de vida (galeria ou câmera indisponível) fica marcada
 * em `foto_sem_prova_vida` com o ref da foto. Só a autoedição que troca a foto grava; síndico, porteiro e console
 * nunca gravam. Corpo sem `prova_vida` (app antigo) grava null quando a foto muda.
 */
const ATUAL = 'https://bucket/moradores/atual.jpg';
const urlNova = 'https://bucket/moradores/nova.jpg';

function app() {
  const tx: any = { moradores: { update: jest.fn(async () => ({})) }, users: { update: jest.fn(async () => ({})) } };
  const prisma: any = {
    isConnected: true,
    moradores: {
      findUnique: jest.fn(async () => ({
        id: 10, id_user: 40, id_condominio: 1, email: 'v@x.com', nome: 'V', data_nascimento: new Date('1980-01-01'),
        extra2: null, foto_pessoa: ATUAL, foto_sem_prova_vida: null,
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
    uploadDataUrl: jest.fn(async () => urlNova),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
  };
  const facial: any = { syncMorador: jest.fn(async () => ({})), syncDepoisDeFotoNova: jest.fn(async () => ({})) };
  const tenant: any = { assertEntidade: jest.fn(async () => undefined), assertPermissaoFuncionario: jest.fn(async () => undefined) };
  const svc = new MobileAuthService(prisma, { sign: jest.fn(() => 'tok') } as any, {} as any, storage, facial, tenant);
  // A gravação do cadastro sai pela transação (tx.moradores.update).
  return { svc, prisma: { ...prisma, moradores: { ...prisma.moradores, update: tx.moradores.update } } };
}

const titular = { sub: 40, typeAccess: 'Morador', user: { id: 40 } } as any;
const sindico = { sub: 9, nome: 'Síndico X', typeAccess: 'Sindico', user: { id: 9 } } as any;
const FOTO_NOVA = 'data:image/jpeg;base64,AAA';
const dataGravada = (prisma: any) => prisma.moradores.update.mock.calls[0][0].data;

describe('saveMorador — marca "sem prova de vida"', () => {
  it('autoedição com foto nova e prova_vida sem_prova → grava refFoto(url nova)', async () => {
    const { svc, prisma } = app();
    await svc.saveMorador({ morador: { id: 10, photo: FOTO_NOVA, prova_vida: 'sem_prova' } }, true, titular);
    expect(prisma.moradores.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ foto_sem_prova_vida: refFoto(urlNova) }) }),
    );
  });

  it('autoedição com prova_vida feita → grava null', async () => {
    const { svc, prisma } = app();
    await svc.saveMorador({ morador: { id: 10, photo: FOTO_NOVA, prova_vida: 'feita' } }, true, titular);
    expect(dataGravada(prisma)).toHaveProperty('foto_sem_prova_vida', null);
  });

  it('autoedição sem trocar a foto → não grava a coluna', async () => {
    const { svc, prisma } = app();
    await svc.saveMorador({ morador: { id: 10, nome: 'V', photo: ATUAL, prova_vida: 'sem_prova' } }, true, titular);
    expect(dataGravada(prisma)).not.toHaveProperty('foto_sem_prova_vida');
  });

  it('síndico editando outro morador com prova_vida sem_prova → não grava a coluna', async () => {
    const { svc, prisma } = app();
    await svc.saveMorador({ morador: { id: 10, photo: FOTO_NOVA, prova_vida: 'sem_prova' } }, true, sindico);
    expect(dataGravada(prisma)).toHaveProperty('foto_pessoa', urlNova);
    expect(dataGravada(prisma)).not.toHaveProperty('foto_sem_prova_vida');
  });

  it('corpo sem prova_vida (app antigo) → grava null só se a foto mudou', async () => {
    const a = app();
    await a.svc.saveMorador({ morador: { id: 10, photo: FOTO_NOVA } }, true, titular);
    expect(dataGravada(a.prisma)).toHaveProperty('foto_sem_prova_vida', null);

    const b = app();
    await b.svc.saveMorador({ morador: { id: 10, nome: 'Outro' } }, true, titular);
    expect(dataGravada(b.prisma)).not.toHaveProperty('foto_sem_prova_vida');
  });
});
