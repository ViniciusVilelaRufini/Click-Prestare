import { VisitantesService } from './visitantes.service';
import { PREFIXOS_FOTO_VISITANTE } from '../common/storage/storage.service';

/**
 * Onda DADOS item 7 — expurgo LGPD das fotos de visitante:
 *  - visita liberada com término no futuro (o "Sempre que vier" de 365 dias, que não vem há 90)
 *    preserva as fotos: o rosto ainda abre o portão;
 *  - depois do expurgo o terminal é reavaliado (syncPessoa / syncVisitante) — o rosto ficava lá
 *    sem foto nenhuma no cadastro;
 *  - foto só de registro (visitantes/registro/, o snapshot da chamada) de quem não tem visita há
 *    180 dias sai mesmo com a liberação longa (não é rosto, não serve ao terminal).
 */
describe('Retenção LGPD — onda DADOS', () => {
  function build() {
    const prisma: any = {
      isConnected: true,
      visitantes: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      pessoas: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const storage: any = { deleteUrl: jest.fn().mockResolvedValue(true) };
    const facial: any = { syncPessoa: jest.fn().mockResolvedValue({}), syncVisitante: jest.fn().mockResolvedValue({}) };
    const svc = new VisitantesService(prisma, {} as any, storage, facial, { registrar: jest.fn() } as any, {} as any, {} as any, {} as any);
    return { svc, prisma, storage, facial };
  }

  it('Pessoas: visita liberada com término futuro protege as fotos', async () => {
    const { svc, prisma } = build();
    const antes = Date.now();
    await svc.tickRetencaoDadosVisitantes(90);
    const where = prisma.pessoas.findMany.mock.calls[0][0].where;
    const protecoes = where.NOT.visitas.some.OR;
    const longa = protecoes.find((o: any) => o.liberado === 1);
    expect(longa).toEqual({ liberado: 1, data_hora_termino: { gt: expect.any(Date) } });
    expect(longa.data_hora_termino.gt.getTime()).toBeGreaterThanOrEqual(antes);
  });

  it('Pessoas: depois de expurgar, reavalia o terminal (syncPessoa)', async () => {
    const { svc, prisma, facial } = build();
    prisma.pessoas.findMany.mockResolvedValueOnce([{ id: 77, foto_pessoa: 'https://r2/visitantes/r.jpg', foto_documento: null }]);
    await svc.tickRetencaoDadosVisitantes(90);
    expect(facial.syncPessoa).toHaveBeenCalledWith(77);
  });

  it('legado: liberada com término futuro protege; expurgada reavalia o terminal (syncVisitante)', async () => {
    const { svc, prisma, facial } = build();
    prisma.visitantes.findMany.mockResolvedValueOnce([{ id: 5, foto_pessoa: 'https://r2/visitantes/v.jpg', foto_documento: null }]);
    prisma.visitantes.findMany.mockResolvedValueOnce([]);
    prisma.visitantes.updateMany.mockResolvedValueOnce({ count: 1 });
    await svc.tickRetencaoDadosVisitantes(90);
    const where = prisma.visitantes.findMany.mock.calls[0][0].where;
    expect(where.NOT).toEqual({ liberado: 1, data_hora_termino: { gt: expect.any(Date) } });
    expect(facial.syncVisitante).toHaveBeenCalledWith(5);
  });

  it('foto só de registro sem visita há 180 dias: sai só a foto da pessoa (o documento segue a regra dos 90)', async () => {
    const { svc, prisma, storage } = build();
    prisma.pessoas.findMany
      .mockResolvedValueOnce([]) // lote dos 90 dias
      .mockResolvedValueOnce([{ id: 88, foto_pessoa: 'https://r2/visitantes/registro/88.jpg' }]);
    const total = await svc.tickRetencaoDadosVisitantes(90);
    const where = prisma.pessoas.findMany.mock.calls[1][0].where;
    expect(JSON.stringify(where)).toContain('visitantes/registro/');
    const limite = where.updated_at.lte.getTime();
    expect(Math.round((Date.now() - limite) / 86_400_000)).toBe(180);
    expect(prisma.pessoas.updateMany).toHaveBeenCalledWith({
      where: { id: 88, foto_pessoa: 'https://r2/visitantes/registro/88.jpg' },
      data: { foto_pessoa: null },
    });
    expect(storage.deleteUrl).toHaveBeenCalledWith('https://r2/visitantes/registro/88.jpg', PREFIXOS_FOTO_VISITANTE);
    expect(total).toBe(1);
  });
});
