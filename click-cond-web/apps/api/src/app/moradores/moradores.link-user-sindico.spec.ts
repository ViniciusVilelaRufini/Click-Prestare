import { ForbiddenException } from '@nestjs/common';
import { MoradoresController } from './moradores.controller';

/** Varredura 30/11: vincular usuário a apartamento ("Vincular síndico") é do síndico, não do porteiro. */
describe('MoradoresController.linkUser — só síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Admin' } as any; // turno livre não vale como papel
const sindico = { sub: 1, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico', turno: 'Síndico' } as any;
  function montar() {
    const service: any = { linkExistingUser: jest.fn(async () => ({ ok: true })) };
    const tenant: any = { assertEntidade: jest.fn(async () => undefined) };
    return { service, ctrl: new MoradoresController(service, tenant) };
  }
  it('porteiro recebe 403 e o service não é chamado', () => {
    const { ctrl, service } = montar();
    expect(() => ctrl.linkUser(1, { id_user: 10, id_apartamento: 99 }, porteiro)).toThrow(ForbiddenException);
    expect(service.linkExistingUser).not.toHaveBeenCalled();
  });
  it('síndico passa', () => {
    const { ctrl, service } = montar();
    ctrl.linkUser(1, { id_user: 10, id_apartamento: 99 }, sindico);
    expect(service.linkExistingUser).toHaveBeenCalled();
  });
});
