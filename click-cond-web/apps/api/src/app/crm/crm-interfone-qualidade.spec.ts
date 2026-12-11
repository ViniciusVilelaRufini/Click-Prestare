import { BadRequestException } from '@nestjs/common';
import { CrmInterfoneController } from './crm-interfone.controller';
import { CrmAdminGuard } from './crm-admin.guard';

/* Painel de qualidade da IA no CRM (11/12): rota só para crm_admin, dias de 1 a 90. */

describe('CRM: GET /crm/interfone/qualidade-ia', () => {
  const qualidade = { qualidade: jest.fn(async (a: any) => ({ ok: a })) };
  const c = new CrmInterfoneController({} as any, qualidade as any);

  beforeEach(() => qualidade.qualidade.mockClear());

  it('só crm_admin (CrmAdminGuard no controller)', () => {
    expect(Reflect.getMetadata('__guards__', CrmInterfoneController)).toContain(CrmAdminGuard);
    expect(Reflect.getMetadata('path', CrmInterfoneController.prototype.qualidadeIa)).toBe('qualidade-ia');
  });

  it('padrão 7 dias, todos os condomínios', async () => {
    await c.qualidadeIa(undefined, undefined);
    expect(qualidade.qualidade).toHaveBeenCalledWith({ dias: 7, idCondominio: null });
  });

  it('repassa dias e condomínio', async () => {
    await c.qualidadeIa('30', '12');
    expect(qualidade.qualidade).toHaveBeenCalledWith({ dias: 30, idCondominio: 12 });
  });

  it.each(['0', '91', 'abc', '2.5'])('dias=%s → 400 dias_invalido', async (dias) => {
    await expect(c.qualidadeIa(dias, undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.qualidadeIa(dias, undefined)).rejects.toMatchObject({ response: { motivo: 'dias_invalido' } });
    expect(qualidade.qualidade).not.toHaveBeenCalled();
  });

  it('id_condominio inválido → 400', async () => {
    await expect(c.qualidadeIa('7', 'x')).rejects.toMatchObject({ response: { motivo: 'id_condominio_invalido' } });
  });
});
