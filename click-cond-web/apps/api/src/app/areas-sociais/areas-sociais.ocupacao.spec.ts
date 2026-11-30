import { AreasSociaisService } from './areas-sociais.service';

describe('AreasSociaisService.getOcupacaoPorArea', () => {
  it('ocupação agrupa pela coluna tipada (SQL gerado contém id_pessoa_ref e id_morador no COALESCE)', async () => {
    const queryRaw = jest.fn(async () => [{ area: 3, ocupacao: 2n }]);
    const svc: any = Object.create(AreasSociaisService.prototype);
    svc.prisma = { $queryRaw: queryRaw };
    const mapa: Map<number, number> = await svc.getOcupacaoPorArea(1);
    const sql = (queryRaw.mock.calls[0] as any[])[0].join('?');
    expect(sql).toContain('af.id_pessoa_ref');
    expect(sql).toContain('af.id_morador');
    expect(sql).toMatch(/COALESCE\(\s*CONCAT\('mor#', af\.id_morador\)/);
    expect(sql).toContain("CONCAT(af.tipo_pessoa, '#', af.id_pessoa)");
    expect(mapa.get(3)).toBe(2);
  });
});
