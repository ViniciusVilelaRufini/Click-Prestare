import { ForbiddenException } from '@nestjs/common';
import { PrestadoresController } from './prestadores.controller';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * 12/12 (dono): no console, o porteiro cadastrava, editava e excluía funcionários do condomínio.
 * Cadastro de funcionários é do síndico; o porteiro só consulta. Decide o `typeAccess` carimbado no
 * login (isSindicoEstrito), nunca o `turno`, que é texto livre do porteiro.
 */
describe('PrestadoresController (console) — gravar funcionário é só do síndico', () => {
  function build() {
    const service: any = {
      findAll: jest.fn(async () => []),
      findOne: jest.fn(async () => ({ id: 1 })),
      create: jest.fn(async () => ({ id: 1 })),
      update: jest.fn(async () => ({ id: 1 })),
      clearFoto: jest.fn(async () => ({ id: 1 })),
      revogarAcessoPortaria: jest.fn(async () => ({ success: true })),
      remove: jest.fn(async () => undefined),
    };
    return { ctrl: new PrestadoresController(service), service };
  }

  const porteiro: JwtPayload = { sub: 3, nome: 'João', id_condominio: 1, turno: 'Diurno', tipo_sub: 'funcionario_portaria' } as any;
  const porteiroTurnoSindico: JwtPayload = { sub: 4, nome: 'Zé', id_condominio: 1, turno: 'Síndico' } as any;
  const sindico: JwtPayload = { sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' } as any;

  const gravacoes = (ctrl: PrestadoresController, user: JwtPayload) => [
    () => ctrl.create(1, { nome: 'Jardineiro' } as any, user),
    () => ctrl.update(1, 5, { nome: 'Jardineiro 2' }, user),
    () => ctrl.clearFoto(1, 5, { campo: 'pessoa' }, user),
    () => ctrl.revogarAcesso(1, 5, user),
    () => ctrl.remove(1, 5, user),
  ];

  it.each([
    ['porteiro', porteiro],
    ['porteiro com turno "Síndico"', porteiroTurnoSindico],
  ])('%s não cadastra, edita, tira foto, revoga nem exclui', async (_n, user) => {
    const { ctrl, service } = build();
    for (const g of gravacoes(ctrl, user)) {
      await expect((async () => g())()).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    expect(service.clearFoto).not.toHaveBeenCalled();
    expect(service.revogarAcessoPortaria).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('porteiro continua consultando a lista e o cadastro', async () => {
    const { ctrl, service } = build();
    await ctrl.list(1, undefined, porteiro);
    await ctrl.get(1, 5, porteiro);
    expect(service.findAll).toHaveBeenCalled();
    expect(service.findOne).toHaveBeenCalled();
  });

  it('síndico grava normalmente', async () => {
    const { ctrl, service } = build();
    for (const g of gravacoes(ctrl, sindico)) await g();
    expect(service.create).toHaveBeenCalled();
    expect(service.update).toHaveBeenCalled();
    expect(service.clearFoto).toHaveBeenCalled();
    expect(service.revogarAcessoPortaria).toHaveBeenCalled();
    expect(service.remove).toHaveBeenCalled();
  });
});
