import { AuthService } from './auth.service';

function criar() {
  const mapa = new Map<string, number>();
  const svc: any = new AuthService({} as any, {} as any, {} as any);
  svc._estado = {
    obter: jest.fn(async (k: string) => mapa.get(k) ?? null),
    definir: jest.fn(async (k: string, v: number) => { mapa.set(k, v); }),
    remover: jest.fn(async (k: string) => { mapa.delete(k); }),
    removerPorPrefixo: jest.fn(async (p: string) => { for (const k of [...mapa.keys()]) if (k.startsWith(p)) mapa.delete(k); }),
    listarPorPrefixo: jest.fn(async () => []),
  };
  return { svc: svc as AuthService, mapa };
}

describe('AuthService.destravarLogin', () => {
  it('apaga a trava e as falhas (mesma chave, sem diferenciar caixa) e devolve true', async () => {
    const { svc, mapa } = criar();
    const chave = (svc as any).chaveLockout('Joao');
    mapa.set(`login-trava:${chave}`, 1);
    mapa.set(`login-falha:${chave}:a`, 1);
    mapa.set(`login-falha:${chave}:b`, 1);
    mapa.set('login-trava:outro', 1);
    expect(await svc.loginTravado('joao ')).toBe(true);
    expect(await svc.destravarLogin('JOAO')).toBe(true);
    expect([...mapa.keys()]).toEqual(['login-trava:outro']);
    expect(await svc.loginTravado('joao')).toBe(false);
  });

  it('sem trava devolve false; banco falhando relança no destravar e loginTravado devolve null', async () => {
    const { svc } = criar();
    expect(await svc.destravarLogin('ninguem')).toBe(false);
    (svc as any)._estado.obter = jest.fn(async () => { throw new Error('db'); });
    await expect(svc.destravarLogin('x')).rejects.toThrow('db');
    expect(await svc.loginTravado('x')).toBeNull();
  });
});
