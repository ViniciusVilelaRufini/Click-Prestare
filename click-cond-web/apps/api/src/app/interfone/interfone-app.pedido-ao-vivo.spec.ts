// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): rotas da tela ao vivo do pedido.
import { InterfoneAppController } from './interfone-app.controller';

describe('InterfoneAppController — pedido ao vivo', () => {
  const pedidos = {
    observar: jest.fn(async () => ({ ao_vivo: false, pedido: { id: 40 } })),
    assumir: jest.fn(async () => ({ id: 40, estado: 'pendente' })),
  };
  const ctl = new InterfoneAppController({} as any, pedidos as any);
  const morador = { sub: 7, typeAccess: 'morador', user: { id: 7, typeAccess: 'morador' } } as any;

  it('observar e assumir levam o usuário do app do token', async () => {
    await expect(ctl.observarPedido(40, morador)).resolves.toEqual({ ao_vivo: false, pedido: { id: 40 } });
    await expect(ctl.assumirPedido(40, morador)).resolves.toEqual({ id: 40, estado: 'pendente' });
    expect(pedidos.observar).toHaveBeenCalledWith(40, 7);
    expect(pedidos.assumir).toHaveBeenCalledWith(40, 7);
  });

  it('token que não é do app → 403', () => {
    expect(() => ctl.observarPedido(40, { sub: 5, typeAccess: 'portaria' } as any)).toThrow(expect.objectContaining({ status: 403 }));
  });
});
