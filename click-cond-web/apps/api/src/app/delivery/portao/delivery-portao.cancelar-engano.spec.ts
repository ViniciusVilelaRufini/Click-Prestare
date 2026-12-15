import { FOTO, TOKEN_PORTAO, montarPortao } from './montar-portao.spec';

/** Porteiro cancela por engano uma entrega do autoatendimento já liberada pelo morador. */
const entrada = { id_apartamento: 101, nome: 'Carlos', plataforma: 'iFood', foto: FOTO };
const morador7 = { sub: 7, typeAccess: 'Morador', nome: 'Ana Lima' } as any;
const porteiro = { sub: 20, id_condominio: 1, nome: 'Portaria Dia' } as any;
const MSG = 'A portaria cancelou um registro de delivery feito por engano.';

async function liberadaSemEntrar() {
  const k = montarPortao();
  const r = await k.svc.criarPedido(TOKEN_PORTAO, entrada);
  k.avancar(40_000);
  const id = k.tabela('deliveryAtendimentos')[0].id;
  await k.delivery.atualizarStatus(id, { status: 'AUTORIZADA' } as any, morador7);
  return { ...k, id, tokenPedido: r.pedido };
}

describe('autoatendimento — portaria cancela AUTORIZADA por engano', () => {
  it('pedido liberado e ainda não aberto expira; a página não abre mais o portão', async () => {
    const k = await liberadaSemEntrar();
    expect(k.tabela('deliveryPedidosPortao')[0]).toMatchObject({ status: 'liberado', aberto_em: null });
    await k.delivery.atualizarStatus(k.id, { status: 'CANCELADA', motivo: 'duplicado' } as any, porteiro);
    expect(k.tabela('deliveryAtendimentos')[0]).toMatchObject({ status: 'CANCELADA', motivo: 'duplicado' });
    expect(k.tabela('deliveryPedidosPortao')[0].status).toBe('expirado');
    k.facial.abrirDispositivoInterno.mockClear();
    expect((await k.svc.abrir(TOKEN_PORTAO, k.tokenPedido)).abriu).toBe(false);
    expect(k.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('entrada já confirmada (aberto_em) não é mexida', async () => {
    const k = await liberadaSemEntrar();
    await k.svc.abrir(TOKEN_PORTAO, k.tokenPedido);
    expect(k.tabela('deliveryPedidosPortao')[0].aberto_em).toEqual(expect.any(Date));
    await k.delivery.atualizarStatus(k.id, { status: 'CANCELADA', motivo: 'duplicado' } as any, porteiro);
    expect(k.tabela('deliveryPedidosPortao')[0].status).toBe('liberado');
  });

  it('o morador recebe o texto fixo, sem o motivo do porteiro; o motivo fica no atendimento e no evento', async () => {
    const k = await liberadaSemEntrar();
    k.notifications.sendPushNotification.mockClear();
    await k.delivery.atualizarStatus(k.id, { status: 'CANCELADA', motivo: 'teste do porteiro' } as any, porteiro);
    // card encerrado (atualizarDelivery com CANCELADA) e push com o texto fixo
    expect(k.card.atualizarDelivery).toHaveBeenCalledWith(expect.objectContaining({ id: k.id, status: 'CANCELADA' }), expect.anything(), expect.anything());
    const corpos = k.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[2]);
    expect(corpos).toContain(MSG);
    expect(corpos.join(' ')).not.toContain('teste do porteiro');
    expect(k.tabela('deliveryEventos').at(-1)).toMatchObject({ status_novo: 'CANCELADA', mensagem: 'teste do porteiro' });
  });
});
