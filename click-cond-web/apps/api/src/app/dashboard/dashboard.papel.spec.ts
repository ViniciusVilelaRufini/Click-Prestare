import { ForbiddenException } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';

/**
 * GET /condominios/:id/dashboard (portaria-web) devolve visitantes recentes
 * com nome, documento e fotos, ocorrências, acessos do facial e o log de
 * auditoria. O TenantGuard só confere o vínculo com o condomínio — morador
 * tem vínculo —, então qualquer morador lia tudo isso. O app usa
 * /dashboard/summary e /dashboard/meus-eventos, já recortados por usuário.
 */
describe('Dashboard do console — exige operador', () => {
  it('morador é recusado', async () => {
    const service: any = { summary: jest.fn(async () => ({})) };
    const ctrl = new DashboardController(service);
    await expect(ctrl.get(1, { sub: 50, nome: 'QA morador', typeAccess: 'Morador' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.summary).not.toHaveBeenCalled();
  });

  it('porteiro continua vendo o painel', async () => {
    const service: any = { summary: jest.fn(async () => ({})) };
    const ctrl = new DashboardController(service);
    await ctrl.get(1, { sub: 3, nome: 'QA porteiro', id_condominio: 1 } as any);
    expect(service.summary).toHaveBeenCalledWith(1, { incluirFotoDocumento: false });
  });
});

describe('Movimento de hoje (painel expandido) — exige operador', () => {
  it('morador é recusado', async () => {
    const service: any = { movimentoHoje: jest.fn(async () => ({})) };
    const ctrl = new DashboardController(service);
    await expect(ctrl.movimentoHoje(1, { sub: 50, nome: 'QA morador', typeAccess: 'Morador' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.movimentoHoje).not.toHaveBeenCalled();
  });

  it('porteiro vê o movimento do condomínio da rota', async () => {
    const service: any = { movimentoHoje: jest.fn(async () => ({ eventos: [] })) };
    const ctrl = new DashboardController(service);
    await ctrl.movimentoHoje(4, { sub: 3, nome: 'QA porteiro', id_condominio: 4 } as any);
    expect(service.movimentoHoje).toHaveBeenCalledWith(4);
  });
});
