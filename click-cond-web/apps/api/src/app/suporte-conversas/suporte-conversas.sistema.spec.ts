import { SuporteConversasService } from './suporte-conversas.service';

describe('SuporteConversasService.gravarSistema', () => {
  function montar() {
    const mensagens = { create: jest.fn(async ({ data }: any) => ({ id: 10, ...data })) };
    const conversas = { updateMany: jest.fn(async () => ({ count: 1 })) };
    const servico = new SuporteConversasService({ suporte_Conversas: conversas, suporte_Mensagens: mensagens } as any);
    return { servico, mensagens, conversas };
  }

  it('grava mensagem de sistema e atualiza a conversa', async () => {
    const { servico, mensagens, conversas } = montar();
    const m = await servico.gravarSistema(42, '  Pronto, reenviei.  ');
    expect(mensagens.create.mock.calls[0][0].data).toMatchObject({
      id_conversa: 42, autor_tipo: 'sistema', autor_id: null, tipo: 'sistema', texto: 'Pronto, reenviei.',
    });
    expect(conversas.updateMany).toHaveBeenCalledWith({ where: { id: 42 }, data: { atualizada_em: expect.any(Date) } });
    expect(m).toMatchObject({ autor_tipo: 'sistema' });
  });

  it('texto vazio não grava', async () => {
    const { servico, mensagens } = montar();
    await expect(servico.gravarSistema(42, '   ')).resolves.toBeNull();
    expect(mensagens.create).not.toHaveBeenCalled();
  });
});
