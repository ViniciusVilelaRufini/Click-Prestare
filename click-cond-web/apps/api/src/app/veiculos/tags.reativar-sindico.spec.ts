import { operadorComFake } from '../auth/testing/operador-com.fake';
import { ForbiddenException } from '@nestjs/common';
import { TagsController } from './tags.controller';

/**
 * Varredura 30/11: bloquear tag continua com o porteiro (tag perdida é urgência);
 * reativar uma tag bloqueada é do síndico. O POST de cadastro já recusa código bloqueado
 * (ver tags.spec.ts), então a única porta de reativação é o PATCH.
 */
describe('TagsController.update — reativar só síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Admin' } as any;
  const sindico = { sub: 1, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico', turno: 'Síndico' } as any;
  function montar() {
    const service: any = { definirAtivo: jest.fn(async () => ({ id: 70 })) };
    return { service, ctrl: new TagsController(service, operadorComFake() as any) };
  }
  it.each([true, 1])('porteiro recebe 403 ao reativar (ativo=%s)', async (ativo) => {
    const { ctrl, service } = montar();
    await expect(ctrl.update(1, 70, { ativo }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.definirAtivo).not.toHaveBeenCalled();
  });
  it.each([false, 0])('porteiro ainda bloqueia (ativo=%s)', async (ativo) => {
    const { ctrl, service } = montar();
    await ctrl.update(1, 70, { ativo }, porteiro);
    expect(service.definirAtivo).toHaveBeenCalledWith(1, 70, ativo);
  });
  it('síndico reativa', async () => {
    const { ctrl, service } = montar();
    await ctrl.update(1, 70, { ativo: true }, sindico);
    expect(service.definirAtivo).toHaveBeenCalledWith(1, 70, true);
  });
});
