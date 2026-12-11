import { HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { MobileAuthService } from './mobile-auth.service';
import { MfaService, MSG_CONFIRME_EMAIL, emailNaoConfirmado } from './mfa/mfa.service';

/**
 * Decisão do dono (11/12, prof-4 A10): o `POST /sindico/signup` é público e emitia um token de 365 dias
 * sem provar a posse do e-mail. Agora a conta nasce inativa (Users.email_confirmado_em = NULL), o signup
 * devolve o desafio do código (o mesmo do MFA por e-mail) e nenhum token; o login de conta não confirmada
 * só manda um código novo (com teto), e o código certo ativa a conta.
 */
// bcrypt real no login e no MFA: com a suíte inteira em paralelo, 5 s não bastam.
jest.setTimeout(30_000);

const DESAFIO = { mfa_required: true, mfa_token: 'uuid-1', email_masked: 'an****@x.com', expires_in_seconds: 600 };

function montarSignup(opts: { semMfa?: boolean; envioFalha?: boolean } = {}) {
  const prisma: any = {
    isConnected: true,
    users: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async (args: any) => ({ id: 77, photo: null, ...args.data })),
      update: jest.fn(async () => ({})),
    },
    funcionarios_Portaria: { findFirst: jest.fn(async () => null) },
    sindicos: { create: jest.fn(async () => ({ id: 5, name: 'Ana' })) },
  };
  const jwt: any = { sign: jest.fn(() => 'tok') };
  const mfa: any = {
    desafioConfirmacaoEmail: jest.fn(async () => {
      if (opts.envioFalha) throw new ServiceUnavailableException('falhou');
      return { ...DESAFIO, email_nao_confirmado: true, message: MSG_CONFIRME_EMAIL };
    }),
  };
  const storage: any = { isDataUrl: () => false, uploadDataUrl: jest.fn() };
  const svc = new MobileAuthService(
    prisma, jwt, {} as any, storage, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
    opts.semMfa ? undefined : mfa,
  );
  return { svc, prisma, jwt, mfa };
}

const base = { nome: 'Ana', email: ' Ana@X.com ', password: 'Senha@123' };

describe('signupSindico — conta nasce inativa até confirmar o e-mail', () => {
  it('cria a conta com email_confirmado_em NULL, manda o código e NÃO emite token', async () => {
    const { svc, prisma, jwt, mfa } = montarSignup();
    const r: any = await svc.signupSindico(base);
    expect(prisma.users.create.mock.calls[0][0].data.email_confirmado_em).toBeNull();
    expect(mfa.desafioConfirmacaoEmail).toHaveBeenCalledWith({ id: 77, email: 'ana@x.com', name: 'Ana' });
    expect(jwt.sign).not.toHaveBeenCalled();
    expect(r.token).toBeUndefined();
    expect(r).toMatchObject({ mfa_required: true, mfa_token: 'uuid-1', email_nao_confirmado: true });
  });

  it('sem o serviço de código: 503 antes de gravar qualquer coisa', async () => {
    const { svc, prisma } = montarSignup({ semMfa: true });
    await expect(svc.signupSindico(base)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.users.create).not.toHaveBeenCalled();
  });

  it('falha no envio do e-mail: conta fica criada (inativa), sem token, e orienta a entrar para receber outro', async () => {
    const { svc, jwt, prisma } = montarSignup({ envioFalha: true });
    const r: any = await svc.signupSindico(base);
    expect(prisma.users.create).toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
    expect(r.token).toBeUndefined();
    expect(r.email_nao_confirmado).toBe(true);
    expect(r.message).toMatch(/entre com seu e-mail e senha/i);
  });
});

