import { gerarPinUnicoVisita } from './visita-passagem.util';

/**
 * Rodada de correções 30/11 (I2): a visita "Esta semana"/"Sempre que vier" mantém o PIN depois da
 * saída (liberada, término futuro). Um PIN novo não pode repetir o dela — o leitor acharia duas
 * visitas com a mesma credencial.
 */
describe('gerarPinUnicoVisita', () => {
  function prismaCom(ocupado: (where: any) => boolean) {
    const visitas = { findFirst: jest.fn(async ({ where }: any) => (ocupado(where) ? { id: 1 } : null)) };
    const visitantes = { findFirst: jest.fn(async () => null) };
    return { visitas, visitantes };
  }

  it('confere as visitas em aberto E as liberadas com término no futuro (já saíram, voltam com o mesmo PIN)', async () => {
    const prisma = prismaCom(() => false);
    const antes = Date.now();
    const pin = await gerarPinUnicoVisita(prisma);
    expect(pin).toMatch(/^\d{6}$/);
    const where = prisma.visitas.findFirst.mock.calls[0][0].where;
    expect(where.codigo_acesso).toBe(pin);
    expect(where.OR).toEqual([{ data_saida: null }, { liberado: 1, data_hora_termino: { gt: expect.any(Date) } }]);
    expect(where.OR[1].data_hora_termino.gt.getTime()).toBeGreaterThanOrEqual(antes);
    expect(prisma.visitantes.findFirst).toHaveBeenCalledWith({ where: { codigo_acesso: pin, data_saida: null } });
  });

  it('PIN ocupado: sorteia outro', async () => {
    let n = 0;
    const prisma = prismaCom(() => n++ < 2);
    await gerarPinUnicoVisita(prisma);
    expect(prisma.visitas.findFirst).toHaveBeenCalledTimes(3);
  });
});
