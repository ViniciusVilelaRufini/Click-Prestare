import { ForbiddenException } from '@nestjs/common';
import { MobileAuthService } from './mobile-auth.service';

const morador: any = { sub: 7, nome: 'Dono', typeAccess: 'Morador', user: { id: 7 } };

/** F3-5 (11/12): proprietário não liga como "familiar" a conta de morador de outra unidade. */
describe('insertFamiliar — conta de outra unidade', () => {
  function build(contaExistente: { id: number } | null, outraUnidade: boolean) {
    const prisma: any = {
      isConnected: true,
      apartamentos_Users: {
        findFirst: jest.fn(async (args: any) => {
          if (args.where.id_user === 7) return { tipo: 'proprietario' };
          return outraUnidade ? { id_apto: 99 } : null;
        }),
      },
      users: { findFirst: jest.fn(async () => contaExistente) },
    };
    const svc = new MobileAuthService(prisma, { sign: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any);
    const save = jest.spyOn(svc, 'saveMorador').mockResolvedValue('' as any);
    return { svc, save };
  }

  it('e-mail de morador de outra unidade: 403, nada gravado', async () => {
    const { svc, save } = build({ id: 50 }, true);
    await expect(svc.insertFamiliar({ morador: { id_apto: 3, nome: 'Vizinho', email: 'Viz@x.com' } }, morador))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(save).not.toHaveBeenCalled();
  });

  it('conta nova, ou conta sem unidade: segue para o cadastro', async () => {
    const nova = build(null, false);
    await nova.svc.insertFamiliar({ morador: { id_apto: 3, nome: 'Filho', email: 'filho@x.com' } }, morador);
    expect(nova.save).toHaveBeenCalled();
    const semUnidade = build({ id: 51 }, false);
    await semUnidade.svc.insertFamiliar({ morador: { id_apto: 3, nome: 'Filha', email: 'filha@x.com' } }, morador);
    expect(semUnidade.save).toHaveBeenCalled();
  });
});

/** F3-6 (11/12): morador só pré-registra encomenda para a própria unidade. */
describe('cadastrarRastreioMorador — unidade do vínculo', () => {
  function build() {
    const prisma: any = {
      isConnected: true,
      encomendas: { create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })) },
      apartamentos_Users: { findMany: jest.fn(async () => [{ apartamento: { bloco: 'A', apto: '101' } }]) },
    };
    const tenant: any = { assertCondominio: jest.fn(async () => undefined) };
    const svc = new MobileAuthService(prisma, { sign: jest.fn() } as any, {} as any, {} as any, {} as any, tenant);
    return { svc, prisma };
  }

  it('outra unidade no corpo: 403', async () => {
    const { svc, prisma } = build();
    await expect(
      svc.cadastrarRastreioMorador(7, { descricao: 'x', id_condominio: 1, destinatario_apto: '202', destinatario_bloco: 'B' }, morador),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.encomendas.create).not.toHaveBeenCalled();
  });

  it('a própria unidade: grava', async () => {
    const { svc, prisma } = build();
    await svc.cadastrarRastreioMorador(7, { descricao: 'x', id_condominio: 1, destinatario_apto: '101', destinatario_bloco: 'A' }, morador);
    expect(prisma.encomendas.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ destinatario_apto: '101', destinatario_bloco: 'A' }),
    });
  });
});
