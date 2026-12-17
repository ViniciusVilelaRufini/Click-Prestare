import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ConsentimentosController } from './consentimentos.controller';
import { ConsentimentosService, POLITICA_VERSAO, REVOGADO_PELO_OPERADOR } from './consentimentos.service';
import { UsuarioAppGuard } from '../auth/usuario-app.guard';
import { PREFIXOS_FOTO_MORADOR } from '../common/storage/storage.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';

/**
 * Task 9 (Entrega 3, 16/12): o titular autoriza ou revoga a biometria a qualquer momento pela tela
 * "Reconhecimento facial" do app. Antes, a única resposta era a tela de aceite (que regrava a
 * privacidade junto) e ela só aparece quando o app vai perguntar: quem recusou não tinha volta.
 */
describe('POST /consentimentos/biometria — o titular responde só a biometria', () => {
  const MORADOR: JwtPayload = { sub: 7, nome: 'Morador', typeAccess: 'Morador', user: { id: 7 } };
  const FOTO = 'https://pub.example.com/moradores/1-a.jpg';

  function build(moradoresIniciais: any[] = []) {
    const registros: any[] = [];
    const moradores = moradoresIniciais.map((m) => ({ ...m }));
    const prisma: any = {
      isConnected: true,
      consentimentos: {
        findFirst: jest.fn(async ({ where }: any) => {
          const doTipo = registros
            .filter((r) => r.id_user === where.id_user && r.tipo === where.tipo)
            .sort((a, b) => b.registrado_em - a.registrado_em);
          return doTipo[0] ?? null;
        }),
        create: jest.fn(async ({ data }: any) => {
          registros.push(data);
          return data;
        }),
        createMany: jest.fn(async ({ data }: any) => {
          registros.push(...data);
          return { count: data.length };
        }),
      },
      moradores: {
        findMany: jest.fn(async ({ where }: any) => moradores.filter((m) => m.id_user === where.id_user)),
        findUnique: jest.fn(async ({ where }: any) => moradores.find((m) => m.id === where.id) ?? null),
        update: jest.fn(async ({ where, data }: any) => Object.assign(moradores.find((m) => m.id === where.id)!, data)),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const alvo = moradores.filter((m) => m.id_user === where.id_user && m.face_sync_error === where.face_sync_error);
          alvo.forEach((m) => Object.assign(m, data));
          return { count: alvo.length };
        }),
        count: jest.fn(
          async ({ where }: any) =>
            moradores.filter((m) => m.id_user === where.id_user && m.face_sync_error === where.face_sync_error).length,
        ),
      },
      users: { updateMany: jest.fn(async () => ({ count: 0 })) },
    };
    const facial: any = {
      syncMorador: jest.fn(async () => ({})),
      syncDepoisDeFotoNova: jest.fn(async () => ({})),
      unsyncMorador: jest.fn(async () => true),
    };
    const storage: any = { deleteUrl: jest.fn(async () => true) };
    const svc = new ConsentimentosService(prisma, facial, storage);
    return { svc, prisma, facial, storage, registros, moradores };
  }

  const esperar = () => new Promise((ok) => setImmediate(ok));

  it('aceitar grava só biometria e não grava privacidade', async () => {
    const { svc, prisma, registros } = build();
    const r = await svc.responderBiometria(MORADOR, true);
    expect(r).toEqual({ ok: true, aceita: true });
    expect(prisma.consentimentos.createMany).not.toHaveBeenCalled();
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({ id_user: 7, tipo: 'biometria', versao: POLITICA_VERSAO, aceito: 1 });
    expect(registros.some((x) => x.tipo === 'privacidade')).toBe(false);
  });

  it('aceitar limpa REVOGADO_PELO_OPERADOR e chama enviarRostosAposAceite', async () => {
    const { svc, facial, moradores } = build([
      { id: 1, id_user: 7, id_condominio: 1, face_id: null, foto_pessoa: FOTO, face_sync_error: REVOGADO_PELO_OPERADOR },
      { id: 2, id_user: 7, id_condominio: 2, face_id: null, foto_pessoa: null, face_sync_error: null },
    ]);
    await svc.responderBiometria(MORADOR, true);
    expect(moradores[0].face_sync_error).toBeNull();
    await esperar();
    // enviarRostosAposAceite: um envio por cadastro (não `synced` => avalia a foto antes).
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 1);
    expect(facial.syncDepoisDeFotoNova).toHaveBeenCalledWith('morador', 2);
    expect(facial.unsyncMorador).not.toHaveBeenCalled();
  });

  it('aceitar não espera o envio dos rostos nem falha por ele', async () => {
    const { svc, facial } = build([{ id: 1, id_user: 7, id_condominio: 1, face_id: null, foto_pessoa: FOTO }]);
    facial.syncDepoisDeFotoNova.mockRejectedValue(new Error('terminal offline'));
    await expect(svc.responderBiometria(MORADOR, true)).resolves.toEqual({ ok: true, aceita: true });
    await esperar();
  });

  it('revogar chama revogarBiometria do titular (rosto sai via unsyncMorador, foto apagada)', async () => {
    const { svc, facial, storage, registros, moradores } = build([
      { id: 1, id_user: 7, id_condominio: 1, face_id: 'f1', foto_pessoa: FOTO, face_sync_error: null },
    ]);
    const espiao = jest.spyOn(svc, 'revogarBiometria');
    const r = await svc.responderBiometria(MORADOR, false);
    expect(r).toEqual({ ok: true, aceita: false });
    // Mesma revogação do titular de hoje: sem operador e sem condomínio (recusa global).
    expect(espiao).toHaveBeenCalledWith(MORADOR);
    expect(registros).toEqual([expect.objectContaining({ tipo: 'biometria', aceito: 0, id_user: 7 })]);
    expect(facial.unsyncMorador).toHaveBeenCalledWith(1, 'f1', 1);
    expect(moradores[0]).toMatchObject({ face_id: null, face_sync_status: 'revoked', foto_pessoa: null });
    expect(storage.deleteUrl).toHaveBeenCalledWith(FOTO, PREFIXOS_FOTO_MORADOR);
    expect(facial.syncMorador).not.toHaveBeenCalled();
  });

  it('token de portaria recusado pelo UsuarioAppGuard', () => {
    // O guard está na classe, então vale para a rota nova também.
    const guards = Reflect.getMetadata(GUARDS_METADATA, ConsentimentosController) ?? [];
    expect(guards).toContain(UsuarioAppGuard);
    const guard = new UsuarioAppGuard(new Reflector());
    const ctx = (user: any) =>
      ({
        getHandler: () => ConsentimentosController.prototype.responderBiometria,
        getClass: () => ConsentimentosController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;
    const porteiro = { sub: 7, nome: 'Portaria', id_condominio: 1, turno: 'Diurno', tipo_sub: 'funcionario_portaria' };
    const crm = { sub: 7, nome: 'CRM', role: 'crm_admin' };
    expect(() => guard.canActivate(ctx(porteiro))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx(crm))).toThrow(ForbiddenException);
    expect(guard.canActivate(ctx(MORADOR))).toBe(true);
  });

  it('o serviço também recusa token de portaria (sem gravar nada)', async () => {
    const { svc, prisma, facial } = build();
    const porteiro = { sub: 7, nome: 'Portaria', id_condominio: 1 } as any;
    await expect(svc.responderBiometria(porteiro, true)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.responderBiometria(porteiro, false)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.consentimentos.create).not.toHaveBeenCalled();
    expect(facial.unsyncMorador).not.toHaveBeenCalled();
  });

  it('pendentes depois de aceitar → biometria.aceita=true', async () => {
    const { svc, registros } = build();
    // Já tinha aceitado a privacidade e recusado a biometria.
    registros.push(
      { id_user: 7, tipo: 'privacidade', versao: POLITICA_VERSAO, aceito: 1, registrado_em: new Date(Date.now() - 5000) },
      { id_user: 7, tipo: 'biometria', versao: POLITICA_VERSAO, aceito: 0, registrado_em: new Date(Date.now() - 5000) },
    );
    expect((await svc.pendentes(MORADOR)).biometria).toEqual({ respondida: true, aceita: false });
    await svc.responderBiometria(MORADOR, true);
    const p = await svc.pendentes(MORADOR);
    expect(p.biometria).toEqual({ respondida: true, aceita: true });
    expect(p.precisaAceitar).toBe(false);
  });

  describe('controller', () => {
    const service: any = { responderBiometria: jest.fn(async (_u: any, aceito: boolean) => ({ ok: true, aceita: aceito })) };
    const controller = new ConsentimentosController(service);
    beforeEach(() => service.responderBiometria.mockClear());

    it('repassa aceito=true e aceito=false', async () => {
      await expect(controller.responderBiometria({ aceito: true }, MORADOR)).resolves.toEqual({ ok: true, aceita: true });
      await expect(controller.responderBiometria({ aceito: false }, MORADOR)).resolves.toEqual({ ok: true, aceita: false });
      expect(service.responderBiometria).toHaveBeenNthCalledWith(1, MORADOR, true);
      expect(service.responderBiometria).toHaveBeenNthCalledWith(2, MORADOR, false);
    });

    it('corpo sem booleano é recusado: nunca revoga (e apaga a foto) por engano', () => {
      for (const body of [{}, { aceito: 'false' }, { aceito: 0 }, null] as any[]) {
        expect(() => controller.responderBiometria(body, MORADOR)).toThrow(BadRequestException);
      }
      expect(service.responderBiometria).not.toHaveBeenCalled();
    });
  });
});
