import { UnauthorizedException } from '@nestjs/common';
import { AgentController } from './agent.controller';
import { AgentBridgeService } from './agent-bridge.service';
import { AgentVersionService } from './agent-version.service';

/**
 * A4 — condomínio desativado continua recebendo/processando REMOÇÕES pelo agente;
 * só novas inclusões (e o resto) ficam suspensas.
 */
describe('Agente de condomínio desativado: só remoções (A4)', () => {
  const devices = [
    { id: 5, id_condominio: 7, nome: 'T5', tipo: 'facial', fabricante: 'intelbras', ip: '192.168.1.5', porta: 80, api_user: 'admin', api_password: 's', ultima_sincr: new Date() },
  ];
  function montar() {
    const service: any = {
      resolveAgente: jest.fn(async () => {
        throw new UnauthorizedException('Token do agente inválido');
      }),
      resolveAgenteInativo: jest.fn(async (t: string) => {
        if (t === 'tok-inativo') return { idCondominio: 7, condominioInativo: true };
        throw new UnauthorizedException('Token do agente inválido');
      }),
      getActiveDevices: jest.fn(async () => devices.map((d) => ({ ...d }))),
      getDevicesCondominioInativo: jest.fn(async () => devices.map((d) => ({ ...d }))),
      syncAllForCondominio: jest.fn(async () => undefined),
      processAgentEvent: jest.fn(async (t: string) => service.resolveAgente(t)),
    };
    const bridge = new AgentBridgeService();
    const descoberta: any = { consumirPedido: jest.fn(async () => true), receber: jest.fn() };
    const ctrl = new AgentController(service, bridge, {} as AgentVersionService, descoberta);
    return { ctrl, service, bridge, descoberta };
  }

  it('poll entrega remoção e listagem; inclusão e abertura são recusadas na hora', async () => {
    const { ctrl, bridge, descoberta } = montar();
    await bridge.poll(5);
    const remover = bridge.enqueue(5, { type: 'remove_users', ids: ['morador_1'] } as any);
    const incluir = bridge.enqueue(5, { type: 'enroll' } as any);
    const abrir = bridge.enqueue(5, { type: 'open_door' } as any);

    const res: any = await ctrl.condoPoll('tok-inativo');
    const tipos = res.devices[0].commands.map((c: any) => c.type);
    expect(tipos).toEqual(['remove_users']);
    await expect(incluir).resolves.toMatchObject({ ok: false });
    await expect(abrir).resolves.toMatchObject({ ok: false });
    expect(res.descobrir).toBe(false);
    expect(descoberta.consumirPedido).not.toHaveBeenCalled();

    // O resultado da remoção é aceito.
    const [cmd] = res.devices[0].commands;
    await ctrl.condoResult('tok-inativo', { commandId: cmd.id, ok: true, statusCode: 200 } as any);
    await expect(remover).resolves.toEqual({ ok: true, statusCode: 200 });
  });

  it('eventos de acesso do condomínio desativado continuam recusados', async () => {
    const { ctrl } = montar();
    await expect(ctrl.condoEvent('tok-inativo', { deviceId: 5 } as any)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('token desconhecido segue 401 no poll', async () => {
    const { ctrl } = montar();
    await expect(ctrl.condoPoll('tok-x')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('FacialService.resolveAgenteInativo (A4)', () => {
  let FacialService: any;
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => jest.useRealTimers());

  function svcCom(condominios: any[]) {
    const prisma: any = {
      isConnected: true,
      condominios: {
        findFirst: jest.fn(async ({ where }: any) =>
          condominios.find((c) => c.agent_token === where.agent_token && (where.ativo === undefined || c.ativo === where.ativo)) ?? null,
        ),
      },
      facial_Devices: { findFirst: jest.fn(async () => null) },
    };
    return new FacialService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, { isOnline: () => true } as any);
  }

  it('ativo: não é "inativo"', async () => {
    const svc = svcCom([{ id: 3, agent_token: 'a', ativo: 1 }]);
    await expect(svc.resolveAgenteInativo('a')).rejects.toThrow(/inválido/);
  });
  it('desativado: aceito com a marca condominioInativo', async () => {
    const svc = svcCom([{ id: 3, agent_token: 'a', ativo: 0 }]);
    await expect(svc.resolveAgente('a')).rejects.toThrow(/inválido/);
    await expect(svc.resolveAgenteInativo('a')).resolves.toEqual({ idCondominio: 3, condominioInativo: true });
  });
  it('token vazio não casa condomínio sem token', async () => {
    const svc = svcCom([{ id: 3, agent_token: '', ativo: 0 }]);
    await expect(svc.resolveAgenteInativo('')).rejects.toThrow(/inválido/);
  });
});
