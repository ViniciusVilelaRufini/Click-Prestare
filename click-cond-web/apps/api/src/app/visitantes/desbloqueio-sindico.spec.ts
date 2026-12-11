import { ForbiddenException } from '@nestjs/common';
import { VisitantesController } from './visitantes.controller';

/** F1-3 (11/12): desbloquear pessoa bloqueada é do síndico; a portaria segue bloqueando e editando. */
describe('VisitantesController.atualizarPessoa — desbloqueio só do síndico', () => {
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Síndico' } as any; // turno livre não vale
  const sindico = { sub: 1, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' } as any;
  const flagOriginal = process.env['PESSOAS_MIGRATION_ENABLED'];
  afterEach(() => {
    if (flagOriginal === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = flagOriginal;
  });

  function montar(bloqueadoHoje: number) {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const service: any = { atualizarPessoa: jest.fn(async () => ({ ok: true })) };
    const prisma: any = {
      pessoas: { findUnique: jest.fn(async () => ({ id_condominio: 1, bloqueado: bloqueadoHoje })) },
      visitas: {},
    };
    return { ctrl: new VisitantesController(service, prisma), service };
  }

  it('porteiro NÃO desbloqueia pessoa bloqueada', async () => {
    const { ctrl, service } = montar(1);
    await expect(ctrl.atualizarPessoa(1, 5, { bloqueado: 0, tag_rfid: 'AB12' } as any, porteiro))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(service.atualizarPessoa).not.toHaveBeenCalled();
  });

  it('síndico desbloqueia', async () => {
    const { ctrl, service } = montar(1);
    await ctrl.atualizarPessoa(1, 5, { bloqueado: 0 } as any, sindico);
    expect(service.atualizarPessoa).toHaveBeenCalled();
  });

  it('porteiro bloqueia, e reenviar bloqueado: 0 de quem já está livre segue passando', async () => {
    const livre = montar(0);
    await livre.ctrl.atualizarPessoa(1, 5, { nome: 'X', bloqueado: 0 } as any, porteiro);
    expect(livre.service.atualizarPessoa).toHaveBeenCalled();
    const preso = montar(1);
    await preso.ctrl.atualizarPessoa(1, 5, { bloqueado: 1 } as any, porteiro);
    expect(preso.service.atualizarPessoa).toHaveBeenCalled();
  });
});
