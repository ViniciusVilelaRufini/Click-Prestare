import { DiagnosticoService } from './diagnostico.service';

describe('DiagnosticoService.execucaoDaConversa', () => {
  function montar(achou: boolean) {
    const tabela = { findFirst: jest.fn(async () => (achou ? { id: 'abc' } : null)) };
    const servico = new DiagnosticoService({ diagnostico_Execucoes: tabela } as any, {} as any);
    return { servico, tabela };
  }

  it('consulta por execução, condomínio e conversa juntos', async () => {
    const { servico, tabela } = montar(true);
    await expect(servico.execucaoDaConversa('abc', 3, 7)).resolves.toBe(true);
    expect(tabela.findFirst).toHaveBeenCalledWith({ where: { id: 'abc', id_condominio: 3, id_conversa: 7 }, select: { id: true } });
  });

  it('false quando a execução é de outra conversa ou condomínio', async () => {
    const { servico } = montar(false);
    await expect(servico.execucaoDaConversa('abc', 3, 8)).resolves.toBe(false);
  });
});
