import { VisitantesService } from './visitantes.service';

/**
 * Depois da máscara (Task 3) o console não acha mais ninguém por dígitos do CPF
 * no filtro local: o termo com 3+ dígitos tem de ser procurado no servidor,
 * normalizado (sem ponto/traço) dos dois lados.
 */
describe.each([
  ['Pessoas/Visitas', 'true', 'pessoas'],
  ['legado (Visitantes)', 'false', 'visitantes'],
])('Busca por documento — %s', (_nome, flag, tabela) => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = flag;
  });
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  function montar() {
    const prisma: any = {
      isConnected: true,
      pessoas: { findMany: jest.fn().mockResolvedValue([]) },
      visitas: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
      visitantes: { findMany: jest.fn().mockResolvedValue([]) },
      vagas: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = new VisitantesService(
      prisma, { emit: jest.fn() } as any, { isDataUrl: () => false } as any, {} as any,
      { registrar: jest.fn() } as any, {} as any, { emitToCondominio: jest.fn(), emit: jest.fn() } as any,
    );
    return { svc, prisma };
  }

  const docsProcurados = (prisma: any) => {
    const where = prisma[tabela].findMany.mock.calls[0][0].where;
    return JSON.stringify(where.OR ?? []);
  };

  it("'453' procura nos dígitos do documento", async () => {
    const { svc, prisma } = montar();
    await svc.listarPessoas(1, '453');
    expect(docsProcurados(prisma)).toContain('"doc_identificacao":{"contains":"453"}');
  });

  it("'453.466' é normalizado para dígitos antes de procurar", async () => {
    const { svc, prisma } = montar();
    await svc.listarPessoas(1, '453.466');
    expect(docsProcurados(prisma)).toContain('"doc_identificacao":{"contains":"453466"}');
  });

  // O legado já procurava o texto cru no documento; o que importa é não ganhar variantes com 2 dígitos.
  it('2 dígitos não procuram no documento (evita varrer tudo)', async () => {
    const { svc, prisma } = montar();
    await svc.listarPessoas(1, '45');
    const n = (docsProcurados(prisma).match(/doc_identificacao/g) ?? []).length;
    expect(n).toBe(tabela === 'pessoas' ? 0 : 1);
  });
});
