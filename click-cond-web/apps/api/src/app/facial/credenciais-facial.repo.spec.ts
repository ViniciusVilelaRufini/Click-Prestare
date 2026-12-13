import { CredenciaisFacialRepo, MARCA_QR_NAO_GRAVADO } from './credenciais-facial.repo';

/**
 * Task 9 (rulings 6/7/8/9): "nosso" para remoção = houve 'gravada' desde a última 'removida';
 * `marcarRemovida` nunca toca a linha de outra pessoa que reusou o PIN; cartões antigos do mesmo
 * PIN no terminal; marca de QR não gravado.
 */
describe('CredenciaisFacialRepo (Task 9)', () => {
  let linhas: any[];
  let seq: number;
  const casa = (l: any, where: any = {}) =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(l[k]);
        if ('not' in v) return (l[k] ?? null) !== v.not;
      }
      return l[k] === v;
    });
  const ordenar = (arr: any[], orderBy?: any) =>
    orderBy?.id === 'desc' ? [...arr].sort((a, b) => b.id - a.id) : [...arr].sort((a, b) => a.id - b.id);
  const prisma: any = {
    facial_Credenciais: {
      findFirst: jest.fn(async ({ where, orderBy }: any) => ordenar(linhas.filter((l) => casa(l, where)), orderBy)[0] ?? null),
      findMany: jest.fn(async ({ where, orderBy }: any) => ordenar(linhas.filter((l) => casa(l, where)), orderBy)),
      create: jest.fn(async ({ data }: any) => {
        const l = { id: ++seq, criado_em: new Date(), removido_em: null, erro: null, gravada_em: null, ...data };
        linhas.push(l);
        return l;
      }),
      update: jest.fn(async ({ where, data }: any) => Object.assign(linhas.find((x) => x.id === where.id), data)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const alvo = linhas.filter((l) => casa(l, where));
        alvo.forEach((l) => Object.assign(l, data));
        return { count: alvo.length };
      }),
    },
  };
  const linha = (extra: any) => {
    const l = { id: ++seq, id_condominio: 1, id_device: 900, id_pessoa: 30, id_visita: 77, id_no_aparelho: '123456', status: 'gravada', erro: null, gravada_em: null, removido_em: null, ...extra };
    linhas.push(l);
    return l;
  };
  let repo: CredenciaisFacialRepo;
  beforeEach(() => {
    linhas = [];
    seq = 0;
    repo = new CredenciaisFacialRepo(prisma);
  });

  it('registrar como gravada marca gravada_em uma vez; erro → gravada também', async () => {
    const base = { idCondominio: 1, idDevice: 900, idPessoa: 30, idVisita: 77, idNoAparelho: '123456' };
    await repo.registrar({ ...base, status: 'erro', erro: 'gravação não confirmada' });
    expect(linhas[0].gravada_em ?? null).toBeNull();
    await repo.registrar({ ...base, status: 'gravada' });
    const primeira = linhas[0].gravada_em;
    expect(primeira).toBeInstanceOf(Date);
    await repo.registrar({ ...base, status: 'gravada' });
    expect(linhas[0].gravada_em).toBe(primeira);
    expect(linhas).toHaveLength(1);
  });

  it('ativasDaPessoa: erro nunca gravada não é nossa; gravada (ou erro depois de gravada) é', async () => {
    linha({ id_no_aparelho: '111111', status: 'erro' });
    linha({ id_no_aparelho: '222222', status: 'gravada' });
    linha({ id_no_aparelho: '333333', status: 'erro', gravada_em: new Date() });
    const r = await repo.ativasDaPessoa(30);
    const por = Object.fromEntries(r.map((c) => [c.idNoAparelho, c.nossa]));
    expect(por).toEqual({ '111111': false, '222222': true, '333333': true });
  });

  it('marcarRemovida filtra por pessoa: a linha de outra pessoa com o mesmo PIN fica', async () => {
    const minha = linha({ id_pessoa: 30 });
    const outra = linha({ id_pessoa: 31, id_visita: 78, status: 'erro' });
    await repo.marcarRemovida(900, '123456', 30);
    expect(minha.status).toBe('removida');
    expect(outra.status).toBe('erro');
  });

  it('idsNoDevice só traz os IDs nossos (erro nunca gravada fica de fora)', async () => {
    linha({ id_no_aparelho: '111111', status: 'erro' });
    linha({ id_no_aparelho: '222222', status: 'gravada' });
    expect(await repo.idsNoDevice(900)).toEqual(['222222']);
  });

  it('estadoPorIdNoDevice: removida nunca gravada não é nossa; a gravada vence a erro do mesmo ID', async () => {
    linha({ id_no_aparelho: '111111', status: 'removida', gravada_em: new Date() });
    linha({ id_no_aparelho: '222222', status: 'removida' });
    linha({ id_no_aparelho: '333333', status: 'gravada', id_pessoa: 30 });
    linha({ id_no_aparelho: '333333', status: 'erro', id_pessoa: 31 });
    const m = await repo.estadoPorIdNoDevice(900);
    expect(m.get('111111')).toMatchObject({ status: 'removida', nossa: true });
    expect(m.get('222222')).toMatchObject({ status: 'removida', nossa: false });
    expect(m.get('333333')).toMatchObject({ status: 'gravada', nossa: true, idPessoa: 30 });
  });

  it('visitasAnterioresDoIdNoDevice: visitas anteriores do PIN no terminal, sem conflito, sem a atual, sem as ainda gravadas', async () => {
    linha({ id_visita: 70, status: 'removida' });
    linha({ id_visita: 71, status: 'erro' });
    linha({ id_visita: 72, status: 'conflito' });
    linha({ id_visita: 73, status: 'gravada' });
    linha({ id_visita: 77, status: 'erro' });
    linha({ id_visita: 74, status: 'removida', id_device: 901 });
    linha({ id_visita: 75, status: 'removida', id_no_aparelho: '654321' });
    expect(await repo.visitasAnterioresDoIdNoDevice(900, '123456', 77)).toEqual([70, 71]);
  });

  it('registrar gravada com a marca de QR não gravado; gravada sem marca limpa', async () => {
    const base = { idCondominio: 1, idDevice: 900, idPessoa: 30, idVisita: 77, idNoAparelho: '123456', status: 'gravada' as const };
    await repo.registrar({ ...base, erro: MARCA_QR_NAO_GRAVADO });
    expect(linhas[0]).toMatchObject({ status: 'gravada', erro: MARCA_QR_NAO_GRAVADO });
    await repo.registrar(base);
    expect(linhas[0].erro).toBeNull();
  });

  it('conflitosDaPessoa', async () => {
    linha({ status: 'conflito' });
    linha({ status: 'conflito', id_pessoa: 31, id_device: 901 });
    expect([...(await repo.conflitosDaPessoa(30))]).toEqual(['900|123456']);
  });

  it('M1: registrar grava criado_em explicitamente com o relógio da API (o mesmo de removido_em/gravada_em)', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-13T10:00:00Z'));
    try {
      await new CredenciaisFacialRepo(prisma).registrar({
        idCondominio: 1, idDevice: 900, idPessoa: 30, idVisita: 77, idNoAparelho: '123456', status: 'erro', erro: 'x',
      });
      const data = prisma.facial_Credenciais.create.mock.calls[prisma.facial_Credenciais.create.mock.calls.length - 1][0].data;
      expect(data.criado_em).toEqual(new Date('2026-12-13T10:00:00Z'));
    } finally {
      jest.useRealTimers();
    }
  });
});