describe('loginSindico — conta não confirmada', () => {
  async function montarLogin(conta: Record<string, unknown>, opts: { semMfa?: boolean } = {}) {
    const password = await bcrypt.hash('Senha@123', 4);
    const prisma: any = {
      isConnected: true,
      users: {
        findFirst: jest.fn(async () => ({
          id: 10, login: 'ana@x.com', email: 'ana@x.com', password,
          sindicos: [{ name: 'Ana', email: 'ana@x.com' }], sindicosCondominios: [], ...conta,
        })),
      },
    };
    const jwt: any = { sign: jest.fn(() => 'tok') };
    const mfa: any = {
      isDeviceTrusted: jest.fn(async () => true),
      createChallenge: jest.fn(async () => DESAFIO),
      desafioConfirmacaoEmail: jest.fn(async () => ({ ...DESAFIO, email_nao_confirmado: true, message: MSG_CONFIRME_EMAIL })),
    };
    const svc = new MobileAuthService(
      prisma, jwt, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      opts.semMfa ? undefined : mfa,
    );
    return { svc, jwt, mfa };
  }

  it('senha certa + aparelho confiável: mesmo assim só código novo e mensagem "confirme seu e-mail"', async () => {
    const { svc, jwt, mfa } = await montarLogin({ email_confirmado_em: null });
    const r: any = await svc.loginSindico('ana@x.com', 'Senha@123', 'device-ok');
    expect(jwt.sign).not.toHaveBeenCalled();
    expect(mfa.isDeviceTrusted).not.toHaveBeenCalled();
    expect(mfa.desafioConfirmacaoEmail).toHaveBeenCalledWith({ id: 10, email: 'ana@x.com', name: 'Ana' });
    expect(r).toMatchObject({ mfa_required: true, email_nao_confirmado: true, message: MSG_CONFIRME_EMAIL });
    expect(r.token).toBeUndefined();
  });

  it('senha errada: não manda código', async () => {
    const { svc, mfa } = await montarLogin({ email_confirmado_em: null });
    await expect(svc.loginSindico('ana@x.com', 'errada')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(mfa.desafioConfirmacaoEmail).not.toHaveBeenCalled();
  });

  it('sem o serviço de código: 401 com "confirme seu e-mail"', async () => {
    const { svc, jwt } = await montarLogin({ email_confirmado_em: null }, { semMfa: true });
    await expect(svc.loginSindico('ana@x.com', 'Senha@123')).rejects.toThrow(MSG_CONFIRME_EMAIL);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('conta confirmada segue o fluxo normal (aparelho confiável entra direto)', async () => {
    const { svc, jwt, mfa } = await montarLogin({ email_confirmado_em: new Date('2026-01-01') });
    const r: any = await svc.loginSindico('ana@x.com', 'Senha@123', 'device-ok');
    expect(mfa.desafioConfirmacaoEmail).not.toHaveBeenCalled();
    expect(jwt.sign).toHaveBeenCalled();
    expect(r.token).toBe('tok');
  });
});

describe('MfaService — confirmação do e-mail', () => {
  function montarMfa(vivos = 0) {
    const prisma: any = {
      isConnected: true,
      mfa_Challenges: {
        count: jest.fn(async () => vivos),
        create: jest.fn(async () => ({ id: 1 })),
        deleteMany: jest.fn(async () => ({ count: 1 })),
        findFirst: jest.fn(),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      users: { updateMany: jest.fn(async () => ({ count: 1 })) },
      user_Trusted_Devices: { create: jest.fn(async () => ({})) },
    };
    const mail: any = { sendMfaCode: jest.fn(async () => undefined) };
    const jwt: any = { sign: jest.fn(() => 'jwt') };
    const svc = new MfaService(prisma, mail, jwt);
    return { svc, prisma, mail };
  }

  it('desafioConfirmacaoEmail: manda o código e marca a resposta como confirmação pendente', async () => {
    const { svc, mail } = montarMfa(0);
    const r = await svc.desafioConfirmacaoEmail({ id: 10, email: 'ana@x.com', name: 'Ana' });
    expect(mail.sendMfaCode).toHaveBeenCalled();
    expect(r).toMatchObject({ mfa_required: true, email_nao_confirmado: true, message: MSG_CONFIRME_EMAIL });
  });

  it('reenvio com limite: 3 códigos ainda válidos → 429 sem mandar outro e-mail', async () => {
    const { svc, mail } = montarMfa(3);
    const p = svc.desafioConfirmacaoEmail({ id: 10, email: 'ana@x.com', name: 'Ana' });
    await expect(p).rejects.toBeInstanceOf(HttpException);
    await expect(p).rejects.toMatchObject({ status: 429 });
    expect(mail.sendMfaCode).not.toHaveBeenCalled();
  });

  it('código certo ativa a conta (só se ainda não estava confirmada)', async () => {
    const { svc, prisma } = montarMfa();
    const code = '123456';
    prisma.mfa_Challenges.findFirst.mockResolvedValue({
      id: 9, id_user: 10, tentativas: 0, code_hash: await bcrypt.hash(code, 4),
      user: { id: 10, photo: null, sindicos: [{ name: 'Ana' }] },
    });
    const r = await svc.verifyChallenge('3f2b8c1e-5a4d-4e7f-9b6a-1c2d3e4f5a6b', code);
    expect(r.token).toBe('jwt');
    expect(prisma.users.updateMany).toHaveBeenCalledWith({
      where: { id: 10, email_confirmado_em: null },
      data: { email_confirmado_em: expect.any(Date) },
    });
  });

  it('código errado não ativa', async () => {
    const { svc, prisma } = montarMfa();
    prisma.mfa_Challenges.findFirst.mockResolvedValue({
      id: 9, id_user: 10, tentativas: 0, code_hash: await bcrypt.hash('123456', 4),
      user: { id: 10, photo: null, sindicos: [{ name: 'Ana' }] },
    });
    await expect(svc.verifyChallenge('3f2b8c1e-5a4d-4e7f-9b6a-1c2d3e4f5a6b', '000000')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.users.updateMany).not.toHaveBeenCalled();
  });

  it('emailNaoConfirmado só considera NULL explícito', () => {
    expect(emailNaoConfirmado({ email_confirmado_em: null })).toBe(true);
    expect(emailNaoConfirmado({ email_confirmado_em: new Date() })).toBe(false);
    expect(emailNaoConfirmado({})).toBe(false);
    expect(emailNaoConfirmado(null)).toBe(false);
  });
});
