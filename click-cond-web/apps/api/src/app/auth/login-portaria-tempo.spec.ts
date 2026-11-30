import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

/** Achado de varredura: o 401 de conta inexistente voltava em ~50 ms contra ~300 ms da senha errada (bcrypt). */
describe('AuthService.loginPortaria — sem enumeração por tempo', () => {
  it('roda bcrypt.compare mesmo quando o login não existe', async () => {
    const prisma: any = {
      isConnected: true,
      funcionarios_Portaria: { findFirst: jest.fn(async () => null) },
      users: { findFirst: jest.fn(async () => null) },
    };
    const svc = new AuthService(prisma, { sign: jest.fn() } as any, {} as any);
    const spy = jest.spyOn(bcrypt, 'compare');
    await expect(svc.loginPortaria('naoexiste', 'qualquer')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe('qualquer');
    spy.mockRestore();
  });
});
