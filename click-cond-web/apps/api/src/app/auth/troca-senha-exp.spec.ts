import * as bcrypt from 'bcrypt';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

/**
 * Revisão final A6: a troca de senha devolve um token novo para o console seguir logado, mas o assinava com
 * as 24 h cheias. Trocar a senha a cada poucas horas mantinha a sessão viva para sempre. O token novo vence
 * junto com o de origem, como na troca de condomínio.
 */
describe('changePassword — o token novo não passa do exp de origem', () => {
  const agora = () => Math.floor(Date.now() / 1000);

  it('porteiro do console', async () => {
    const hash = await bcrypt.hash('senha-antiga', 4);
    const fp: any = { id: 3, nome: 'P', login: 'p@x.com', password: hash, id_condominio: 7, ativo: 1 };
    const prisma: any = {
      isConnected: true,
      funcionarios_Portaria: { findUnique: jest.fn(async () => ({ ...fp })), update: jest.fn(async () => ({})) },
    };
    prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    const jwt = new JwtService({ secret: 'test' });
    const auth = new AuthService(prisma, jwt, {} as any);
    (auth as any).sincronizarContaDoPorteiro = jest.fn(async () => undefined);
    const expOrigem = agora() + 600; // faltam 10 min na sessão
    const sessao: any = { sub: 3, nome: 'P', id_condominio: 7, tipo_sub: 'funcionario_portaria', iat: agora() - 3600, exp: expOrigem };

    const res: any = await auth.changePassword(3, 'senha-antiga', 'Senha-Nova-Forte-9', undefined, sessao);
    const novo: any = jwt.decode(res.access_token);
    expect(novo.exp).toBeLessThanOrEqual(expOrigem);
    expect(novo.exp).toBeGreaterThan(agora());
  });

  it('síndico do console', async () => {
    const hash = await bcrypt.hash('atual', 4);
    const prisma: any = {
      isConnected: true,
      users: { findUnique: jest.fn(async () => ({ id: 42, password: hash, email: 's@x.com' })), update: jest.fn(async () => ({})) },
    };
    const jwt = new JwtService({ secret: 'test' });
    const auth = new AuthService(prisma, jwt, {} as any);
    const expOrigem = agora() + 600;
    const sessao: any = { sub: 42, nome: 'S', id_condominio: 7, typeAccess: 'Sindico', iat: agora() - 3600, exp: expOrigem };

    const res: any = await auth.changePassword(42, 'atual', 'Senha-Nova-Forte-9', 'Sindico', sessao);
    const novo: any = jwt.decode(res.access_token);
    expect(novo.exp).toBeLessThanOrEqual(expOrigem);
  });
});
