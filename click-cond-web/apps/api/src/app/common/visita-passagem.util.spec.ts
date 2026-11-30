import { gerarPinUnicoVisita, visitaParaNovaPassagem } from './visita-passagem.util';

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

/**
 * Onda DADOS item 3: a visita longa (saiu, segue liberada com término no futuro, PIN mantido) é
 * reaproveitada por Liberar/vaga/check-in — nunca vira uma segunda visita liberada da mesma
 * Pessoa na mesma unidade, cada uma com um PIN.
 */
describe('visitaParaNovaPassagem — visita longa', () => {
  const futuro = new Date(Date.now() + 3 * 86400000);
  const longa = {
    id: 10, id_pessoa: 5, id_condominio: 1, id_apartamento: 101, liberado: 1, codigo_acesso: '123456',
    data_entrada: new Date(Date.now() - 7200000), data_saida: new Date(Date.now() - 3600000), data_hora_termino: futuro,
  };
  const prisma = () => ({ visitas: { create: jest.fn(async () => ({ id: 99 })), update: jest.fn() } });

  it('liberada com término futuro: a própria (mesmo PIN), sem criar outra', async () => {
    const p = prisma();
    expect(await visitaParaNovaPassagem(p, longa)).toBe(10);
    expect(p.visitas.create).not.toHaveBeenCalled();
  });

  it('para outra unidade não é reaproveitada (a liberação é da unidade dela)', async () => {
    const p = prisma();
    expect(await visitaParaNovaPassagem(p, longa, { idApartamento: 202 })).toBe(99);
  });

  it('término vencido ou não liberada: passagem nova, como antes', async () => {
    const p = prisma();
    expect(await visitaParaNovaPassagem(p, { ...longa, data_hora_termino: new Date(Date.now() - 1000) })).toBe(99);
    expect(await visitaParaNovaPassagem(p, { ...longa, liberado: 0 })).toBe(99);
  });
});
