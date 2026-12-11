import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { MSG_CONFIRME_EMAIL } from './mfa/mfa.service';

/**
 * Decisão do dono (11/12, prof-4 A10): conta de síndico sem e-mail confirmado também não entra pelo console
 * — nem em aparelho confiável, nem com o serviço de código desligado. Sempre o desafio do código.
 */
// bcrypt real no login: com a suíte inteira em paralelo, 5 s não bastam.
jest.setTimeout(30_000);

describe('Console — síndico com e-mail não confirmado', () => {
  async function build(conta: Record<string, unknown>, mfa?: any) {
    const hash = await bcrypt.hash('senha-do-sindico', 4);
    const user = {
      id: 42, login: 'sindico@demo.com', email: 'sindico@demo.com', password: hash,
      sindicos: [{ name: 'Sindica', email: 'sindico@demo.com' }],
      sindicosCondominios: [{ id: 1, id_user: 42, id_condominio: 7, condominio: { nome: 'C7' } }],
      ...conta,
    };
    const prisma: any = {
      isConnected: true,
      funcionarios_Portaria: { findFirst: jest.fn(async () => null), update: jest.fn() },
      condominios: { findUnique: jest.fn(async () => ({ nome: 'C7' })) },
      sindicos_Condominios: { findMany: jest.fn(async () => []) },
      users: { findFirst: jest.fn(async () => user), findUnique: jest.fn(async () => user), update: jest.fn() },
    };
    const jwt: any = { sign: jest.fn(() => 'tok') };
    const svc = new AuthService(prisma, jwt, { get: jest.fn(), confirm: jest.fn() } as any, undefined, mfa);
    (svc as any).isLocked = jest.fn(async () => false);
    (svc as any).registrarFalha = jest.fn(async () => undefined);
    (svc as any).limparFalhas = jest.fn(async () => undefined);
    Object.defineProperty(svc, 'estadoMfa', { value: { definir: jest.fn(), obter: jest.fn(), remover: jest.fn() } });
    return { svc, jwt };
  }

  it('aparelho confiável não pula: manda o código e não emite token', async () => {
    const mfa = {
      isDeviceTrusted: jest.fn(async () => true),
      createChallenge: jest.fn(async () => ({ mfa_required: true, mfa_token: 'm', email_masked: 'x', expires_in_seconds: 600 })),
    };
    const { svc, jwt } = await build({ email_confirmado_em: null }, mfa);
    const r: any = await svc.loginPortaria('sindico@demo.com', 'senha-do-sindico', 'device-ok');
    expect(r.mfa_required).toBe(true);
    expect(r.access_token).toBeUndefined();
    expect(mfa.createChallenge).toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('sem serviço de código: recusa com "confirme seu e-mail"', async () => {
    const { svc, jwt } = await build({ email_confirmado_em: null });
    await expect(svc.loginPortaria('sindico@demo.com', 'senha-do-sindico')).rejects.toThrow(MSG_CONFIRME_EMAIL);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('conta confirmada em aparelho confiável entra direto (sem mudança)', async () => {
    const mfa = { isDeviceTrusted: jest.fn(async () => true), createChallenge: jest.fn() };
    const { svc } = await build({ email_confirmado_em: new Date('2026-01-01') }, mfa);
    const r: any = await svc.loginPortaria('sindico@demo.com', 'senha-do-sindico', 'device-ok');
    expect(r.access_token).toBe('tok');
    expect(mfa.createChallenge).not.toHaveBeenCalled();
  });
});
