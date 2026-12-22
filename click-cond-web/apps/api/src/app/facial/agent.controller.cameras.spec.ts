import { AgentBridgeService } from './agent-bridge.service';
import { AgentController } from './agent.controller';
import { faixaDoCorpo, LIMITE_HARDWARE, LIMITE_PADRAO } from '../common/limite-corpo';

/** Câmeras IP do Monitoramento: vão no poll só para quem sabe usar, e nunca seguram o portão. */
describe('AgentController: câmeras do Monitoramento', () => {
  const lista = [{ id: 1, nome: 'Piscina', ip: '10.0.0.9' }];
  function montar(agente: any = {}, paraAgente: () => Promise<any> = async () => lista) {
    const service: any = {
      resolveAgente: jest.fn(async () => ({ idCondominio: 7, ...agente })),
      getActiveDevices: jest.fn(async () => []),
      syncAllForCondominio: jest.fn(async () => undefined),
    };
    const cameras: any = { paraAgente: jest.fn(paraAgente) };
    const avisos: any = { leitura: jest.fn(async () => ({ aviso: 1, quer_foto: true })), foto: jest.fn(async () => ({ ok: true })) };
    const ctrl = new AgentController(service, new AgentBridgeService(), {} as any, { consumirPedido: async () => false } as any, {} as any, undefined, cameras, avisos);
    return { ctrl, cameras, avisos };
  }
  const deDispositivo = { viaTokenDispositivo: true, idDispositivo: 3 };

  it('só para o token do condomínio e o agente que declara', async () => {
    expect((await montar().ctrl.condoPoll('t', 'cameras') as any).cameras).toEqual(lista);
    for (const [agente, cap] of [[{}, 'suporte_x'], [deDispositivo, 'cameras']] as const) {
      const { ctrl, cameras } = montar(agente);
      expect('cameras' in ((await ctrl.condoPoll('t', cap)) as any)).toBe(false);
      expect(cameras.paraAgente).not.toHaveBeenCalled();
    }
  });

  it('banco com erro ou lento: o poll sai mesmo assim, sem a chave', async () => {
    expect('cameras' in ((await montar({}, async () => { throw new Error('sem tabela'); }).ctrl.condoPoll('t', 'cameras')) as any)).toBe(false);
    const t0 = Date.now();
    expect('cameras' in ((await montar({}, () => new Promise(() => undefined)).ctrl.condoPoll('t', 'cameras')) as any)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1_500);
  });

  it('leitura e foto: condomínio do token; token de dispositivo não serve', async () => {
    const { ctrl, avisos } = montar();
    await ctrl.condoCameraLeitura('t', 1, { pessoa: true, ha_ms: 5, cruzou: 2, id_condominio: 99 } as any);
    expect(avisos.leitura).toHaveBeenCalledWith(7, 1, { pessoa: true, ha_ms: 5, cruzou: 2, sem_imagem_ms: undefined });
    await expect(ctrl.condoAvisoFoto('t', 1, { foto: 'data:image/png;base64,AAAA' })).rejects.toThrow('Foto inválida');
    await ctrl.condoAvisoFoto('t', 1, { foto: 'data:image/jpeg;base64,/9j/' });
    expect(avisos.foto).toHaveBeenCalledWith(7, 1, expect.any(Buffer));
    await expect(montar(deDispositivo).ctrl.condoCameraLeitura('t', 1, {})).rejects.toThrow('Não encontrado');
  });

  it('a foto da câmera cabe no corpo', () => {
    const faixa = (u: string) => faixaDoCorpo({ method: 'POST', originalUrl: u }, 's');
    expect(faixa('/api/facial/agent/condo/abc/avisos/12/foto')).toBe(LIMITE_HARDWARE);
    expect(faixa('/api/facial/agent/condo/abc/cameras/1/leitura')).toBe(LIMITE_PADRAO);
  });
});
