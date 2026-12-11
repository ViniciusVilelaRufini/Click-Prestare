import { ForbiddenException } from '@nestjs/common';
import { operadorComFake } from '../auth/testing/operador-com.fake';
import { VisitantesGlobalController } from './visitantes.controller';

/**
 * F1-1 (11/12): a flag `cadastrar_visitante` não cobria as ações que abrem acesso. Funcionário do app sem a flag
 * fazia check-in/liberar/solicitar em qualquer visita do condomínio e respondia `autorizar` no lugar do morador.
 */
describe('VisitantesGlobalController — funcionário do app nas ações que abrem acesso', () => {
  const funcApp = { sub: 20, nome: 'Zelador', typeAccess: 'Funcionario' } as any;
  const sindico = { sub: 1, nome: 'Síndico', typeAccess: 'Sindico' } as any;
  const porteiro = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Diurno' } as any;
  const morador = { sub: 9, nome: 'Morador', typeAccess: 'Morador' } as any;

  function montar(flags: Parameters<typeof operadorComFake>[0], vinculo: boolean) {
    const service: any = {
      checkIn: jest.fn(async () => ({ ok: true })),
      liberarAcesso: jest.fn(async () => ({ ok: true })),
      solicitarAutorizacao: jest.fn(async () => ({ ok: true })),
      autorizar: jest.fn(async () => ({ ok: true })),
      negar: jest.fn(async () => ({ ok: true })),
    };
    const prisma: any = {
      visitantes: { findUnique: jest.fn(async () => ({ id_condominio: 1, id_apartamento: 50 })) },
      visitas: { findUnique: jest.fn(async () => ({ id_condominio: 1, id_apartamento: 50 })) },
      apartamentos_Users: {
        findFirst: jest.fn(async () => (vinculo ? { id_apto: 50 } : null)),
        findMany: jest.fn(async () => (vinculo ? [{ vencimento: null }] : [])),
      },
    };
    return { ctrl: new VisitantesGlobalController(service, operadorComFake(flags) as any, prisma), service };
  }

  it('SEM a flag: 403 em check-in, liberar e solicitar', async () => {
    const { ctrl, service } = montar({}, false);
    await expect(ctrl.checkIn(7, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.liberarAcesso(7, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.solicitarAutorizacao(7, undefined, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.checkIn).not.toHaveBeenCalled();
    expect(service.liberarAcesso).not.toHaveBeenCalled();
    expect(service.solicitarAutorizacao).not.toHaveBeenCalled();
  });

  it('COM a flag: check-in, liberar e solicitar passam', async () => {
    const { ctrl, service } = montar({ cadastrar_visitante: true }, false);
    await ctrl.checkIn(7, funcApp);
    await ctrl.liberarAcesso(7, funcApp);
    await ctrl.solicitarAutorizacao(7, undefined, funcApp);
    expect(service.checkIn).toHaveBeenCalled();
    expect(service.liberarAcesso).toHaveBeenCalled();
    expect(service.solicitarAutorizacao).toHaveBeenCalled();
  });

  it('autorizar/negar: funcionário do app sem vínculo com a unidade leva 403, mesmo com a flag', async () => {
    const { ctrl, service } = montar({ cadastrar_visitante: true }, false);
    await expect(ctrl.autorizar(7, true, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.negar(7, funcApp)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.autorizar).not.toHaveBeenCalled();
    expect(service.negar).not.toHaveBeenCalled();
  });

  it('autorizar: funcionário que também mora na unidade passa', async () => {
    const { ctrl, service } = montar({}, true);
    await ctrl.autorizar(7, true, funcApp);
    expect(service.autorizar).toHaveBeenCalled();
  });

  it.each([['síndico', sindico], ['porteiro do console', porteiro], ['morador', morador]])(
    '%s segue direto para o service',
    async (_l, p) => {
      const { ctrl, service } = montar({}, false);
      await ctrl.liberarAcesso(7, p);
      await ctrl.autorizar(7, false, p);
      expect(service.liberarAcesso).toHaveBeenCalled();
      expect(service.autorizar).toHaveBeenCalled();
    },
  );
});
