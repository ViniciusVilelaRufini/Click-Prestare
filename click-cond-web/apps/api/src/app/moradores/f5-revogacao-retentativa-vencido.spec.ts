import { RevogarAcessosDoMoradorService } from './revogar-acessos-do-morador.service';
import { RevogacoesPendentesService, MAX_TENTATIVAS_REVOGACAO } from './revogacoes-pendentes.service';
import { ApartamentosService } from '../apartamentos/apartamentos.service';

/**
 * F5 (11/12) — revogação de acessos do morador que saiu da unidade:
 *  - falha vira pendência (Revogacoes_Pendentes) e o tick refaz;
 *  - vínculo VENCIDO é revogado uma vez por (conta, unidade, vencimento), auditado;
 *  - exclusão de unidade chama a revogação para quem morava nela.
 */
describe('F5 — revogação com retentativa, vínculo vencido e exclusão de unidade', () => {
  function tabelaPendentes() {
    const linhas: any[] = [];
    let seq = 0;
    return {
      linhas,
      delegate: {
        create: jest.fn(async ({ data }: any) => {
          if (linhas.some((l) => l.chave === data.chave)) {
            const e: any = new Error('dup');
            e.code = 'P2002';
            throw e;
          }
          const row = { id: ++seq, status: 'pendente', tentativas: 0, ...data };
          linhas.push(row);
          return row;
        }),
        findMany: jest.fn(async ({ where }: any) => {
          if (where?.chave?.in) return linhas.filter((l) => where.chave.in.includes(l.chave));
          return linhas.filter((l) => l.status === where.status && l.tentativas < where.tentativas.lt);
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const l = linhas.find((x) => x.id === where.id);
          if (data.tentativas?.increment) {
            l.tentativas += data.tentativas.increment;
            l.ultimo_erro = data.ultimo_erro;
          } else Object.assign(l, data);
          return l;
        }),
      },
    };
  }

  it('falha na revogação imediata fica registrada como pendente', async () => {
    const t = tabelaPendentes();
    const prisma: any = {
      apartamentos_Users: { findMany: jest.fn(async () => { throw new Error('banco caiu'); }) },
      revogacoes_Pendentes: t.delegate,
    };
    const svc = new RevogarAcessosDoMoradorService(prisma);
    await expect(svc.revogarUnidadesPerdidas(7, 1, [30], 'teste')).resolves.toBeNull();
    expect(t.linhas).toHaveLength(1);
    expect(t.linhas[0]).toMatchObject({ tipo: 'saida', id_user: 7, id_condominio: 1, aptos: '30', status: 'pendente' });
    expect(t.linhas[0].ultimo_erro).toMatch(/banco caiu/);
  });

  function montarTick(vinculos: any[]) {
    const t = tabelaPendentes();
    const prisma: any = {
      isConnected: true,
      apartamentos_Users: {
        findMany: jest.fn(async ({ where }: any) => {
          if (where?.vencimento) return vinculos.filter((v) => v.vencimento && v.vencimento < where.vencimento.lt);
          return vinculos.filter((v) => v.id_user === where.id_user && where.id_apto.in.includes(v.id_apto));
        }),
      },
      revogacoes_Pendentes: t.delegate,
    };
    const revogador: any = {
      coletar: jest.fn(async (idUser: number, unidades: any[]) => ({ idUser, unidades, visitas: [], visitantes: [], vagas: [], convites: [] })),
      aplicar: jest.fn(async () => undefined),
    };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const svc = new RevogacoesPendentesService(prisma, revogador, auditoria);
    return { svc, t, revogador, auditoria };
  }

  it('vínculo vencido: revoga uma vez, audita, e não repete no tick seguinte', async () => {
    const venc = new Date('2026-11-30T00:00:00Z');
    const { svc, t, revogador, auditoria } = montarTick([
      { id_user: 7, id_apto: 30, vencimento: venc, apartamento: { id_condominio: 1 } },
      { id_user: 8, id_apto: 31, vencimento: null, apartamento: { id_condominio: 1 } },
    ]);
    await svc.rodarTick();
    expect(t.linhas).toHaveLength(1);
    expect(t.linhas[0]).toMatchObject({ chave: 'vencido:7:30:2026-11-30', status: 'feito' });
    expect(revogador.coletar).toHaveBeenCalledWith(7, [{ idApto: 30, idCondominio: 1 }]);
    expect(revogador.aplicar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'VINCULO_VENCIDO_REVOGACAO', id_condominio: 1 }));

    await svc.rodarTick();
    expect(t.linhas).toHaveLength(1);
    expect(revogador.aplicar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('pendência de quem renovou o vínculo é concluída sem revogar', async () => {
    const { svc, t, revogador } = montarTick([{ id_user: 7, id_apto: 30, vencimento: new Date('2099-01-01') }]);
    t.linhas.push({ id: 99, chave: 'x', tipo: 'vencido', id_user: 7, id_condominio: 1, aptos: '30', origem: 'o', status: 'pendente', tentativas: 0 });
    await svc.processarPendentes();
    expect(revogador.aplicar).not.toHaveBeenCalled();
    expect(t.linhas[0].status).toBe('feito');
  });

  it('falha no tick soma tentativa e a pendência segue para a próxima passada', async () => {
    const { svc, t, revogador } = montarTick([]);
    revogador.aplicar.mockRejectedValueOnce(new Error('timeout'));
    t.linhas.push({ id: 5, chave: 'y', tipo: 'saida', id_user: 7, id_condominio: 1, aptos: '30', origem: 'o', status: 'pendente', tentativas: 0 });
    await svc.processarPendentes();
    expect(t.linhas[0]).toMatchObject({ status: 'pendente', tentativas: 1, ultimo_erro: 'timeout' });
    await svc.processarPendentes();
    expect(t.linhas[0].status).toBe('feito');
    expect(MAX_TENTATIVAS_REVOGACAO).toBeGreaterThan(1);
  });

  it('exclusão de unidade revoga o que cada morador dela cadastrou', async () => {
    const prisma: any = {
      isConnected: true,
      apartamentos: {
        findUnique: jest.fn(async () => ({ id_condominio: 1, apto: '101', bloco: 'A' })),
        delete: jest.fn(async () => ({ id: 5 })),
      },
      apartamentos_Users: { count: jest.fn(async () => 2), findMany: jest.fn(async () => [{ id_user: 7 }, { id_user: 8 }]) },
      visitantes: { count: jest.fn(async () => 0) },
      vagas: { count: jest.fn(async () => 0) },
      areas_Sociais_Agendamentos: { count: jest.fn(async () => 0) },
      mudancas: { count: jest.fn(async () => 0) },
      moradores: { updateMany: jest.fn(async () => ({ count: 2 })) },
    };
    const revogador: any = { revogarUnidadesPerdidas: jest.fn(async () => null) };
    const moduleRef: any = { get: jest.fn(() => revogador) };
    const tenant: any = { assertEntidade: jest.fn(async () => undefined), assertPermissaoFuncionario: jest.fn(async () => undefined) };
    const svc = new ApartamentosService(prisma, tenant, { registrar: jest.fn() } as any, undefined, undefined, moduleRef);
    await svc.remove(5, { sub: 1, nome: 'S', typeAccess: 'Sindico', id_condominio: 1 } as any);
    expect(revogador.revogarUnidadesPerdidas).toHaveBeenCalledWith(7, 1, [5], 'unidade excluída');
    expect(revogador.revogarUnidadesPerdidas).toHaveBeenCalledWith(8, 1, [5], 'unidade excluída');
  });
});
