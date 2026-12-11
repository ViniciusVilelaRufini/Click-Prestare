import { ForbiddenException } from '@nestjs/common';
import { MobileAuthService } from './mobile-auth.service';

/**
 * F3-2 (11/12): pelo `moradores/update` do app o morador trocava o PRÓPRIO `tipo` (ex.: "funcionario") e passava a
 * entrar nas áreas sociais sem reserva. E editar sem mandar `tipo` regravava o default 'proprietario'.
 */
function montar(tipoAtual = 'inquilino') {
  const tx: any = { moradores: { update: jest.fn(async () => ({})) }, users: { update: jest.fn(async () => ({})) } };
  const prisma: any = {
    isConnected: true,
    moradores: {
      findUnique: jest.fn(async () => ({
        id: 10, id_user: 40, id_condominio: 1, email: 'v@x.com', nome: 'V', tipo: tipoAtual, data_nascimento: null, extra2: null,
        user: { id: 40, email: 'v@x.com', login: 'v@x.com', photo: null, profile_image: null },
      })),
      count: jest.fn(async () => 0),
    },
    users: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
    sindicos_Condominios: { count: jest.fn(async () => 0) },
    funcionarios: { count: jest.fn(async () => 0) },
    apartamentos_Users: { count: jest.fn(async () => 0) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const tenant: any = { assertEntidade: jest.fn(async () => undefined), assertPermissaoFuncionario: jest.fn(async () => undefined) };
  const svc = new MobileAuthService(prisma, { sign: jest.fn() } as any, {} as any, { isDataUrl: () => false } as any, {} as any, tenant);
  return { svc, tx };
}

const proprio = { sub: 40, nome: 'V', typeAccess: 'Morador', user: { id: 40 } } as any;
const sindico = { sub: 9, nome: 'Síndico', typeAccess: 'Sindico', user: { id: 9 } } as any;
const dadosGravados = (tx: any) => tx.moradores.update.mock.calls[0][0].data;

describe('F3-2 — o morador não muda o próprio tipo', () => {
  it.each(['funcionario', 'proprietario'])('autoedição com tipo=%s: o tipo é ignorado', async (t) => {
    const { svc, tx } = montar();
    await svc.saveMorador({ morador: { id: 10, nome: 'V2', tipo: t } }, true, proprio);
    expect(dadosGravados(tx)).toMatchObject({ nome: 'V2' });
    expect(dadosGravados(tx)).not.toHaveProperty('tipo');
  });

  it('autoedição pelo campo vinculo também é ignorada', async () => {
    const { svc, tx } = montar();
    await svc.saveMorador({ morador: { id: 10, vinculo: 'Proprietário' } }, true, proprio);
    expect(dadosGravados(tx)).not.toHaveProperty('tipo');
  });

  it('edição sem tipo não regrava o default "proprietario"', async () => {
    const { svc, tx } = montar('inquilino');
    await svc.saveMorador({ morador: { id: 10, nome: 'Novo' } }, true, sindico);
    expect(dadosGravados(tx)).not.toHaveProperty('tipo');
  });

  it('síndico troca o tipo de outro morador', async () => {
    const { svc, tx } = montar('inquilino');
    await svc.saveMorador({ morador: { id: 10, tipo: 'Proprietário' } }, true, sindico);
    expect(dadosGravados(tx)).toMatchObject({ tipo: 'proprietario' });
  });

  it('funcionário do app com a flag não marca morador como "funcionario" (só o síndico)', async () => {
    const { svc, tx } = montar('inquilino');
    const func = { sub: 50, nome: 'F', typeAccess: 'Funcionario', user: { id: 50 } } as any;
    await expect(svc.saveMorador({ morador: { id: 10, tipo: 'funcionario' } }, true, func)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.moradores.update).not.toHaveBeenCalled();
  });
});
