import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { SessoesRevogadasService } from './sessoes-revogadas.service';
import type { JwtPayload } from './jwt-payload.interface';

/**
 * Varredura do console 30/11: o "Sair" só limpava o localStorage e o mesmo JWT seguia valendo por 24 h
 * (o `cred` só muda com a troca de senha). Agora cada sessão do console carrega um `sid`, o Sair revoga
 * esse `sid` no servidor e a JwtStrategy recusa o token em qualquer aba ou PC onde ele ainda esteja.
 */
describe('Console — Sair revoga a sessão (logout-portaria)', () => {
  const agoraSeg = () => Math.floor(Date.now() / 1000);
  const validar = (s: JwtStrategy, p: any) => Promise.resolve().then(() => s.validate(p));

  describe('login emite um sid por sessão', () => {
    const SENHA = 'senha-certa';
    let hash: string;
    beforeAll(async () => {
      hash = await bcrypt.hash(SENHA, 4);
    });

    function build(ehSindico: boolean) {
      const assinados: JwtPayload[] = [];
      const prisma: any = {
        isConnected: true,
        funcionarios_Portaria: {
          findFirst: jest.fn(async () => ({
            id: 3, nome: 'Porteiro', login: 'p@demo.com', password: hash, turno: 'Diurno', id_condominio: 7, ativo: 1,
          })),
          update: jest.fn(),
        },
        condominios: { findUnique: jest.fn(async () => ({ nome: 'Demo' })) },
        sindicos_Condominios: { findMany: jest.fn(async () => []) },
        users: {
          findFirst: jest.fn(async () =>
            ehSindico
              ? {
                  id: 42, login: 'p@demo.com', password: hash, sindicos: [{ name: 'Síndico' }],
                  sindicosCondominios: [{ id: 1, id_condominio: 7, condominio: { nome: 'Demo' } }],
                }
              : null,
          ),
        },
      };
      const jwt: any = { sign: jest.fn((p: JwtPayload) => { assinados.push(p); return 'tok'; }) };
      const svc = new AuthService(prisma, jwt, { get: jest.fn(), confirm: jest.fn() } as any);
      return { svc, assinados };
    }

    it.each([['porteiro', false], ['síndico', true]])('%s: token com sid, diferente a cada login', async (_n, sindico) => {
      const { svc, assinados } = build(sindico as boolean);
      await svc.loginPortaria('p@demo.com', SENHA);
      await svc.loginPortaria('p@demo.com', SENHA);
      expect(assinados).toHaveLength(2);
      expect(typeof (assinados[0] as any).sid).toBe('string');
      expect((assinados[0] as any).sid.length).toBeGreaterThan(10);
      expect((assinados[0] as any).sid).not.toBe((assinados[1] as any).sid);
    });
  });

  describe('JwtStrategy', () => {
    function build() {
      const sessoes = new SessoesRevogadasService(null);
      // Sem banco: a revogação por sid não depende dele (é a única conferência que ainda vale offline).
      const prisma: any = { isConnected: false };
      return { sessoes, strategy: new JwtStrategy(prisma, sessoes) };
    }

    it('recusa o token cujo sid foi revogado, com "Sessão encerrada."', async () => {
      const { sessoes, strategy } = build();
      await sessoes.revogar('s-1', agoraSeg() + 3600);
      const p = { sub: 3, nome: 'P', id_condominio: 7, tipo_sub: 'funcionario_portaria', sid: 's-1' };
      await expect(validar(strategy, p)).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(validar(strategy, p)).rejects.toThrow('Sessão encerrada.');
    });

    it('aceita outra sessão do mesmo porteiro (outro sid)', async () => {
      const { sessoes, strategy } = build();
      await sessoes.revogar('s-1', agoraSeg() + 3600);
      const p = { sub: 3, nome: 'P', id_condominio: 7, tipo_sub: 'funcionario_portaria', sid: 's-2' };
      await expect(validar(strategy, p)).resolves.toBeTruthy();
    });

    it('aceita token sem sid (emitido antes do deploy) até vencer', async () => {
      const { strategy } = build();
      const p = { sub: 3, nome: 'P', id_condominio: 7, tipo_sub: 'funcionario_portaria' };
      await expect(validar(strategy, p)).resolves.toBeTruthy();
    });
  });

  describe('POST auth/logout-portaria', () => {
    function build() {
      const sessoes = { revogar: jest.fn(async () => undefined) };
      const ctrl = new AuthController({} as any, undefined, sessoes as any);
      return { ctrl, sessoes };
    }

    it('revoga o sid do token atual até o exp dele', async () => {
      const { ctrl, sessoes } = build();
      const exp = agoraSeg() + 7200;
      const res = await ctrl.logoutPortaria({ sub: 3, nome: 'P', id_condominio: 7, sid: 's-9', exp } as any);
      expect(sessoes.revogar).toHaveBeenCalledWith('s-9', exp);
      expect(res).toEqual({ success: true });
    });

    it('token sem sid: responde ok sem revogar nada (não há o que revogar)', async () => {
      const { ctrl, sessoes } = build();
      const res = await ctrl.logoutPortaria({ sub: 3, nome: 'P', id_condominio: 7, exp: agoraSeg() + 60 } as any);
      expect(sessoes.revogar).not.toHaveBeenCalled();
      expect(res).toEqual({ success: true });
    });

    it('a revogação ponta a ponta: depois do logout a JwtStrategy recusa o mesmo token', async () => {
      const sessoes = new SessoesRevogadasService(null);
      const ctrl = new AuthController({} as any, undefined, sessoes);
      const strategy = new JwtStrategy({ isConnected: false } as any, sessoes);
      const token = { sub: 42, nome: 'S', id_condominio: 7, typeAccess: 'Sindico', sid: 's-x', exp: agoraSeg() + 600 };
      await expect(validar(strategy, token)).resolves.toBeTruthy();
      await ctrl.logoutPortaria(token as any);
      await expect(validar(strategy, token)).rejects.toThrow('Sessão encerrada.');
    });
  });
});
