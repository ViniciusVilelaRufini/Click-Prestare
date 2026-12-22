import { RevogarAcessosDoMoradorService } from './revogar-acessos-do-morador.service';
import { MoradoresService } from './moradores.service';
import { MobileAuthService } from '../auth/mobile-auth.service';
import { moradorSemUnidade } from '../facial/morador-sem-unidade.util';

/**
 * Seg-pessoas (11/12), achado 1 (CRÍTICO): quem sai da unidade leva junto o que cadastrou nela.
 * Visitas (e o legado Visitantes) com user = ele e id_apartamento = a unidade, vagas cedidas por ele,
 * convites dele: tudo deixa de valer; o rosto sai pelo sync normal; auditoria só com contagens.
 */

function prismaRevogacao(opts: { aptosAgora?: number[]; semVinculoNenhum?: boolean } = {}) {
  const prisma: any = {
    isConnected: true,
    apartamentos_Users: {
      findMany: jest.fn(async () => (opts.aptosAgora ?? []).map((a) => ({ id_apto: a, apartamento: { id_condominio: 1 } }))),
      count: jest.fn(async () => (opts.semVinculoNenhum === false ? 1 : 0)),
    },
    visitas: {
      findMany: jest.fn(async () => [{ id: 501, id_condominio: 1 }, { id: 502, id_condominio: 1 }]),
      updateMany: jest.fn(async () => ({ count: 2 })),
    },
    visitantes: {
      findMany: jest.fn(async () => [{ id: 601, id_condominio: 1, face_id: 'f601' }]),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    moradores: { findMany: jest.fn(async () => [{ id: 43 }]) },
    vagas: { findMany: jest.fn(async () => [{ id: 701, id_condominio: 1 }]), updateMany: jest.fn(async () => ({ count: 1 })) },
    convites_Visita: { findMany: jest.fn(async () => [{ id: 801, id_condominio: 1 }]), updateMany: jest.fn(async () => ({ count: 1 })) },
    sindicos_Condominios: { count: jest.fn(async () => 0) },
    funcionarios: { count: jest.fn(async () => 0) },
    users_Devices: { deleteMany: jest.fn(async () => ({ count: 2 })) },
    $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
  };
  return prisma;
}

function novoRevogador(prisma: any) {
  const facial: any = { syncVisitante: jest.fn(async () => ({})), unsyncVisitante: jest.fn(async () => true) };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  return { svc: new RevogarAcessosDoMoradorService(prisma, facial, auditoria), facial, auditoria };
}

describe('RevogarAcessosDoMoradorService', () => {
  const ORIGINAL = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = ORIGINAL;
  });

  it('revoga visitas, visitantes, vagas e convites dele SÓ na unidade que saiu, sincroniza o rosto e audita contagens', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const prisma = prismaRevogacao({ aptosAgora: [8] });
    const { svc, facial, auditoria } = novoRevogador(prisma);

    const plano = await svc.revogarUnidadesPerdidas(41, 1, [7, 8], 'teste');

    expect(plano?.unidades).toEqual([{ idApto: 7, idCondominio: 1 }]);
    const whereVisitas = prisma.visitas.findMany.mock.calls[0][0].where;
    expect(whereVisitas).toMatchObject({ user: 41, id_apartamento: { in: [7] } });
    expect(whereVisitas.OR).toEqual([{ data_hora_termino: null }, { data_hora_termino: { gt: expect.any(Date) } }]);
    expect(prisma.vagas.findMany.mock.calls[0][0].where).toEqual({ id_morador_titular: { in: [43] }, id_apartamento: { in: [7] }, ativo: 1 });
    expect(prisma.convites_Visita.findMany.mock.calls[0][0].where).toMatchObject({ id_usuario: 41, id_apartamento: { in: [7] } });

    expect(prisma.visitas.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [501, 502] } },
      data: { liberado: 0, codigo_acesso: null, data_hora_termino: expect.any(Date) },
    });
    expect(prisma.visitantes.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [601] } },
      data: { liberado: 0, codigo_acesso: null, data_hora_termino: expect.any(Date) },
    });
    expect(prisma.vagas.updateMany).toHaveBeenCalledWith({ where: { id: { in: [701] } }, data: { ativo: 0, fim: expect.any(Date) } });
    expect(prisma.convites_Visita.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [801] } },
      data: { status: 'recusado', respondido_em: expect.any(Date), expira_em: expect.any(Date) },
    });

    expect(facial.syncVisitante).toHaveBeenCalledWith(501);
    expect(facial.syncVisitante).toHaveBeenCalledWith(502);
    // Legado com a migração ligada: o id não é de Visitas, então remove o rosto direto.
    expect(facial.unsyncVisitante).toHaveBeenCalledWith(601, 'f601', 1);

    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    const reg = auditoria.registrar.mock.calls[0][0];
    expect(reg).toMatchObject({ id_condominio: 1, acao: 'MORADOR_SAIU_ACESSOS_REVOGADOS', entidade_id: 41 });
    expect(reg.detalhes).toMatchObject({ visitas: 2, visitantes: 1, vagas: 1, convites: 1, unidades: [7] });
    expect(JSON.stringify(reg)).not.toMatch(/Ana|Rodrigo/);
  });

  it('sem unidade perdida (continua em todas): não revoga nada', async () => {
    const prisma = prismaRevogacao({ aptosAgora: [7, 8] });
    const { svc, auditoria } = novoRevogador(prisma);
    expect(await svc.revogarUnidadesPerdidas(41, 1, [7, 8], 'teste')).toBeNull();
    expect(prisma.visitas.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('nunca lança: erro do banco vira log', async () => {
    const prisma = prismaRevogacao();
    prisma.visitas.findMany.mockRejectedValue(new Error('banco fora'));
    const { svc } = novoRevogador(prisma);
    (svc as any).logger = { error: jest.fn(), warn: jest.fn() };
    await expect(svc.revogarUnidadesPerdidas(41, 1, [7], 'teste')).resolves.toBeNull();
  });

  it('aparelhos: saem quando a conta ficou sem vínculo nenhum; ficam com vínculo em outro lugar', async () => {
    const semNada = prismaRevogacao({ semVinculoNenhum: true });
    expect(await novoRevogador(semNada).svc.limparAparelhosSemVinculo(41)).toBe(true);
    expect(semNada.users_Devices.deleteMany).toHaveBeenCalledWith({ where: { id_user: 41 } });

    const comOutra = prismaRevogacao({ semVinculoNenhum: false });
    expect(await novoRevogador(comOutra).svc.limparAparelhosSemVinculo(41)).toBe(false);
    expect(comOutra.users_Devices.deleteMany).not.toHaveBeenCalled();

    const sindico = prismaRevogacao({ semVinculoNenhum: true });
    sindico.sindicos_Condominios.count.mockResolvedValue(1);
    expect(await novoRevogador(sindico).svc.limparAparelhosSemVinculo(41)).toBe(false);
  });
});

// ---------------------------------------------------------------- caminhos de saída

function revogadorFalso(aptosAntes: number[] = [7]) {
  return {
    unidadesNoCondominio: jest.fn(async () => aptosAntes),
    todasAsUnidades: jest.fn(async () => [{ idApto: 7, idCondominio: 1 }]),
    revogarUnidadesPerdidas: jest.fn(async () => null),
    limparAparelhosSemVinculo: jest.fn(async () => true),
    coletar: jest.fn(async (idUser: number, unidades: any[]) => ({ idUser, unidades, visitas: [{ id: 1, id_condominio: 1 }], visitantes: [], vagas: [], convites: [] })),
    aplicar: jest.fn(async () => undefined),
  };
}

describe('Caminhos de saída da unidade chamam a revogação', () => {
  function moradoresHarness(revogador: any) {
    const tx: any = {
      apartamentos_Users: {
        findMany: jest.fn().mockResolvedValue([{ id: 70, id_apto: 7, apartamento: { bloco: 'A', apto: '101' } }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      apartamentos: {
        findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, bloco: 'A', apto: '103', id_condominio: 1 })),
        findMany: jest.fn(async () => [{ id: 7 }]),
      },
      moradores: { update: jest.fn().mockResolvedValue({ id: 43, id_user: 41, id_condominio: 1, nome: 'Ana', bloco: null, apartamento: null }), delete: jest.fn().mockResolvedValue({}) },
      users: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = {
      isConnected: true,
      sindicos_Condominios: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      funcionarios: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
      moradores: {
        findUnique: jest.fn().mockResolvedValue({ id: 43, id_user: 41, id_condominio: 1, tipo: 'proprietario', nome: 'Ana', bloco: 'A', apartamento: '101', face_id: 'f43' }),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      apartamentos_Users: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
      apartamentos: { findMany: jest.fn().mockResolvedValue([{ id: 7 }]) },
      credenciais_Acesso: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      users: { update: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue(null) },
    };
    const facial: any = { syncMorador: jest.fn().mockResolvedValue({}), unsyncMoradorExcluido: jest.fn().mockResolvedValue(true) };
    const service = new MoradoresService(
      prisma,
      {} as any,
      { isDataUrl: jest.fn().mockReturnValue(false), uploadDataUrl: jest.fn() } as any,
      facial,
      { registrar: jest.fn().mockResolvedValue({}) } as any,
      { enviarMorador: jest.fn().mockResolvedValue({ enviado: false }) } as any,
      undefined,
      undefined,
      undefined,
      revogador,
    );
    jest.spyOn(service as any, 'assertCredencialDisponivel').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'carregarContextoMorador').mockResolvedValue(null);
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 43 } as any);
    return { service, tx, prisma, facial };
  }

  it('console: unidade tirada ("Sem unidade") revoga o que ele cadastrou, limpa tag/QR e tira o rosto na hora', async () => {
    const rev = revogadorFalso();
    const { service, tx, facial } = moradoresHarness(rev);

    await service.update(43, { id_apartamento: 0 } as any);

    expect(rev.unidadesNoCondominio).toHaveBeenCalledWith(41, 1);
    expect(rev.revogarUnidadesPerdidas).toHaveBeenCalledWith(41, 1, [7], expect.any(String));
    expect(rev.limparAparelhosSemVinculo).toHaveBeenCalledWith(41);
    expect(tx.moradores.update.mock.calls[0][0].data).toMatchObject({ tag_rfid: null, qrcode_acesso: null });
    // Sem esperar foto nova: o sync roda e o facial tira quem ficou sem unidade.
    expect(facial.syncMorador).toHaveBeenCalledWith(43);
  });

  it('console: unidade trocada revoga a unidade antiga (a nova é conferida pelo serviço) e não limpa a tag', async () => {
    const rev = revogadorFalso();
    const { service, tx, facial } = moradoresHarness(rev);

    await service.update(43, { id_apartamento: 3 } as any);

    expect(rev.revogarUnidadesPerdidas).toHaveBeenCalledWith(41, 1, [7], expect.any(String));
    expect(tx.moradores.update.mock.calls[0][0].data.tag_rfid).toBeUndefined();
    expect(facial.syncMorador).toHaveBeenCalledWith(43);
  });

  it('console: editar só o telefone não revoga nada', async () => {
    const rev = revogadorFalso();
    const { service } = moradoresHarness(rev);
    await service.update(43, { telefone: '11988887777' } as any);
    expect(rev.revogarUnidadesPerdidas).not.toHaveBeenCalled();
  });

  it('console: morador removido revoga o que ele cadastrou nas unidades que perdeu', async () => {
    const rev = revogadorFalso();
    const { service } = moradoresHarness(rev);
    await service.remove(43);
    expect(rev.revogarUnidadesPerdidas).toHaveBeenCalledWith(41, 1, [7], expect.any(String));
    expect(rev.limparAparelhosSemVinculo).toHaveBeenCalledWith(41);
  });

  function mobile(prisma: any, revogador: any) {
    const facial: any = { unsyncMoradorExcluido: jest.fn(async () => true) };
    const tenant: any = { assertEntidade: jest.fn(async () => undefined) };
    const svc = new MobileAuthService(
      prisma, {} as any, {} as any, {} as any, facial, tenant, {} as any, {} as any, {} as any, {} as any,
      undefined, undefined, undefined, undefined, undefined, revogador,
    );
    (svc as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    jest.spyOn(svc as any, 'exigirFlagFuncionario').mockResolvedValue(undefined);
    jest.spyOn(svc as any, 'auditarNoApp').mockResolvedValue(undefined);
    return svc;
  }

  it('app: síndico remove o morador → revoga', async () => {
    const rev = revogadorFalso();
    const prisma: any = {
      isConnected: true,
      moradores: {
        findUnique: jest.fn(async () => ({ id: 43, id_user: 41, id_condominio: 1, face_id: null, nome: 'Ana' })),
        delete: jest.fn(async () => ({})),
      },
      apartamentos: { findMany: jest.fn(async () => [{ id: 7 }]) },
      apartamentos_Users: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    };
    prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
    const svc = mobile(prisma, rev);
    await svc.removeMorador(43, { sub: 1, nome: 'Síndico', typeAccess: 'Sindico' } as any);
    expect(rev.revogarUnidadesPerdidas).toHaveBeenCalledWith(41, 1, [7], expect.any(String));
  });

  function prismaConta(deleteFalha = false) {
    const ordem: string[] = [];
    const prisma: any = {
      isConnected: true,
      users: { findUnique: jest.fn(async () => ({ login: 'm@t', email: 'm@t' })) },
      funcionarios_Portaria: { deleteMany: jest.fn(async () => ({ count: 0 })) },
      funcionarios: { findMany: jest.fn(async () => []) },
      sindicos_Condominios: { findMany: jest.fn(async () => []) },
      moradores: { findMany: jest.fn(async () => []) },
      apartamentos_Users: { findMany: jest.fn(async () => []) },
      financeiro: { updateMany: jest.fn(async () => ({ count: 0 })) },
      comunicados_Leituras: { updateMany: jest.fn(async () => ({ count: 0 })) },
      $executeRaw: jest.fn(async () => {
        if (deleteFalha) throw new Error('banco fora');
        ordem.push('delete');
        return 1;
      }),
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };
    return { prisma, ordem };
  }

  it('app: conta excluída → coleta ANTES do DELETE (o autor some na FK) e revoga DEPOIS', async () => {
    const rev = revogadorFalso();
    const { prisma, ordem } = prismaConta();
    rev.coletar.mockImplementation(async (idUser: number, unidades: any[]) => {
      ordem.push('coletar');
      return { idUser, unidades, visitas: [{ id: 1, id_condominio: 1 }], visitantes: [], vagas: [], convites: [] };
    });
    rev.aplicar.mockImplementation(async () => {
      ordem.push('aplicar');
    });
    const svc = mobile(prisma, rev);
    await expect(svc.deleteAccount(41)).resolves.toEqual({ success: true });
    expect(rev.coletar).toHaveBeenCalledWith(41, [{ idApto: 7, idCondominio: 1 }]);
    expect(ordem).toEqual(['coletar', 'delete', 'aplicar']);
  });

  it('app: exclusão da conta que falha não revoga', async () => {
    const rev = revogadorFalso();
    const { prisma } = prismaConta(true);
    const svc = mobile(prisma, rev);
    await expect(svc.deleteAccount(41)).rejects.toThrow('banco fora');
    expect(rev.aplicar).not.toHaveBeenCalled();
  });
});

describe('Achado 2 — morador "Sem unidade" não fica nos terminais', () => {
  const prisma = (vinc: unknown) => ({ apartamentos_Users: { findFirst: jest.fn(async () => vinc) } });

  it('linha sem unidade e conta sem vínculo no condomínio: sem unidade', async () => {
    expect(await moradorSemUnidade(prisma(null), { id_user: 41, id_condominio: 1, apartamento: '' })).toBe(true);
  });
  it('cadastro sem conta e sem unidade: sem unidade', async () => {
    expect(await moradorSemUnidade(prisma(null), { id_user: null, id_condominio: 1, apartamento: null })).toBe(true);
  });
  it('linha com unidade: fica', async () => {
    expect(await moradorSemUnidade(prisma(null), { id_user: 41, id_condominio: 1, apartamento: '101' })).toBe(false);
  });
  it('linha sem texto mas conta com vínculo no condomínio (cadastro antigo): fica', async () => {
    expect(await moradorSemUnidade(prisma({ id_apto: 7 }), { id_user: 41, id_condominio: 1, apartamento: '' })).toBe(false);
  });
});
