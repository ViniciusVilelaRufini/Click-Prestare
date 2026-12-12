import { ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { TenantAccessService } from './tenant-access.service';
import { FacialController } from '../facial/facial.controller';
import { limparCacheLoginPortariaDesativado } from './login-portaria-desativado.util';

/**
 * F7/I1 (11/12): o QR do console e o relé só valem para síndico ou funcionário com a flag de portaria
 * (`cadastrar_visitante`). Jardineiro cadastrado como funcionário, sem a flag, não abre o console nem aciona o relé.
 */
describe('F7 — console por QR e relé exigem a flag de portaria do funcionário', () => {
  function prismaCom(flag: number) {
    const func = { id: 70, id_user: 5, id_condominio: 1, cadastrar_visitante: flag };
    return {
      isConnected: true,
      funcionarios: {
        findFirst: jest.fn(async ({ where }: any) => (where.id_user === 5 && where.id_condominio === 1 ? { ...func } : null)),
      },
      funcionarios_Portaria: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) },
      sindicos_Condominios: { findFirst: jest.fn(async () => ({ id: 1 })), findMany: jest.fn(async () => []) },
      users: { findUnique: jest.fn(async () => ({ id: 5, login: 'j@x.com', email: 'j@x.com' })), findFirst: jest.fn(async () => ({ id: 5, login: 'j@x.com', email: 'j@x.com' })) },
      condominios: { findUnique: jest.fn(async () => ({ nome: 'Um', ativo: 1 })), findFirst: jest.fn(async () => ({ nome: 'Um', ativo: 1 })) },
    } as any;
  }
  const qrStore = () => ({ get: jest.fn(async () => ({ status: 'pending' })), confirm: jest.fn(async () => true) }) as any;
  const func = { sub: 5, nome: 'J', typeAccess: 'Funcionario', id_condominio: 1 } as any;

  beforeEach(() => limparCacheLoginPortariaDesativado());

  it('QR: funcionário sem a flag é recusado e não recebe token', async () => {
    const jwt: any = { sign: jest.fn(() => 't') };
    const svc = new AuthService(prismaCom(0), jwt, qrStore());
    await expect(svc.authorizeQrSession(func, 'qr', 1)).rejects.toBeInstanceOf(ForbiddenException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it('QR: funcionário com a flag e síndico entram', async () => {
    const svc = new AuthService(prismaCom(1), { sign: jest.fn(() => 't') } as any, qrStore());
    await expect(svc.authorizeQrSession(func, 'qr', 1)).resolves.toEqual({ success: true });
    const svc2 = new AuthService(prismaCom(0), { sign: jest.fn(() => 't') } as any, qrStore());
    await expect(svc2.authorizeQrSession({ sub: 9, nome: 'S', typeAccess: 'Sindico' } as any, 'qr', 1)).resolves.toEqual({
      success: true,
    });
  });

  function controller(flag: number) {
    const service: any = { getDevice: jest.fn(async () => ({ id: 3, id_condominio: 1 })), triggerDevice: jest.fn(async () => ({ ok: true })) };
    const tenant = new TenantAccessService(prismaCom(flag));
    return { ctrl: new FacialController(service, {} as any, {} as any, {} as any, tenant), service };
  }

  it('relé: funcionário do app sem a flag toma 403; com a flag aciona', async () => {
    const sem = controller(0);
    await expect(sem.ctrl.trigger(3, func)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sem.service.triggerDevice).not.toHaveBeenCalled();
    const com = controller(1);
    await expect(com.ctrl.trigger(3, func)).resolves.toEqual({ ok: true });
  });

  it('relé: porteiro do console (login de portaria) e síndico passam sem consultar flag', async () => {
    const { ctrl, service } = controller(0);
    await expect(ctrl.trigger(3, { sub: 12, id_condominio: 1, turno: 'Diurno' } as any)).resolves.toEqual({ ok: true });
    await expect(ctrl.trigger(3, { sub: 9, id_condominio: 1, typeAccess: 'Sindico' } as any)).resolves.toEqual({ ok: true });
    expect(service.triggerDevice).toHaveBeenCalledTimes(2);
  });
});
