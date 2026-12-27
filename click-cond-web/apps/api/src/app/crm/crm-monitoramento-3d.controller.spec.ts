import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtService } from '@nestjs/jwt';
import { LIMITE_PADRAO, LIMITE_UPLOAD, faixaDoCorpo } from '../common/limite-corpo';
import { CrmAdminGuard } from './crm-admin.guard';
import { CrmMonitoramento3dController } from './crm-monitoramento-3d.controller';

describe('CrmMonitoramento3dController', () => {
  it('só administrador do CRM, e a ação leva o autor', async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, CrmMonitoramento3dController)).toEqual([CrmAdminGuard]);
    const moldes = { definirContratado: jest.fn(), salvar: jest.fn() };
    const c = new CrmMonitoramento3dController(moldes as any);
    c.contratado(5, true, { sub: 2, nome: 'Vi', role: 'crm_admin' } as any);
    expect(moldes.definirContratado).toHaveBeenCalledWith(5, true, { nome: 'Vi', autor_id: 2, autor_tipo: 'crm_admin' });
  });

  it('só o envio do molde aceita corpo grande, e com token válido', () => {
    const segredo = 'segredo-de-teste';
    const token = new JwtService({ secret: segredo }).sign({ sub: 1 });
    const faixa = (originalUrl: string, authorization?: string) => faixaDoCorpo({ method: 'PUT', originalUrl, headers: { authorization } }, segredo);
    expect(faixa('/api/crm/monitoramento-3d/clientes/5/molde', `Bearer ${token}`)).toBe(LIMITE_UPLOAD);
    expect(faixa('/api/crm/monitoramento-3d/clientes/5/molde')).toBe(LIMITE_PADRAO);
    expect(faixa('/api/crm/monitoramento-3d/clientes/5/contratado', `Bearer ${token}`)).toBe(LIMITE_PADRAO);
  });
});
