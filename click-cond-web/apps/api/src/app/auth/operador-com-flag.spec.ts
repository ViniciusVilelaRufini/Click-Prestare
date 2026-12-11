import { ForbiddenException } from '@nestjs/common';
import { TenantAccessService } from './tenant-access.service';
import { isOperador } from './tenant.util';
import type { JwtPayload } from './jwt-payload.interface';

/**
 * Auditoria IDOR 11/12 (causa comum): `assertOperador` tratava QUALQUER funcionário do app como operador do console
 * e as flags da ficha eram esquecidas em várias rotas. `assertOperadorCom` junta o papel e a flag.
 */
describe('TenantAccessService.assertOperadorCom', () => {
  function build(func: Record<string, number> | null, conectado = true) {
    const prisma: any = {
      isConnected: conectado,
      funcionarios: { findFirst: jest.fn(async () => func) },
      users: { findUnique: jest.fn(async () => null) },
      funcionarios_Portaria: { findMany: jest.fn(async () => []) },
    };
    return { svc: new TenantAccessService(prisma), prisma };
  }

  const funcApp: JwtPayload = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' };
  const funcQr: JwtPayload = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario', id_condominio: 1, turno: 'Porteiro (App)' };
  const sindico: JwtPayload = { sub: 22, nome: 'Síndico', typeAccess: 'Sindico' };
  const consoleOp: JwtPayload = { sub: 23, nome: 'Porteiro', id_condominio: 1, turno: 'Manhã' };
  const morador: JwtPayload = { sub: 21, nome: 'Morador', typeAccess: 'Morador' };

  it('funcionário do app SEM a flag: 403', async () => {
    const { svc } = build({ apartamentos: 0 });
    await expect(svc.assertOperadorCom(1, 'apartamentos', funcApp)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('funcionário do app COM a flag: passa', async () => {
    const { svc } = build({ apartamentos: 1 });
    await expect(svc.assertOperadorCom(1, 'apartamentos', funcApp)).resolves.toBeUndefined();
  });

  it('sessão de console aberta pelo QR por funcionário também depende da flag', async () => {
    const { svc } = build({ cadastrar_visitante: 0 });
    await expect(svc.assertOperadorCom(1, 'cadastrar_visitante', funcQr)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('banco fora do ar nega o funcionário (falha fechada)', async () => {
    const { svc } = build({ apartamentos: 1 }, false);
    await expect(svc.assertOperadorCom(1, 'apartamentos', funcApp)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['síndico', sindico],
    ['console com login de portaria', consoleOp],
  ])('%s passa sem consultar a ficha', async (_l, p) => {
    const { svc, prisma } = build(null);
    await expect(svc.assertOperadorCom(1, 'apartamentos', p)).resolves.toBeUndefined();
    expect(prisma.funcionarios.findFirst).not.toHaveBeenCalled();
  });

  it('morador: 403', async () => {
    const { svc } = build(null);
    await expect(svc.assertOperadorCom(1, 'apartamentos', morador)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('podeOperadorCom devolve booleano', async () => {
    expect(await build({ apartamentos: 0 }).svc.podeOperadorCom(1, 'apartamentos', funcApp)).toBe(false);
    expect(await build({ apartamentos: 1 }).svc.podeOperadorCom(1, 'apartamentos', funcApp)).toBe(true);
    expect(await build(null).svc.podeOperadorCom(1, 'apartamentos', morador)).toBe(false);
  });
});

describe('M1: papéis mágicos não liberam nada', () => {
  it.each(['admin', 'superadmin', 'administrador', 'Admin'])('typeAccess %s não é operador', (t) => {
    expect(isOperador({ sub: 1, nome: 'x', typeAccess: t } as JwtPayload)).toBe(false);
  });

  it('assertCondominio não tem bypass para admin', async () => {
    const prisma: any = {
      isConnected: true,
      apartamentos_Users: { findFirst: jest.fn(async () => null) },
    };
    const svc = new TenantAccessService(prisma);
    await expect(svc.assertCondominio(1, { sub: 9, nome: 'x', typeAccess: 'admin' } as JwtPayload))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertCondominio(1, { sub: 9, nome: 'x', role: 'admin' } as any))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});
