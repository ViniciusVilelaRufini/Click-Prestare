import { GUARDS_METADATA } from '@nestjs/common/constants';
import { MfaController } from './mfa.controller';
import { MfaService } from './mfa.service';
import { CrmAdminGuard } from '../../crm/crm-admin.guard';

/** M2 (11/12): `auth/mfa/health` só para o admin do CRM e sem o erro cru do SMTP. */
describe('auth/mfa/health', () => {
  it('a rota exige CrmAdminGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, MfaController.prototype.health) ?? [];
    expect(guards).toContain(CrmAdminGuard);
  });

  it('não devolve a mensagem crua do servidor SMTP', async () => {
    const mail: any = {
      getHealth: jest.fn(async () => ({
        configured: false,
        provider: 'smtp',
        from: 'no-reply@x',
        error: 'Invalid login: 535 5.7.8 user=prestare@smtp.example.com',
      })),
    };
    const svc = Object.create(MfaService.prototype) as any;
    svc.mail = mail;
    svc.logger = { warn: jest.fn() };
    const r = await svc.checkMailHealth();
    expect(r.configured).toBe(false);
    expect(JSON.stringify(r)).not.toContain('535');
    expect(JSON.stringify(r)).not.toContain('smtp.example.com');
    expect(svc.logger.warn).toHaveBeenCalled();
  });
});
