import * as bcrypt from 'bcrypt';
import { MobileAuthService } from './mobile-auth.service';

/**
 * F17 (11/12) — trocar o e-mail do síndico zera `email_confirmado_em` e dispara o código para o
 * e-mail NOVO (prova de posse). Sem troca, a confirmação fica como está.
 */
describe('F17 — troca de e-mail do síndico exige confirmar o e-mail novo', () => {
  const SENHA = 'senhaAtual123';
  let hash: string;
  beforeAll(async () => {
    hash = await bcrypt.hash(SENHA, 4);
  });

  function build() {
    const tx: any = {
      users: { update: jest.fn(async () => ({})) },
      sindicos: { update: jest.fn(async () => ({})) },
      funcionarios_Portaria: { updateMany: jest.fn(async () => ({ count: 0 })) },
      prestadores_servico: { updateMany: jest.fn(async () => ({ count: 0 })) },
    };
    const prisma: any = {
      isConnected: true,
      users: {
        findUnique: jest.fn(async () => ({
          id: 40, email: 'conta@x.com', login: 'conta@x.com', name: 'Titular', photo: null, password: hash,
          email_confirmado_em: new Date('2026-12-01'),
          sindicos: [{ id: 5, name: 'Titular', email: 'conta@x.com', date_birth: null }],
        })),
        findFirst: jest.fn(async () => null),
      },
      funcionarios_Portaria: { findFirst: jest.fn(async () => null) },
      prestadores_servico: { findFirst: jest.fn(async () => null) },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    };
    const mfa: any = { desafioConfirmacaoEmail: jest.fn(async () => ({ mfa_required: true, challenge_id: 'c1' })) };
    const storage: any = { isDataUrl: jest.fn(() => false) };
    const svc = new MobileAuthService(
      prisma, { sign: jest.fn(() => 'tok') } as any, {} as any, storage, {} as any, {} as any,
      {} as any, {} as any, {} as any, {} as any, mfa,
    );
    return { svc, tx, mfa };
  }

  it('troca: zera email_confirmado_em e manda o código para o e-mail novo', async () => {
    const { svc, tx, mfa } = build();
    const r: any = await svc.updateSindico(40, { email: 'novo@x.com', senha_atual: SENHA });
    expect(tx.users.update.mock.calls[0][0].data).toMatchObject({ email: 'novo@x.com', email_confirmado_em: null });
    expect(mfa.desafioConfirmacaoEmail).toHaveBeenCalledWith(expect.objectContaining({ id: 40, email: 'novo@x.com' }));
    expect(r.email_nao_confirmado).toBe(true);
  });

  it('sem troca: não mexe na confirmação nem manda código', async () => {
    const { svc, tx, mfa } = build();
    await svc.updateSindico(40, { nome: 'Outro Nome' });
    expect(tx.users.update.mock.calls[0][0].data).not.toHaveProperty('email_confirmado_em');
    expect(mfa.desafioConfirmacaoEmail).not.toHaveBeenCalled();
  });
});
