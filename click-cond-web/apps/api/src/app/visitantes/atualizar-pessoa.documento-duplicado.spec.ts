import { ConflictException } from '@nestjs/common';
import { VisitantesService } from './visitantes.service';

/**
 * Editar o CPF de um visitante para um já usado por OUTRA pessoa do mesmo
 * condomínio colidia em `uq_pes_cond_doc` (P2002) e a API respondia 500
 * "Erro interno do servidor". Agora vira 409 com mensagem clara, sem o
 * documento na mensagem.
 */
describe('atualizarPessoa (Pessoas/Visitas) — documento já usado por outra pessoa', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const MSG = 'Já existe outra pessoa com este documento neste condomínio.';

  function montar(opts: { outra?: any; updateErro?: any } = {}) {
    const prisma: any = {
      isConnected: true,
      pessoas: {
        findUnique: jest.fn(async () => ({ id: 20, id_condominio: 1, nome: 'Antigo', bloqueado: 0, tipo_pessoa: 'visitante' })),
        findFirst: jest.fn(async () => opts.outra ?? null),
        update: jest.fn(async () => {
          if (opts.updateErro) throw opts.updateErro;
          return {};
        }),
      },
      visitas: { updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const svc = new VisitantesService(
      prisma, {} as any, { isDataUrl: () => false } as any, {} as any, { registrar: jest.fn() } as any, {} as any,
      { emitToCondominio: jest.fn() } as any,
    );
    jest.spyOn(svc as any, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    return { svc, prisma };
  }

  it('confere antes: outra pessoa já tem o documento → 409 sem gravar', async () => {
    const { svc, prisma } = montar({ outra: { id: 99 } });
    const p = svc.atualizarPessoa(1, 20, { doc_identificacao: '529.982.247-25' } as any);
    await expect(p).rejects.toBeInstanceOf(ConflictException);
    await expect(p).rejects.toThrow(MSG);
    await p.catch((e) => expect(JSON.stringify(e.getResponse())).not.toContain('52998224725'));
    const where = prisma.pessoas.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ id_condominio: 1, doc_identificacao: '52998224725', id: { not: 20 } });
    expect(prisma.pessoas.update).not.toHaveBeenCalled();
  });

  it('rede de segurança: P2002 do banco no update também vira 409', async () => {
    const { svc } = montar({ updateErro: Object.assign(new Error('x'), { code: 'P2002', meta: { target: 'uq_pes_cond_doc' } }) });
    await expect(svc.atualizarPessoa(1, 20, { doc_identificacao: '52998224725' } as any)).rejects.toThrow(MSG);
  });

  it('outro erro do banco continua propagando', async () => {
    const boom = new Error('boom');
    const { svc } = montar({ updateErro: boom });
    await expect(svc.atualizarPessoa(1, 20, { nome: 'Novo' } as any)).rejects.toBe(boom);
  });

  it('sem conflito, grava normalmente', async () => {
    const { svc, prisma } = montar();
    await svc.atualizarPessoa(1, 20, { doc_identificacao: '52998224725' } as any);
    expect(prisma.pessoas.update).toHaveBeenCalled();
  });
});
