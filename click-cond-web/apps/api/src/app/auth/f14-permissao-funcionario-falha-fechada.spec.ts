import { ForbiddenException } from '@nestjs/common';
import { TenantAccessService } from './tenant-access.service';
import type { JwtPayload } from './jwt-payload.interface';

/** F14 (11/12) — banco sem conexão NEGA o funcionário do app (falha fechada); síndico/console passam. */
describe('F14 — assertPermissaoFuncionario falha fechada', () => {
  const prisma: any = { isConnected: false, funcionarios: { findFirst: jest.fn() } };
  const svc = new TenantAccessService(prisma);

  it('funcionário do app com o banco fora: 403', async () => {
    const func: JwtPayload = { sub: 46, nome: 'J', typeAccess: 'Funcionario' } as any;
    await expect(svc.assertPermissaoFuncionario(4, 'comunicados', func)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.funcionarios.findFirst).not.toHaveBeenCalled();
  });

  it('síndico e console (sem papel de funcionário do app) seguem passando', async () => {
    await expect(svc.assertPermissaoFuncionario(4, 'comunicados', { sub: 1, typeAccess: 'Sindico' } as any)).resolves.toBeUndefined();
    await expect(svc.assertPermissaoFuncionario(4, 'comunicados', { sub: 2, typeAccess: 'Portaria' } as any)).resolves.toBeUndefined();
  });
});
