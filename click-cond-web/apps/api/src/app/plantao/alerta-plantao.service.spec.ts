import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';
import { AlertaPlantaoService } from './alerta-plantao.service';

const AGORA = new Date('2026-12-09T13:00:00Z');

function montar(opcoes: { sindicos?: boolean; pushFalha?: boolean; pushNulo?: boolean; mailFalha?: boolean; receber?: number } = {}) {
  const { prisma, tabelas } = criarBancoFalso({
    condominios: [{ id: 1, nome: 'Boa Vista' }],
    users: [
      { id: 50, name: 'Ana', email: 'ana@x.test', fcm_token: 'tok-ana', is_sindico: 1, interfone_receber: opcoes.receber ?? 1 },
      { id: 51, name: 'Beto', email: 'beto@x.test', fcm_token: 'tok-beto', is_sindico: 1, interfone_receber: opcoes.receber ?? 1 },
      { id: 52, name: 'Caio', email: 'caio@x.test', fcm_token: 'tok-ana', is_sindico: 1 },
    ],
    sindicos_Condominios: opcoes.sindicos === false ? [] : [
      { id: 1, id_user: 50, id_condominio: 1 },
      { id: 2, id_user: 51, id_condominio: 1 },
    ],
  });
  const notifications: any = {
    sendPushNotification: jest.fn(async () => {
      if (opcoes.pushFalha) throw new Error('fcm fora');
      return opcoes.pushNulo ? null : 'id';
    }),
  };
  const mail: any = {
    sendAlertaPlantao: jest.fn(async () => {
      if (opcoes.mailFalha) throw new Error('smtp fora');
    }),
  };
  const svc = new AlertaPlantaoService(prisma as any, new ResponsaveisService(prisma as any), notifications, mail);
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  (svc as any).logger = logger;
  return { svc, notifications, mail, logger, tabelas };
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

  it('push que volta null (Firebase desligado, token morto) não conta como entregue nem gasta a janela', async () => {
    const { svc } = montar({ pushNulo: true, mailFalha: true });
    expect(await svc.avisar(alerta, AGORA)).toEqual(expect.objectContaining({ avisados: 0 }));
    // Nada saiu: o mesmo alarme 1 min depois tenta de novo (não é "repetido").
    expect((await svc.avisar(alerta, new Date(AGORA.getTime() + 60_000))).motivo).not.toBe('repetido');
  });

  it('não repete o mesmo token', async () => {
    const { svc, notifications } = montar();
    await svc.avisar(alerta, AGORA);
    expect(notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['tok-ana', 'tok-beto']);
  });

  it('alarme ignora "receber interfone" desligado: push e e-mail saem (estar na lista é a adesão)', async () => {
    const { svc, notifications, mail } = montar({ receber: 0 });
    expect(await svc.avisar(alerta, AGORA)).toEqual({ avisados: 2 });
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(mail.sendAlertaPlantao).toHaveBeenCalledTimes(2);
  });

  it('sem responsável não gasta a janela: quem entra no plantão logo depois é avisado', async () => {
    const { svc, tabelas } = montar({ sindicos: false });
    expect(await svc.avisar(alerta, AGORA)).toEqual({ avisados: 0, motivo: 'sem_responsavel' });
    tabelas['sindicos_Condominios'].push({ id: 1, id_user: 50, id_condominio: 1 });
    expect(await svc.avisar(alerta, new Date(AGORA.getTime() + 60_000))).toEqual({ avisados: 1 });
  });

  it('responsável sem app nem e-mail → sem_responsavel com warn', async () => {
    const { svc, tabelas, logger } = montar();
    for (const u of tabelas['users']) Object.assign(u, { fcm_token: null, email: null });
    expect(await svc.avisar(alerta, AGORA)).toEqual({ avisados: 0, motivo: 'sem_responsavel' });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('nenhum envio deu certo: libera a janela (o próximo pânico avisa) e registra erro', async () => {
    const { svc, logger } = montar({ pushFalha: true, mailFalha: true });
    expect((await svc.avisar(alerta, AGORA)).avisados).toBe(0);
    expect(logger.error).toHaveBeenCalled();
    expect(await svc.avisar(alerta, new Date(AGORA.getTime() + 60_000))).not.toMatchObject({ motivo: 'repetido' });
  });

  it('"Quando" do e-mail é a hora do fato, se vier', async () => {
    const { svc, mail } = montar();
    await svc.avisar({ ...alerta, quando: new Date('2026-12-09T12:58:00Z') }, AGORA);
    expect(mail.sendAlertaPlantao.mock.calls[0][5]).toBe('09/12/2026 09:58');
  });
});

describe('AlertaPlantaoService como fachada do alarme que acorda', () => {
  function comAlarme(resposta: string | Error, entregues?: number) {
    const m = montar();
    const alarmes: any = {
      acionarDetalhado: jest.fn(async () => {
        if (resposta instanceof Error) throw resposta;
        return { resultado: resposta, entregues: entregues ?? 1 };
      }),
    };
    alarmes.acionar = alarmes.acionarDetalhado;
    (m.svc as any).alarmes = alarmes;
    return { ...m, alarmes };
  }
  const panico = { ...alerta, alarme: 'alarme' as const, origem: { tipo: 'guarita_alerta' as const, id: 7 }, quando: new Date('2026-12-09T12:58:00Z') };

  it('motivo de alarme vai para a cascata (acionar), sem o aviso comum duplicado', async () => {
    const { svc, alarmes, notifications, mail } = comAlarme('tocando');
    expect(await svc.avisar(panico, AGORA)).toEqual({ avisados: 1 });
    expect(alarmes.acionar).toHaveBeenCalledWith(
      {
        idCondominio: 1,
        motivo: 'alarme',
        chave: 'alarme:panico:device:10',
        titulo: 'Pânico acionado',
        corpo: 'Pânico no Guarita',
        origem: { tipo: 'guarita_alerta', id: 7 },
        quando: new Date('2026-12-09T12:58:00Z'),
      },
      AGORA,
    );
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(mail.sendAlertaPlantao).not.toHaveBeenCalled();
  });

  it('D5: sem `alarme` (porta aberta) continua o aviso comum de hoje', async () => {
    const { svc, alarmes, notifications } = comAlarme('tocando');
    expect(await svc.avisar({ ...alerta, chave: 'alarme:porta_aberta:device:10', titulo: 'Porta aberta' }, AGORA)).toEqual({ avisados: 2 });
    expect(alarmes.acionar).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
  });

  it('acionar com erro ou que lança → cai no aviso comum, nunca lança', async () => {
    for (const r of ['erro', new Error('banco fora')]) {
      const { svc, notifications, mail } = comAlarme(r);
      await expect(svc.avisar(panico, AGORA)).resolves.toEqual({ avisados: 2 });
      expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
      expect(mail.sendAlertaPlantao).toHaveBeenCalledTimes(2);
    }
  });

  it('absorvido → repetido; sem_responsavel → sem_responsavel', async () => {
    expect(await comAlarme('absorvido').svc.avisar(panico, AGORA)).toEqual({ avisados: 0, motivo: 'repetido' });
    expect(await comAlarme('sem_responsavel').svc.avisar(panico, AGORA)).toEqual({ avisados: 0, motivo: 'sem_responsavel' });
  });

  it('R8: voz fora só com app antigo e nada saiu → libera a janela de 1 h (o próximo minuto tenta de novo)', async () => {
    const { svc, alarmes } = comAlarme('legado', 0);
    const voz = { ...alerta, chave: 'voz_fora', alarme: 'voz_fora' as const };
    expect(await svc.avisar(voz, AGORA, 60 * 60_000)).toEqual({ avisados: 1 });
    await svc.avisar(voz, new Date(AGORA.getTime() + 60_000), 60 * 60_000);
    expect(alarmes.acionarDetalhado).toHaveBeenCalledTimes(2);
  });

  it('janela maior (voz fora, 1 por hora) continua como 1ª barreira antes da cascata', async () => {
    const { svc, alarmes } = comAlarme('tocando');
    const voz = { ...alerta, chave: 'voz_fora', alarme: 'voz_fora' as const };
    expect(await svc.avisar(voz, AGORA, 60 * 60_000)).toEqual({ avisados: 1 });
    expect(await svc.avisar(voz, new Date(AGORA.getTime() + 30 * 60_000), 60 * 60_000)).toEqual({ avisados: 0, motivo: 'repetido' });
    expect(alarmes.acionar).toHaveBeenCalledTimes(1);
  });
});
