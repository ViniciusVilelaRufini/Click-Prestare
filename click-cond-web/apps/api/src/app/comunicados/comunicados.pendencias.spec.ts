import { BadRequestException } from '@nestjs/common';
import { ComunicadosService } from './comunicados.service';

/** Pendência da revisão: painel e lembrete validam o id (400, nunca 500). */
describe('ComunicadosService — id inválido em leituras() e lembrar()', () => {
  const prisma: any = { comunicados: { findUnique: jest.fn(), updateMany: jest.fn() } };
  const tenant: any = { assertEntidade: jest.fn(), assertPermissaoFuncionario: jest.fn() };
  const svc: any = new (ComunicadosService as any)(prisma, {}, tenant, {});
  const staff: any = { sub: 1, typeAccess: 'sindico' };

  it.each([NaN, 0, -1, 1.5, undefined])('id %p -> 400 sem tocar no banco', async (id) => {
    await expect(svc.leituras(4, id, staff)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.lembrar(4, id, staff)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.comunicados.findUnique).not.toHaveBeenCalled();
    expect(prisma.comunicados.updateMany).not.toHaveBeenCalled();
  });
});
