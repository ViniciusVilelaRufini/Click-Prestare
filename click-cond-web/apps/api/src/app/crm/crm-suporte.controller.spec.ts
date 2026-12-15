import { NotFoundException } from '@nestjs/common';
import { CrmSuporteController } from './crm-suporte.controller';
import { CrmAdminGuard } from './crm-admin.guard';

const ADMIN: any = { sub: 7, nome: 'Operador', role: 'crm_admin' };

function montar() {
  const suporte: any = {
    estado: jest.fn(async () => ({ ok: true })),
    pedir: jest.fn(async () => ({ id: 'p1' })),
    obterAtualizado: jest.fn(async () => null),
  };
  const pedidos: any = { listar: jest.fn(async () => []) };
  return { suporte, pedidos, ctl: new CrmSuporteController(suporte, pedidos) };
}

describe('CrmSuporteController', () => {
  it('aplica CrmAdminGuard na classe', () => {
    expect(Reflect.getMetadata('__guards__', CrmSuporteController)).toContain(CrmAdminGuard);
  });

  it('catálogo não expõe o executor', () => {
    const { ctl } = montar();
    const c = ctl.catalogo();
    expect(c.length).toBeGreaterThan(0);
    for (const a of c) expect(a).not.toHaveProperty('executor');
  });

  it('POST repassa operador do token e mapeia id_device', async () => {
    const { ctl, suporte } = montar();
    await ctl.pedir(3, { acao: 'x', id_device: 9, args: { a: 1 }, confirmado: true }, ADMIN);
    expect(suporte.pedir).toHaveBeenCalledWith(
      3,
      { acao: 'x', idDevice: 9, args: { a: 1 }, confirmado: true },
      { id: 7, nome: 'Operador' },
    );
  });

  it('GET pedido inexistente ou de outro condomínio -> 404', async () => {
    const { ctl, suporte } = montar();
    await expect(ctl.pedido(3, 'zz')).rejects.toBeInstanceOf(NotFoundException);
    expect(suporte.obterAtualizado).toHaveBeenCalledWith(3, 'zz');
  });

  it('GET pedido existente devolve o pedido', async () => {
    const { ctl, suporte } = montar();
    suporte.obterAtualizado.mockResolvedValue({ id: 'p1' });
    await expect(ctl.pedido(3, 'p1')).resolves.toEqual({ id: 'p1' });
  });

  it.each([
    [undefined, 50],
    ['999', 200],
    ['10', 10],
    ['abc', 50],
    ['-5', 50],
  ])('limite %s -> %i', async (entrada, esperado) => {
    const { ctl, pedidos } = montar();
    await ctl.listar(3, entrada as any);
    expect(pedidos.listar).toHaveBeenCalledWith(3, esperado);
  });

  it('estado repassa o id do condomínio', async () => {
    const { ctl, suporte } = montar();
    await ctl.estado(4);
    expect(suporte.estado).toHaveBeenCalledWith(4);
  });
});
