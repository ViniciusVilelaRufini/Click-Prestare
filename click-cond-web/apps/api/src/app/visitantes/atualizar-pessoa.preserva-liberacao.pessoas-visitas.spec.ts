import { VisitantesService } from './visitantes.service';

/**
 * A tela de edição reenvia `bloqueado` (0) mesmo quando o operador só trocou o
 * nome. A API tratava qualquer `bloqueado: 0` como DESBLOQUEIO e reescrevia
 * `liberado` em todas as visitas da pessoa (visitante → 0, prestador → 1):
 * editar o nome de um visitante liberado revogava a liberação dele.
 */
describe('atualizarPessoa (Pessoas/Visitas) — editar não revoga liberação', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  function montar(pessoaBloqueada: 0 | 1, tipo: 'visitante' | 'prestador' = 'visitante') {
    const prisma: any = {
      isConnected: true,
      pessoas: {
        findUnique: jest.fn(async () => ({ id: 20, id_condominio: 1, nome: 'Antigo', bloqueado: pessoaBloqueada, tipo_pessoa: tipo })),
        update: jest.fn(async () => ({})),
      },
      visitas: { updateMany: jest.fn(async () => ({ count: 1 })) },
    };
    const svc = new VisitantesService(
      prisma, {} as any, { isDataUrl: () => false } as any, {} as any, { registrar: jest.fn() } as any, {} as any,
      { emitToCondominio: jest.fn() } as any,
    );
    const sync = jest.spyOn(svc as any, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    return { svc, prisma, sync };
  }

  it('bloqueado igual ao atual (0 → 0): não mexe em liberado', async () => {
    const { svc, prisma } = montar(0);
    await svc.atualizarPessoa(1, 20, { nome: 'Novo', bloqueado: 0 } as any);
    for (const [arg] of prisma.visitas.updateMany.mock.calls) {
      expect(arg.data).not.toHaveProperty('liberado');
    }
  });

  // Segurança 11/12 (E4): desbloquear só tira o bloqueio — não religa nada.
  it('desbloqueio de verdade (1 → 0) não mexe em liberado nem no PIN', async () => {
    const { svc, prisma } = montar(1);
    await svc.atualizarPessoa(1, 20, { bloqueado: 0 } as any);
    for (const [arg] of prisma.visitas.updateMany.mock.calls) {
      expect(arg.data).not.toHaveProperty('liberado');
      expect(arg.data).not.toHaveProperty('codigo_acesso');
      expect(arg.data.bloqueado).toBe(0);
    }
  });

  // Prestador tem acesso contínuo; visitante não. Rebaixar o tipo corta o
  // acesso (era o que acontecia antes, por tabela, via `bloqueado: 0`).
  it('prestador → visitante corta a liberação e sincroniza o facial', async () => {
    const { svc, prisma, sync } = montar(0, 'prestador');
    await svc.atualizarPessoa(1, 20, { is_prestador: 0, is_visitante: 1 } as any);
    const data = prisma.visitas.updateMany.mock.calls[0][0].data;
    expect(data.is_prestador).toBe(0);
    expect(data.liberado).toBe(0);
    expect(sync).toHaveBeenCalledWith(20, false);
  });

  it('visitante → prestador não mexe em liberado', async () => {
    const { svc, prisma } = montar(0, 'visitante');
    await svc.atualizarPessoa(1, 20, { is_prestador: 1, is_visitante: 0 } as any);
    expect(prisma.visitas.updateMany.mock.calls[0][0].data).not.toHaveProperty('liberado');
  });

  // Segurança 11/12 (E4): bloquear só marca `bloqueado`; o portão barra por ele (A3).
  it('bloquear só marca bloqueado (liberado e PIN intactos)', async () => {
    const { svc, prisma } = montar(0);
    await svc.atualizarPessoa(1, 20, { bloqueado: 1 } as any);
    const data = prisma.visitas.updateMany.mock.calls[0][0].data;
    expect(data.bloqueado).toBe(1);
    expect(data).not.toHaveProperty('liberado');
    expect(data).not.toHaveProperty('codigo_acesso');
  });
});
