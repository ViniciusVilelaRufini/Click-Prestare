import { FichaLogin } from './ficha-login';
import { ContextoFicha, QuemAge } from '../diagnostico.tipos';

const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const alvo = { tipo: 'porteiro' as const, id: 7 };

interface Op { func?: any; trava?: boolean | null | Error; falhas?: number | Error; ultimo?: any; destravou?: boolean }

function montar(o: Op = {}) {
  const func = 'func' in o ? o.func : { id: 7, nome: 'Carlos', login: 'carlos', ativo: 1, turno: 'noite' };
  const prisma: any = {
    funcionarios_Portaria: { findFirst: jest.fn(async () => func) },
    auditLog: {
      count: jest.fn(async () => { if (o.falhas instanceof Error) throw o.falhas; return o.falhas ?? 0; }),
      findFirst: jest.fn(async () => o.ultimo ?? null),
    },
  };
  const auth: any = {
    loginTravado: jest.fn(async () => { if (o.trava instanceof Error) throw o.trava; return o.trava === undefined ? false : o.trava; }),
    destravarLogin: jest.fn(async () => o.destravou ?? true),
  };
  return { ficha: new FichaLogin(prisma, auth), prisma, auth };
}

const cod = (r: any, c: string) => r.verificacoes.find((v: any) => v.codigo === c);

describe('FichaLogin', () => {
  it('travado: oferece destravar_login (confirmar, soSindico) e ele chama destravarLogin', async () => {
    const { ficha, auth } = montar({ trava: true, falhas: 8 });
    const r = await ficha.conferir(ctx, alvo);
    expect(cod(r, 'trava').estado).toBe('problema');
    const c = r.correcoes.find((x) => x.codigo === 'destravar_login')!;
    expect(c).toMatchObject({ autonomia: 'confirmar', soSindico: true });
    expect(await c.executar!({ tipo: 'sindico', id: 1, nome: 'S' })).toMatchObject({ ok: true });
    expect(auth.destravarLogin).toHaveBeenCalledWith('carlos');
    expect(r.correcoes.some((x) => x.autonomia === 'escalar')).toBe(true);
  });

  it('desativado: guia de reativar, sem destravar', async () => {
    const { ficha } = montar({ func: { id: 7, nome: 'Carlos', login: 'carlos', ativo: 0, turno: null } });
    const r = await ficha.conferir(ctx, alvo);
    expect(cod(r, 'ativo').estado).toBe('problema');
    expect(r.achados.join(' ')).toContain('desativado pelo síndico');
    expect(r.correcoes.find((x) => x.codigo === 'reativar')).toMatchObject({ autonomia: 'guia', roteiroId: 'ativar-desativar-porteiro', soSindico: true });
    expect(r.correcoes.some((x) => x.codigo === 'destravar_login')).toBe(false);
  });

  it('outro condomínio ou sem id: não achei, filtrando pelo condomínio', async () => {
    const { ficha, prisma } = montar({ func: null });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.achados[0]).toContain('Não achei');
    expect(prisma.funcionarios_Portaria.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 7, id_condominio: 1 } }));
    expect((await ficha.conferir(ctx, { tipo: 'porteiro', id: null })).achados[0]).toContain('Não achei');
  });

  it('esqueceu a senha: só achado, sem correção; falhas e último acesso consultados por condomínio e autor', async () => {
    const { ficha, prisma } = montar({ falhas: 2, ultimo: { created_at: new Date('2026-12-15T15:00:00Z') } });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.achados.join(' ')).toContain("'Esqueci a senha'");
    expect(r.correcoes).toEqual([]);
    expect(cod(r, 'ultimo_acesso').texto).toContain('15/12');
    const q = prisma.auditLog.findFirst.mock.calls.map((c: any) => c[0]).find((a: any) => a.where.acao === 'LOGIN');
    expect(q.where.created_at.gte.getTime()).toBeGreaterThan(Date.now() - 91 * 86400000);
    expect(q.where.created_at.gte.getTime()).toBeLessThan(Date.now() - 89 * 86400000);
    expect(prisma.auditLog.count.mock.calls[0][0].where).toMatchObject({ id_condominio: 1, autor_id: 7, autor_tipo: 'funcionario_portaria', acao: 'LOGIN_FALHA' });
    expect(cod(r, 'turno').texto).toContain('noite');
  });

  it('consulta que falha vira nao_verificado, nunca ok, e nunca lança', async () => {
    const { ficha } = montar({ trava: new Error('x'), falhas: new Error('y') });
    const r = await ficha.conferir(ctx, alvo);
    expect(cod(r, 'trava').estado).toBe('nao_verificado');
    expect(cod(r, 'falhas').estado).toBe('nao_verificado');
    expect(r.correcoes.some((x) => x.autonomia === 'escalar')).toBe(true);
  });

  it('destravar que não encontra trava devolve ok false', async () => {
    const { ficha } = montar({ trava: true, destravou: false });
    const r = await ficha.conferir(ctx, alvo);
    expect(await r.correcoes.find((x) => x.codigo === 'destravar_login')!.executar!(ia)).toMatchObject({ ok: false });
  });

  it('textos das falhas falam de tentativas que falharam, não de senha errada', async () => {
    const { ficha } = montar({ falhas: 4 });
    const r = await ficha.conferir(ctx, alvo);
    const txt = JSON.stringify(r);
    expect(cod(r, 'falhas').texto).toContain('tentativas de entrar que falharam');
    expect(txt).not.toMatch(/senha errada|tentativas erradas|Tentativas erradas/);
  });

  it('destravar com falha de banco vira "Não consegui destravar", não "já não estava travado"', async () => {
    const { ficha, auth } = montar({ trava: true });
    auth.destravarLogin.mockRejectedValueOnce(new Error('db'));
    const r = await ficha.conferir(ctx, alvo);
    const res = await r.correcoes.find((x) => x.codigo === 'destravar_login')!.executar!(ia);
    expect(res).toEqual({ ok: false, texto: 'Não consegui destravar o login agora.' });
  });
});
