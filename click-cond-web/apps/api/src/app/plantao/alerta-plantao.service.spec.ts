import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';
import { AlertaPlantaoService } from './alerta-plantao.service';

const AGORA = new Date('2026-12-09T13:00:00Z');

function montar(opcoes: { sindicos?: boolean; pushFalha?: boolean } = {}) {
  const { prisma } = criarBancoFalso({
    condominios: [{ id: 1, nome: 'Boa Vista' }],
    users: [
      { id: 50, name: 'Ana', email: 'ana@x.test', fcm_token: 'tok-ana' },
      { id: 51, name: 'Beto', email: 'beto@x.test', fcm_token: 'tok-beto' },
      { id: 52, name: 'Caio', email: 'caio@x.test', fcm_token: 'tok-ana' },
    ],
    sindicos_Condominios: opcoes.sindicos === false ? [] : [
      { id: 1, id_user: 50, id_condominio: 1 },
      { id: 2, id_user: 51, id_condominio: 1 },
    ],
  });
  const notifications: any = {
    sendPushNotification: jest.fn(async () => {
      if (opcoes.pushFalha) throw new Error('fcm fora');
      return 'id';
    }),
  };
  const mail: any = { sendAlertaPlantao: jest.fn(async () => undefined) };
  const svc = new AlertaPlantaoService(prisma as any, new ResponsaveisService(prisma as any), notifications, mail);
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  (svc as any).logger = logger;
  return { svc, notifications, mail, logger };
}

const alerta = { idCondominio: 1, chave: 'alarme:panico:device:10', titulo: 'Pânico acionado', corpo: 'Pânico no Guarita' };

describe('AlertaPlantaoService', () => {
  it('avisa os responsáveis de alarmes por push e e-mail', async () => {
    const { svc, notifications, mail } = montar();
    const r = await svc.avisar(alerta, AGORA);
    expect(r).toEqual({ avisados: 2 });
    expect(notifications.sendPushNotification).toHaveBeenCalledWith(
      'tok-ana', 'Pânico acionado — Boa Vista', 'Pânico no Guarita', expect.objectContaining({ type: 'plantao_alerta', id_condominio: '1' }),
    );
    expect(mail.sendAlertaPlantao.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['ana@x.test', 'beto@x.test']);
  });

  it('mesma chave em 5 min é repetida; outra chave avisa', async () => {
    const { svc } = montar();
    await svc.avisar(alerta, AGORA);
    expect(await svc.avisar(alerta, new Date(AGORA.getTime() + 5 * 60_000))).toEqual({ avisados: 0, motivo: 'repetido' });
    expect((await svc.avisar({ ...alerta, chave: 'alarme:porta_aberta:device:10' }, new Date(AGORA.getTime() + 5 * 60_000))).avisados).toBe(2);
  });

  it('janela maior segura o repetido', async () => {
    const { svc } = montar();
    await svc.avisar(alerta, AGORA, 60 * 60_000);
    expect((await svc.avisar(alerta, new Date(AGORA.getTime() + 30 * 60_000), 60 * 60_000)).motivo).toBe('repetido');
  });

  it('sem responsável devolve sem_responsavel e registra no log', async () => {
    const { svc, logger } = montar({ sindicos: false });
    expect(await svc.avisar(alerta, AGORA)).toEqual({ avisados: 0, motivo: 'sem_responsavel' });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('push que lança não derruba nem impede o e-mail', async () => {
    const { svc, mail } = montar({ pushFalha: true });
    await expect(svc.avisar(alerta, AGORA)).resolves.toEqual({ avisados: 2 });
    expect(mail.sendAlertaPlantao).toHaveBeenCalledTimes(2);
  });

  it('não repete o mesmo token', async () => {
    const { svc, notifications } = montar();
    await svc.avisar(alerta, AGORA);
    expect(notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['tok-ana', 'tok-beto']);
  });
});
