import { ForbiddenException } from '@nestjs/common';
import { EncomendasController } from './encomendas.controller';

/** Varredura 30/11: excluir encomenda (apaga o rastro de custódia) é do síndico; o porteiro recebe e dá baixa. */
describe('EncomendasController.remove — só síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Admin' } as any;
  const sindico = { sub: 1, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico', turno: 'Síndico' } as any;
  function montar() {
    const service: any = { remove: jest.fn(async () => ({})) };
    return { service, ctrl: new EncomendasController(service) };
  }
  it('porteiro recebe 403 e o service não é chamado', async () => {
    const { ctrl, service } = montar();
    await expect(ctrl.remove(9, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.remove).not.toHaveBeenCalled();
  });
  it('síndico passa', async () => {
    const { ctrl, service } = montar();
    await expect(ctrl.remove(9, sindico)).resolves.toEqual({ ok: true });
    expect(service.remove).toHaveBeenCalled();
  });
});
