import { ForbiddenException } from '@nestjs/common';
import { CaminhosAcessoController } from './caminhos-acesso.controller';

/** Varredura 30/11: criar, editar e remover caminho de leitores é do síndico; o porteiro só consulta. */
describe('CaminhosAcessoController — escrita só do síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Admin' } as any; // turno livre não vale como papel
const sindico = { sub: 1, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico', turno: 'Síndico' } as any;
  function montar() {
    const service: any = {
      create: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
      remove: jest.fn(async () => ({})),
    };
    return { service, ctrl: new CaminhosAcessoController(service) };
  }
  const acoes: Array<[string, (c: CaminhosAcessoController, u: any) => unknown]> = [
    ['create', (c, u) => c.create(1, {} as any, u)],
    ['update', (c, u) => c.update(1, 2, {} as any, u)],
    ['remove', (c, u) => c.remove(1, 2, u)],
  ];
  it.each(acoes)('porteiro recebe 403 em %s', (metodo, chamar) => {
    const { ctrl, service } = montar();
    expect(() => chamar(ctrl, porteiro)).toThrow(ForbiddenException);
    expect(service[metodo]).not.toHaveBeenCalled();
  });
  it.each(acoes)('síndico passa em %s', (metodo, chamar) => {
    const { ctrl, service } = montar();
    chamar(ctrl, sindico);
    expect(service[metodo]).toHaveBeenCalled();
  });
});
