import { VisitantesService } from './visitantes.service';
import { gravacaoCondicional } from './where-falso.testutil';

/**
 * Onda DADOS item 3: a visita longa ("Esta semana"/"Sempre que vier"/vaga) sai e continua liberada
 * com término no futuro e o mesmo PIN. Liberar de novo copiava a visita (PIN novo) e deixava DUAS
 * liberadas da mesma Pessoa na mesma unidade. Agora:
 *  - Liberar reaproveita a própria visita (mesmo PIN, histórico da passagem intacto);
 *  - Solicitar autorização sobre ela é recusado (a liberação ainda vale);
 *  - cadastrar de novo a mesma Pessoa na mesma unidade encerra a antiga.
 */
describe('Visita longa não duplica (Pessoas/Visitas)', () => {
  const original = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (original === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = original;
  });

  const porteiro = { sub: 3, nome: 'Portaria', id_condominio: 1 } as any;

  function montar() {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const agora = Date.now();
    const pessoa = { id: 5, nome: 'Pedreiro', bloqueado: 0 };
    const saida = new Date(agora - 3600_000);
    const visita: any = {
      id: 10, id_pessoa: 5, id_condominio: 1, id_apartamento: 101, user: null, is_visitante: 1, is_prestador: 0,
      data_hora_inicio: new Date(agora - 86400_000), data_hora_termino: new Date(agora + 3 * 86400_000),
      data_entrada: new Date(agora - 7200_000), data_saida: saida, codigo_acesso: '123456', liberado: 1, bloqueado: 0,
      auth_status: null, dias_semana: 'seg,ter,qua,qui,sex,sab,dom',
    };
    const rel = (v: any) => ({ ...v, pessoa, apartamento: { bloco: 'A', apto: '101' } });
    const prisma: any = {
      isConnected: true,
      visitas: {
        create: jest.fn(async ({ data }: any) => ({ id: 99, ...data })),
        update: jest.fn(async ({ data }: any) => rel(Object.assign(visita, data))),
        updateMany: jest.fn(gravacaoCondicional(visita, rel).updateMany),
        findUnique: jest.fn(gravacaoCondicional(visita, rel).findUnique),
        findFirst: jest.fn(async () => null),
      },
      vagas: { findFirst: jest.fn(async () => null) },
    };
    const svc = new VisitantesService(
      prisma, {} as any, {} as any, {} as any, { registrar: jest.fn() } as any, {} as any,
      { emitToCondominio: jest.fn() } as any,
    );
    const s = svc as any;
    jest.spyOn(s, 'assertPodeAcessarVisita').mockImplementation(async () => rel(visita));
    jest.spyOn(s, 'fireFacialSyncPessoa').mockImplementation(() => undefined);
    return { svc, prisma, visita, saida };
  }

  it('Liberar sobre a visita longa: a própria, mesmo PIN, sem cópia e sem apagar a passagem', async () => {
    const { svc, prisma, visita, saida } = montar();
    await svc.liberarAcesso(10, porteiro);
    expect(prisma.visitas.create).not.toHaveBeenCalled();
    expect(visita.liberado).toBe(1);
    expect(visita.codigo_acesso).toBe('123456');
    expect(visita.data_saida).toEqual(saida);
  });

  it('Solicitar autorização sobre a visita longa ainda liberada: recusado (a liberação vale)', async () => {
    const { svc, prisma } = montar();
    await expect(svc.solicitarAutorizacao(10, porteiro)).rejects.toMatchObject({ status: 409 });
    expect(prisma.visitas.create).not.toHaveBeenCalled();
  });

  it('cadastrar de novo na mesma unidade encerra também a visita longa que já saiu (sem vaga vigente)', async () => {
    const { svc, prisma } = montar();
    await (svc as any).desativarOutrosCodigosVisita(1, 5, 77, undefined, 101);
    const where = prisma.visitas.updateMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { data_entrada: null, data_saida: null },
      expect.objectContaining({ liberado: 1, data_saida: { not: null }, data_hora_termino: { gt: expect.any(Date) } }),
    ]);
    expect(where.OR[1].vagas).toEqual({ none: expect.objectContaining({ ativo: 1 }) });
    expect(prisma.visitas.updateMany.mock.calls[0][0].data).toEqual({ liberado: 0, codigo_acesso: null });
  });
});
