import axios from 'axios';
import { FacialDeviceClientService, FacialDeviceConfig } from './facial-device-client.service';
import { ERRO_CONDOMINIO_INATIVO } from './agente-condominio-inativo.util';

/**
 * Grave 14/12: "abrir" que falhou só pode cair no DTMF do interfone quando é CERTO que o relé não
 * disparou. O tempo esgotado depois de o comando chegar ao agente (o driver pode ter aberto e a
 * resposta se perdido) é incerto: um segundo pulso para ou inverte motor de portão de botão único.
 * `naoAcionou: true` = certeza de que nada foi enviado ao aparelho.
 */
describe('FacialDeviceClientService.triggerRelay — certeza de que não acionou', () => {
  const dev = (o: Partial<FacialDeviceConfig> = {}): FacialDeviceConfig => ({
    id: 7,
    ip: '192.168.1.50',
    porta: 80,
    api_user: 'admin',
    api_password: 'x',
    fabricante: 'intelbras',
    ...o,
  });
  const agenteOnline = (resultado: any) => ({ isOnline: () => true, enqueue: jest.fn(async () => resultado) });
  const agenteOffline = () => ({ isOnline: () => false, enqueue: jest.fn() });

  beforeEach(() => {
    delete process.env.FACIAL_HTTP_DIRETO_REDE_INTERNA;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.FACIAL_HTTP_DIRETO_REDE_INTERNA;
  });

  describe('pelo agente', () => {
    it.each([
      ['o comando expirou na nuvem sem ser entregue', { ok: false, error: 'Tempo esgotado: o agente local não respondeu.', naoEntregue: true }],
      ['o agente descartou: expirado na fila', { ok: false, error: 'expirado na fila do agente' }],
      [
        'o driver não acionou: prazo acabou antes',
        { ok: false, error: 'prazo do comando acabou antes de acionar a porta (nada foi enviado ao aparelho)' },
      ],
      ['o aparelho saiu da lista do agente', { ok: false, error: 'aparelho não está mais na lista da nuvem' }],
      ['condomínio inativo: a nuvem recusou na entrega', { ok: false, error: ERRO_CONDOMINIO_INATIVO }],
    ])('%s → naoAcionou', async (_n, resultado) => {
      const svc = new FacialDeviceClientService(agenteOnline(resultado) as any);
      const r = await svc.triggerRelay(dev());
      expect(r.ok).toBe(false);
      expect(r.naoAcionou).toBe(true);
    });

    it.each([
      ['tempo esgotado depois da entrega', { ok: false, error: 'Tempo esgotado: o agente local não respondeu.' }],
      ['timeout da LAN no driver', { ok: false, error: 'timeout of 8000ms exceeded' }],
      ['erro HTTP do aparelho', { ok: false, statusCode: 500 }],
      ['erro desconhecido', { ok: false, error: 'socket hang up' }],
    ])('%s → incerto (sem naoAcionou)', async (_n, resultado) => {
      const svc = new FacialDeviceClientService(agenteOnline(resultado) as any);
      const r = await svc.triggerRelay(dev());
      expect(r.ok).toBe(false);
      expect(r.naoAcionou).toBeUndefined();
    });

    it('sucesso não leva naoAcionou', async () => {
      const svc = new FacialDeviceClientService(agenteOnline({ ok: true, statusCode: 200 }) as any);
      expect(await svc.triggerRelay(dev())).toEqual({ ok: true, statusCode: 200 });
    });
  });

  describe('sem agente', () => {
    it('endereço de rede interna (só o agente alcança): nada foi enviado', async () => {
      const req = jest.spyOn(axios, 'request');
      const svc = new FacialDeviceClientService(agenteOffline() as any);
      const r = await svc.triggerRelay(dev());
      expect(r).toEqual(expect.objectContaining({ ok: false, naoAcionou: true }));
      expect(req).not.toHaveBeenCalled();
    });

    it('fabricante sem HTTP: nada foi enviado', async () => {
      const svc = new FacialDeviceClientService(agenteOffline() as any);
      const r = await svc.triggerRelay(dev({ fabricante: 'zkteco' }));
      expect(r).toEqual(expect.objectContaining({ ok: false, naoAcionou: true }));
    });

    it('conexão recusada antes de enviar: nada foi enviado', async () => {
      process.env.FACIAL_HTTP_DIRETO_REDE_INTERNA = 'true';
      jest.spyOn(axios, 'request').mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 192.168.1.50:80'), { code: 'ECONNREFUSED' }));
      const svc = new FacialDeviceClientService(agenteOffline() as any);
      expect(await svc.triggerRelay(dev())).toEqual(expect.objectContaining({ ok: false, naoAcionou: true }));
    });

    it('timeout no meio da requisição: incerto', async () => {
      process.env.FACIAL_HTTP_DIRETO_REDE_INTERNA = 'true';
      jest.spyOn(axios, 'request').mockRejectedValue(Object.assign(new Error('timeout of 8000ms exceeded'), { code: 'ECONNABORTED' }));
      const svc = new FacialDeviceClientService(agenteOffline() as any);
      const r = await svc.triggerRelay(dev());
      expect(r.ok).toBe(false);
      expect(r.naoAcionou).toBeUndefined();
    });
  });
});
