import { mensagemDoAlarme, CargaAlarme, CargaFimAlarme } from './alarme-cargas';

const AGORA = Date.parse('2026-12-11T06:02:11Z');
const alarme: CargaAlarme = {
  tipo: 'alarme',
  id: 123,
  titulo: 'Pânico acionado — Res. Boa Vista',
  corpo: 'Pânico no Portão 1',
  motivo: 'alarme',
  criadoEm: new Date(AGORA),
  passo: 0,
};
const fim: CargaFimAlarme = { tipo: 'fim', id: 123, motivo: 'ciente', texto: 'Ana está cuidando', titulo: 'Pânico acionado', cienteNome: 'Ana' };

describe('alarme-cargas', () => {
  it('Android: só dados, prioridade alta, com o ttl pedido', () => {
    const m: any = mensagemDoAlarme('tok', 'android', alarme, { ttlMs: 42_000, agoraMs: AGORA });
    expect(m.notification).toBeUndefined();
    expect(m.apns).toBeUndefined();
    expect(m.android).toEqual({ priority: 'high', ttl: 42_000 });
    expect(m.data).toEqual({
      type: 'plantao_alarme',
      id: '123',
      titulo: 'Pânico acionado — Res. Boa Vista',
      corpo: 'Pânico no Portão 1',
      motivo: 'alarme',
      criado_em: '2026-12-11T06:02:11.000Z',
      passo: '0',
    });
    expect(Object.values(m.data).every((v) => typeof v === 'string')).toBe(true);
  });

  it('iPhone: Time Sensitive, collapse-id, som do arquivo, categoria e validade de 120 s', () => {
    const m: any = mensagemDoAlarme('tok', 'ios', alarme, { agoraMs: AGORA });
    expect(m.android).toBeUndefined();
    expect(m.apns.headers).toEqual({
      'apns-priority': '10',
      'apns-push-type': 'alert',
      'apns-collapse-id': 'plantao-123',
      'apns-expiration': String(Math.floor(AGORA / 1000) + 120),
    });
    expect(m.apns.payload.aps).toEqual({
      alert: { title: 'Pânico acionado — Res. Boa Vista', body: 'Pânico no Portão 1' },
      sound: 'alarme_plantao.caf',
      'interruption-level': 'time-sensitive',
      'relevance-score': 1,
      category: 'PLANTAO_ALARME',
      'thread-id': 'plantao-123',
    });
    // A faixa do app sobre a chamada lê o texto real do data (o iPhone não expõe o aps.alert ao Flutter).
    expect(m.data).toEqual({
      type: 'plantao_alarme',
      id: '123',
      titulo: 'Pânico acionado — Res. Boa Vista',
      corpo: 'Pânico no Portão 1',
      motivo: 'alarme',
      passo: '0',
      criado_em: expect.any(String),
    });
    expect(Object.values(m.data).every((v) => typeof v === 'string')).toBe(true);
  });

  it('crítico só com alarme_critico = 1 E a constante ligada', () => {
    const desligada: any = mensagemDoAlarme('tok', 'ios', alarme, { critico: true, agoraMs: AGORA });
    expect(desligada.apns.payload.aps['interruption-level']).toBe('time-sensitive');
    expect(desligada.apns.payload.aps.sound).toBe('alarme_plantao.caf');
    const ligada: any = mensagemDoAlarme('tok', 'ios', alarme, { critico: true, criticoLiberado: true, agoraMs: AGORA });
    expect(ligada.apns.payload.aps['interruption-level']).toBe('critical');
    expect(ligada.apns.payload.aps.sound).toEqual({ critical: true, name: 'alarme_plantao.caf', volume: 1 });
    const semAparelho: any = mensagemDoAlarme('tok', 'ios', alarme, { critico: false, criticoLiberado: true, agoraMs: AGORA });
    expect(semAparelho.apns.payload.aps['interruption-level']).toBe('time-sensitive');
  });

  it('fim no iPhone: mesmo collapse-id, passivo e sem som', () => {
    const m: any = mensagemDoAlarme('tok', 'ios', fim, { agoraMs: AGORA });
    expect(m.apns.headers['apns-collapse-id']).toBe('plantao-123');
    expect(m.apns.payload.aps['interruption-level']).toBe('passive');
    expect(m.apns.payload.aps.sound).toBeUndefined();
    expect(m.apns.payload.aps.alert).toEqual({ title: 'Pânico acionado', body: 'Ana está cuidando' });
    expect(m.data).toEqual(expect.objectContaining({ type: 'plantao_alarme_fim', motivo: 'ciente', ciente_nome: 'Ana' }));
  });

  it('fim no Android: só dados', () => {
    const m: any = mensagemDoAlarme('tok', 'android', { ...fim, motivo: 'passou', cienteNome: null }, { agoraMs: AGORA });
    expect(m.notification).toBeUndefined();
    expect(m.android.priority).toBe('high');
    expect(m.data).toEqual({
      type: 'plantao_alarme_fim',
      id: '123',
      motivo: 'passou',
      corpo: 'Ana está cuidando',
      texto: 'Ana está cuidando',
      titulo: 'Pânico acionado',
      ciente_nome: '',
      ciente_por: '',
    });
  });

  it('R10: o fim leva o texto em `corpo` (chave que o app lê) e `ciente_por`', () => {
    const m: any = mensagemDoAlarme('tok', 'android', { ...fim, cientePor: 51 }, { agoraMs: AGORA });
    expect(m.data).toEqual(expect.objectContaining({ id: '123', motivo: 'ciente', corpo: 'Ana está cuidando', ciente_nome: 'Ana', ciente_por: '51' }));
  });
});
