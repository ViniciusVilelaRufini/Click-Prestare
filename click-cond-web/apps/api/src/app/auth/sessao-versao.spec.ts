import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtStrategy, sessaoVersaoConfere } from './jwt.strategy';
import { AuthService } from './auth.service';
import { carimbarVersaoSessao } from './sessao-versao.util';
import { RevogarAcessosDoMoradorService } from '../moradores/revogar-acessos-do-morador.service';

/** F8 (11/12): versão da sessão do app — "Sair de todos os aparelhos", troca de senha e perda da última unidade. */
describe('F8 — Users.sessao_versao derruba os tokens do app', () => {
  function banco(versao = 0) {
    const user: any = { id: 5, senha_alterada_em: null, sessao_versao: versao };
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn(async () => ({ ...user })),
        update: jest.fn(async ({ data }: any) => {
          if (data?.sessao_versao?.increment) user.sessao_versao += data.sessao_versao.increment;
          return { ...user };
        }),
      },
    };
    return { prisma, user };
  }
  const app = (extra: any = {}) => ({ sub: 5, nome: 'Ana', typeAccess: 'Morador', user: { id: 5, typeAccess: 'Morador' }, ...extra });

  it('regra: sem sv vale só com versão 0; com sv precisa ser igual; banco ilegível não derruba', () => {
    expect(sessaoVersaoConfere(undefined, 0)).toBe(true);
    expect(sessaoVersaoConfere(undefined, 1)).toBe(false);
    expect(sessaoVersaoConfere(2, 2)).toBe(true);
    expect(sessaoVersaoConfere(1, 2)).toBe(false);
    expect(sessaoVersaoConfere(1, null)).toBe(true);
  });

  it('JwtStrategy: token antigo cai depois da subida; o de versão nova passa na MESMA leitura da senha', async () => {
    const { prisma, user } = banco(0);
    const s = new JwtStrategy(prisma);
    await expect(s.validate(app())).resolves.toBeTruthy(); // token emitido antes do deploy
    user.sessao_versao = 1;
    s.esquecerSessao(5);
    await expect(s.validate(app())).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(s.validate(app({ sv: 0 }))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(s.validate(app({ sv: 1 }))).resolves.toBeTruthy();
    expect(prisma.users.findUnique).toHaveBeenCalledWith({
      where: { id: 5 },
      select: { senha_alterada_em: true, sessao_versao: true },
    });
  });

  it('JwtStrategy: token novo com cache velho relê o banco em vez de recusar', async () => {
    const { prisma, user } = banco(0);
    const s = new JwtStrategy(prisma);
    await s.validate(app({ sv: 0 }));
    user.sessao_versao = 1; // subiu em outra instância; o cache local ainda diz 0
    await expect(s.validate(app({ sv: 1 }))).resolves.toBeTruthy();
  });

  it('token de console (com id_condominio) não é afetado pela versão', async () => {
    const { prisma } = banco(3);
    const s = new JwtStrategy(prisma);
    (s as any).vinculoConsoleAtivo = jest.fn(async () => true);
    await expect(s.validate({ sub: 5, nome: 'S', typeAccess: 'Sindico', id_condominio: 1 } as any)).resolves.toBeTruthy();
  });

  it('emissão carimba sv com a versão atual', async () => {
    const { prisma } = banco(4);
    await expect(carimbarVersaoSessao(prisma, app())).resolves.toMatchObject({ sv: 4 });
  });

  it('sair-de-todos-os-aparelhos: sobe a versão e devolve token novo com sv; console e não-app recusados', async () => {
    const { prisma, user } = banco(0);
    const jwt: any = { sign: jest.fn(() => 'novo') };
    const svc = new AuthService(prisma, jwt, {} as any);
    await expect(svc.sairDeTodosOsAparelhos(app({ iat: 1, exp: 2 }) as any)).resolves.toEqual({ success: true, token: 'novo' });
    expect(user.sessao_versao).toBe(1);
    const assinado = jwt.sign.mock.calls[0][0];
    expect(assinado).toMatchObject({ sub: 5, sv: 1 });
    expect(assinado.iat).toBeUndefined();
    await expect(
      svc.sairDeTodosOsAparelhos({ sub: 5, nome: 'S', typeAccess: 'Sindico', id_condominio: 1 } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.sairDeTodosOsAparelhos({ sub: 3, role: 'crm_admin' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('perder a ÚLTIMA unidade do condomínio sobe a versão; ainda ter outra unidade não', async () => {
    const { prisma, user } = banco(0);
    const svc = new RevogarAcessosDoMoradorService(prisma);
    (svc as any).coletar = jest.fn(async () => ({}));
    (svc as any).aplicar = jest.fn(async () => undefined);
    (svc as any).unidadesNoCondominio = jest.fn(async () => [101]);
    await svc.revogarUnidadesPerdidas(5, 1, [100, 101], 'teste');
    expect(user.sessao_versao).toBe(0);
    (svc as any).unidadesNoCondominio = jest.fn(async () => []);
    await svc.revogarUnidadesPerdidas(5, 1, [101], 'teste');
    expect(user.sessao_versao).toBe(1);
  });
});
