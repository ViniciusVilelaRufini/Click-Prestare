import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';
import { AlarmePlantaoService, EntradaAlarme } from './alarme-plantao.service';
import { PASSO_ESPERA, PASSO_TODOS } from './alarme-regras';

const T = Date.parse('2026-12-11T06:00:00Z');
const em = (s: number) => new Date(T + s * 1000);

type Dev = { id_user: number; fcm_token: string; plataforma: string; alarme_versao: number; alarme_critico?: number };
const ANDROID_50: Dev = { id_user: 50, fcm_token: 'tok-ana', plataforma: 'android', alarme_versao: 1 };
const IOS_51: Dev = { id_user: 51, fcm_token: 'tok-beto', plataforma: 'ios', alarme_versao: 1 };
const ANDROID_52: Dev = { id_user: 52, fcm_token: 'tok-caio', plataforma: 'android', alarme_versao: 1 };

function montar(o: { devices?: Dev[]; sindicos?: boolean; enviar?: (token: string) => string; extra?: Record<string, any[]> } = {}) {
  const { prisma, tabelas } = criarBancoFalso({
    condominios: [{ id: 1, nome: 'Boa Vista', interfone_toque_apto_s: 30 }],
    users: [
      { id: 50, name: 'Ana', email: 'ana@x.test', fcm_token: 'tok-ana', is_sindico: 1 },
      { id: 51, name: 'Beto', email: 'beto@x.test', fcm_token: 'tok-beto', is_sindico: 1 },
      { id: 52, name: 'Caio', email: 'caio@x.test', fcm_token: 'tok-caio', is_sindico: 1 },
      { id: 53, name: 'Duda', email: 'duda@x.test', fcm_token: 'tok-duda', is_sindico: 1 },
      // Síndico sem app nem e-mail: fora da fila, mas pode ver e dar Ciente.
      { id: 54, name: 'Edu', email: null, fcm_token: null, is_sindico: 1 },
      { id: 60, name: 'Estranho', email: 'x@x.test', fcm_token: 'tok-x', is_sindico: 0 },
    ],
    sindicos_Condominios:
      o.sindicos === false
        ? []
        : [50, 51, 52, 53, 54].map((id_user, i) => ({ id: i + 1, id_user, id_condominio: 1 })),
    users_Devices: (o.devices ?? [ANDROID_50, IOS_51, ANDROID_52]).map((d, i) => ({ id: i + 1, alarme_critico: 0, ...d })),
    guarita_Alertas: [{ id: 7, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico', created_at: em(-1) }],
    ...(o.extra ?? {}),
  });
  prisma.$queryRaw = jest.fn(async () => [{ ok: 1 }]);
  const notifications: any = {
    enviarAlarme: jest.fn(async (token: string) => (o.enviar ? o.enviar(token) : 'ok')),
    sendPushNotification: jest.fn(async () => 'id'),
  };
  const mail: any = { sendAlertaPlantao: jest.fn(async () => undefined) };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const svc = new AlarmePlantaoService(prisma as any, new ResponsaveisService(prisma as any), notifications, mail, auditoria);
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  (svc as any).logger = logger;
  const alarmesPara = (token: string, tipo = 'alarme') =>
    notifications.enviarAlarme.mock.calls.filter((c: any[]) => c[0] === token && c[2].tipo === tipo);
  const linha = (id = 1) => tabelas['plantao_Alarmes'].find((a) => a.id === id)!;
  return { svc, prisma, tabelas, notifications, mail, auditoria, logger, alarmesPara, linha };
}

const panico: EntradaAlarme = {
  idCondominio: 1,
  motivo: 'alarme',
  chave: 'alarme:panico:device:3',
  titulo: 'Pânico acionado',
  corpo: 'Pânico no Portão 1',
  origem: { tipo: 'guarita_alerta', id: 7 },
};

describe('AlarmePlantaoService.acionar', () => {
  it('sem responsável → sem_responsavel (warn), sem linha', async () => {
    const { svc, tabelas, logger } = montar({ sindicos: false });
    expect(await svc.acionar(panico, em(0))).toBe('sem_responsavel');
    expect(tabelas['plantao_Alarmes']).toHaveLength(0);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('todos com app antigo → push comum + e-mail na hora (igual a hoje) e alarme esgotado imediato', async () => {
    const { svc, notifications, mail, linha, tabelas } = montar({ devices: [] });
    expect(await svc.acionar(panico, em(0))).toBe('legado');
    expect(notifications.enviarAlarme).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).toHaveBeenCalledWith(
      'tok-ana', 'Pânico acionado — Boa Vista', 'Pânico no Portão 1', { type: 'plantao_alerta', id_condominio: '1' },
    );
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(4);
    expect(mail.sendAlertaPlantao).toHaveBeenCalledTimes(4);
    expect(linha()).toMatchObject({ encerrado_motivo: 'esgotado', fila: '[]' });
    expect(tabelas['plantao_Alarmes_Toques'].filter((t) => t.canal === 'push' && t.resultado === 'ok')).toHaveLength(4);
  });

  it('fila mista → legado avisado na hora e alarmáveis em cascata (toca o 1º já)', async () => {
    const { svc, notifications, mail, alarmesPara, linha } = montar();
    expect(await svc.acionar(panico, em(0))).toBe('tocando');
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    expect(notifications.sendPushNotification.mock.calls[0][0]).toBe('tok-duda');
    expect(mail.sendAlertaPlantao.mock.calls.map((c: any[]) => c[0])).toEqual(['duda@x.test']);
    expect(alarmesPara('tok-ana')).toHaveLength(1);
    expect(alarmesPara('tok-beto')).toHaveLength(0);
    const [, plataforma, carga, opcoes] = alarmesPara('tok-ana')[0];
    expect(plataforma).toBe('android');
    expect(carga).toMatchObject({ tipo: 'alarme', id: 1, titulo: 'Pânico acionado — Boa Vista', passo: 0, motivo: 'alarme' });
    expect(opcoes.ttlMs).toBe(60_000);
    expect(linha()).toMatchObject({ passo: 0, fila: '[50,51,52]', encerrado_em: null });
  });

  it('emergência sem chamada tocando → todos na hora, com e-mail aos alarmáveis', async () => {
    const { svc, alarmesPara, mail, notifications, linha } = montar();
    const r = await svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:chamada:900', origem: { tipo: 'chamada', id: 900 } }, em(0));
    expect(r).toBe('tocando');
    expect(linha().passo).toBe(PASSO_TODOS);
    for (const t of ['tok-ana', 'tok-beto', 'tok-caio']) expect(alarmesPara(t)).toHaveLength(1);
    await svc.ociosos();
    expect(mail.sendAlertaPlantao.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['ana@x.test', 'beto@x.test', 'caio@x.test']);
    // O aviso comum da emergência é do InterfoneIaAlertaService (caminho de hoje).
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
  });

  it('emergência com a chamada do responsável tocando → espera (sem tocar) e confere a chamada', async () => {
    const { svc, notifications, linha } = montar({
      extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia', ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(-5), tocou_ids: '[51]' }] },
    });
    const r = await svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:chamada:900', origem: { tipo: 'chamada', id: 900 } }, em(0));
    expect(r).toBe('tocando');
    expect(linha().passo).toBe(PASSO_ESPERA);
    expect(notifications.enviarAlarme).not.toHaveBeenCalled();
    // Ninguém atendeu: vence a janela (30 s + 5 s) e vira "todos".
    await svc.rodada(em(10));
    expect(linha().passo).toBe(PASSO_ESPERA);
    await svc.rodada(em(35));
    expect(linha().passo).toBe(PASSO_TODOS);
    expect(notifications.enviarAlarme).toHaveBeenCalledTimes(3);
  });

  it('ia_urgente com chamada atendida por um responsável → ciente automático com o nome dele', async () => {
    const { svc, tabelas, linha, alarmesPara, auditoria } = montar({
      extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia', ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(-5), tocou_ids: '[51]' }] },
    });
    await svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:chamada:900', origem: { tipo: 'chamada', id: 900 } }, em(0));
    Object.assign(tabelas['interfone_Chamadas'][0], { atendida_por_tipo: 'morador', atendida_por_id: 51, atendida_por_nome: 'Beto' });
    await svc.rodada(em(5));
    expect(linha()).toMatchObject({ ciente_origem: 'chamada', ciente_nome: 'Beto', ciente_por: 51, encerrado_motivo: 'ciente' });
    expect(alarmesPara('tok-ana')).toHaveLength(0);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'PLANTAO_ALARME_CIENTE' }));
  });

  it('R7 (6/16): emergência já no "todos": responsável atende a chamada → ciente automático no tick seguinte (não espera o re-toque) e ele também recebe o fim', async () => {
    const { svc, tabelas, linha, alarmesPara } = montar({ extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'atendida' }] } });
    await svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:chamada:900', origem: { tipo: 'chamada', id: 900 } }, em(0));
    expect(linha().passo).toBe(PASSO_TODOS);
    // Um estranho atendendo não conta.
    Object.assign(tabelas['interfone_Chamadas'][0], { atendida_por_tipo: 'morador', atendida_por_id: 60, atendida_por_nome: 'X' });
    await svc.rodada(em(5));
    expect(linha().ciente_em).toBeNull();
    Object.assign(tabelas['interfone_Chamadas'][0], { atendida_por_id: 52, atendida_por_nome: 'Caio' });
    await svc.rodada(em(10));
    expect(linha()).toMatchObject({ ciente_origem: 'chamada', ciente_nome: 'Caio' });
    expect(alarmesPara('tok-caio', 'fim')[0][2]).toMatchObject({ motivo: 'ciente', cientePor: 52 });
  });

  it('erro do banco → erro (o avisar cai no legado), nunca lança', async () => {
    const { svc, prisma } = montar();
    prisma.plantao_Alarmes.findFirst.mockRejectedValue(new Error('banco fora'));
    await expect(svc.acionar(panico, em(0))).resolves.toBe('erro');
  });
});

describe('AlarmePlantaoService laço', () => {
  it('passo avança aos 60 s; Android não re-toca; "passou" vai ao alvo anterior', async () => {
    const { svc, alarmesPara, linha } = montar();
    await svc.acionar(panico, em(0));
    await svc.rodada(em(30));
    expect(alarmesPara('tok-ana')).toHaveLength(1);
    expect(linha().passo).toBe(0);
    await svc.rodada(em(60));
    expect(linha().passo).toBe(1);
    expect(alarmesPara('tok-beto')).toHaveLength(1);
    expect(alarmesPara('tok-ana', 'fim')).toHaveLength(1);
    expect(alarmesPara('tok-ana', 'fim')[0][2]).toMatchObject({ motivo: 'passou' });
  });

  it('re-toque do iPhone aos 30 s', async () => {
    const { svc, alarmesPara } = montar({ devices: [IOS_51, ANDROID_50] });
    // Ordem da fila: 50 (Android), 51 (iPhone).
    await svc.acionar(panico, em(0));
    await svc.rodada(em(60));
    expect(alarmesPara('tok-beto')).toHaveLength(1);
    await svc.rodada(em(90));
    expect(alarmesPara('tok-beto')).toHaveLength(2);
  });

  it('"todos" depois do 3º individual; e-mail só uma vez; esgotado aos 3 min com fim e log de erro', async () => {
    const { svc, alarmesPara, mail, linha, logger } = montar({ devices: [ANDROID_50, IOS_51, ANDROID_52, { id_user: 53, fcm_token: 'tok-duda', plataforma: 'android', alarme_versao: 1 }] });
    await svc.acionar(panico, em(0));
    await svc.rodada(em(60));
    await svc.rodada(em(120));
    expect(linha().passo).toBe(2);
    await svc.rodada(em(180));
    expect(linha().passo).toBe(PASSO_TODOS);
    // 53 (4º da fila) só toca no "todos".
    expect(alarmesPara('tok-duda')).toHaveLength(1);
    await svc.ociosos();
    expect(mail.sendAlertaPlantao).toHaveBeenCalledTimes(4);
    await svc.rodada(em(210));
    await svc.rodada(em(240));
    await svc.ociosos();
    expect(mail.sendAlertaPlantao).toHaveBeenCalledTimes(4);
    await svc.rodada(em(360));
    expect(linha()).toMatchObject({ encerrado_motivo: 'esgotado' });
    for (const t of ['tok-ana', 'tok-beto', 'tok-caio', 'tok-duda']) {
      expect(alarmesPara(t, 'fim').some((c: any[]) => c[2].motivo === 'esgotado')).toBe(true);
    }
    expect(logger.error).toHaveBeenCalled();
  });

  it('"todos" depois do último da fila (fila curta)', async () => {
    const { svc, linha } = montar({ devices: [ANDROID_50, IOS_51] });
    await svc.acionar(panico, em(0));
    await svc.rodada(em(60));
    expect(linha().passo).toBe(1);
    await svc.rodada(em(120));
    expect(linha().passo).toBe(PASSO_TODOS);
  });

  it('duas rodadas concorrentes não duplicam o toque (updateMany condicional)', async () => {
    const { svc, alarmesPara } = montar();
    await svc.acionar(panico, em(0));
    await Promise.all([svc.rodada(em(60)), svc.rodada(em(60))]);
    expect(alarmesPara('tok-beto')).toHaveLength(1);
  });

  it('token morto encurta o passo: a cascata não espera por quem não foi alcançado', async () => {
    const { svc, linha, alarmesPara } = montar({ enviar: (t) => (t === 'tok-ana' ? 'morto' : 'ok') });
    await svc.acionar(panico, em(0));
    await svc.rodada(em(5));
    expect(linha().passo).toBe(1);
    expect(alarmesPara('tok-beto')).toHaveLength(1);
  });

  it('rodada nunca lança', async () => {
    const { svc, prisma } = montar();
    prisma.plantao_Alarmes.findMany.mockRejectedValue(new Error('banco fora'));
    await expect(svc.rodada(em(0))).resolves.toBeUndefined();
  });
});

describe('AlarmePlantaoService.ciente', () => {
  it('só quem foi alcançado ou é síndico atual (senão proibido); inexistente → nao_existe', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    expect(await svc.ciente(1, 60)).toEqual({ ok: false, motivo: 'proibido' });
    expect(await svc.ciente(99, 50)).toEqual({ ok: false, motivo: 'nao_existe' });
    expect(await svc.ciente(1, 54)).toEqual({ ok: true });
  });

  it('corrida entre dois → um ganha, o outro recebe ja_ciente com o nome', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    const [a, b] = await Promise.all([svc.ciente(1, 50), svc.ciente(1, 51)]);
    const respostas = [a, b];
    expect(respostas.filter((r) => (r as any).ok === true)).toHaveLength(1);
    const negado: any = respostas.find((r) => (r as any).ok === false);
    expect(negado.motivo).toBe('ja_ciente');
    expect(['Ana', 'Beto']).toContain(negado.ciente_nome);
  });

  it('depois de encerrado → encerrado', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    await svc.cancelarPorChave(1, panico.chave, 'A causa sumiu');
    expect(await svc.ciente(1, 50)).toEqual({ ok: false, motivo: 'encerrado' });
  });

  it('grava o visto do Guarita, a auditoria e manda o fim a todos, inclusive quem confirmou (R5, com ciente_por)', async () => {
    const { svc, tabelas, auditoria, alarmesPara } = montar();
    await svc.acionar(panico, em(0));
    for (const s of [60, 120, 180]) await svc.rodada(em(s));
    expect(await svc.ciente(1, 51)).toEqual({ ok: true });
    expect(tabelas['guarita_Alertas'][0]).toMatchObject({ visto_por: 'Plantão: Beto' });
    expect(tabelas['guarita_Alertas'][0].visto_em).toBeInstanceOf(Date);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'PLANTAO_ALARME_CIENTE', autor_id: 51, autor_tipo: 'user', id_condominio: 1, entidade_id: 1 }),
    );
    const fins = (t: string) => alarmesPara(t, 'fim').filter((c: any[]) => c[2].motivo === 'ciente');
    expect(fins('tok-ana')).toHaveLength(1);
    expect(fins('tok-caio')).toHaveLength(1);
    expect(fins('tok-beto')).toHaveLength(1);
    expect(fins('tok-ana')[0][2]).toMatchObject({ texto: 'Beto está cuidando', cienteNome: 'Beto', cientePor: 51 });
  });
});

describe('AlarmePlantaoService.naoPosso', () => {
  it('só o alvo atual; avança na hora, sem "passou" para quem recusou', async () => {
    const { svc, linha, alarmesPara } = montar();
    await svc.acionar(panico, em(0));
    expect(await svc.naoPosso(1, 51)).toEqual({ ok: false, motivo: 'nao_e_a_vez' });
    expect(await svc.naoPosso(1, 60)).toEqual({ ok: false, motivo: 'proibido' });
    expect(await svc.naoPosso(1, 50)).toEqual({ ok: true });
    expect(linha().passo).toBe(1);
    expect(alarmesPara('tok-beto')).toHaveLength(1);
    expect(alarmesPara('tok-ana', 'fim')).toHaveLength(0);
  });

  it('no "todos", quem disse "Não posso" sai dos re-toques', async () => {
    const { svc, alarmesPara } = montar({ devices: [IOS_51, ANDROID_50] });
    await svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:x' }, em(0));
    expect(alarmesPara('tok-beto')).toHaveLength(1);
    expect(await svc.naoPosso(1, 51)).toEqual({ ok: true });
    await svc.rodada(em(30));
    expect(alarmesPara('tok-beto')).toHaveLength(1);
  });

  it('encerrado → encerrado', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    await svc.ciente(1, 50);
    expect(await svc.naoPosso(1, 50)).toEqual({ ok: false, motivo: 'encerrado' });
  });
});

describe('AlarmePlantaoService anti-flood', () => {
  it('mesma chave com alarme aberto → absorvido e repeticoes', async () => {
    const { svc, linha, tabelas } = montar();
    await svc.acionar(panico, em(0));
    expect(await svc.acionar(panico, em(10))).toBe('absorvido');
    expect(tabelas['plantao_Alarmes']).toHaveLength(1);
    expect(linha().repeticoes).toBe(1);
  });

  it('R3: o 3º fato (chave diferente) vira o seu próprio alarme e toca; nada é anexado', async () => {
    const { svc, linha, tabelas, alarmesPara } = montar();
    await svc.acionar(panico, em(0));
    await svc.acionar({ ...panico, chave: 'alarme:panico:device:4' }, em(30));
    expect(await svc.acionar({ ...panico, chave: 'alarme:porta_violada:device:5', titulo: 'Porta violada' }, em(60))).toBe('tocando');
    expect(tabelas['plantao_Alarmes']).toHaveLength(3);
    expect(linha(1).corpo).toBe('Pânico no Portão 1');
    expect(alarmesPara('tok-ana').filter((c: any[]) => c[2].id === 3)).toHaveLength(1);
  });

  it('teto de 6 cascatas por hora → só o caminho antigo', async () => {
    const velhos = Array.from({ length: 6 }, (_, i) => ({
      id: 100 + i, id_condominio: 1, motivo: 'alarme', chave: `velho:${i}`, titulo: 'x', corpo: 'x', fila: '[50]', passo: 0,
      proximo_em: em(-600), passo_iniciado_em: em(-600), created_at: em(-600), encerrado_em: em(-500), encerrado_motivo: 'ciente',
    }));
    const { svc, notifications } = montar({ extra: { plantao_Alarmes: velhos } });
    const voz: EntradaAlarme = { idCondominio: 1, motivo: 'voz_fora', chave: 'voz_fora', titulo: 'Portaria virtual fora do ar', corpo: 'x' };
    expect(await svc.acionar(voz, em(0))).toBe('legado');
    expect(notifications.enviarAlarme).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(4);
  });

  it('R3: pânico, porta violada e emergência são isentos do teto de 6 por hora', async () => {
    const velhos = Array.from({ length: 6 }, (_, i) => ({
      id: 100 + i, id_condominio: 1, motivo: 'alarme', chave: `velho:${i}`, titulo: 'x', corpo: 'x', fila: '[50]', passo: 0,
      proximo_em: em(-600), passo_iniciado_em: em(-600), created_at: em(-600), encerrado_em: em(-500), encerrado_motivo: 'ciente',
    }));
    const { svc } = montar({ extra: { plantao_Alarmes: velhos } });
    expect(await svc.acionar(panico, em(0))).toBe('tocando');
    expect(await svc.acionar({ ...panico, chave: 'alarme:porta_violada:device:3' }, em(1))).toBe('tocando');
    expect(await svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:x', origem: undefined }, em(2))).toBe('tocando');
  });

  it('R2 (7/19): o toque de ENTRADA sempre sai, mesmo com outro toque há 10 s', async () => {
    const recente = [{ id: 1, id_alarme: 999, id_user: 50, passo: 0, canal: 'alarme', resultado: 'ok', criado_em: em(-10) }];
    const { svc, alarmesPara } = montar({ extra: { plantao_Alarmes_Toques: recente } });
    await svc.acionar(panico, em(0));
    expect(alarmesPara('tok-ana')).toHaveLength(1);
  });

  it('R2: o intervalo de 20 s por pessoa vale só para re-toques', async () => {
    const { svc, alarmesPara } = montar({ devices: [IOS_51] });
    await svc.acionar(panico, em(0));
    await svc.acionar({ ...panico, chave: 'alarme:panico:device:4' }, em(15));
    expect(alarmesPara('tok-beto')).toHaveLength(2);
    // Re-toque do 1º aos 30 s: o 2º tocou há 15 s → espera.
    await svc.rodada(em(30));
    expect(alarmesPara('tok-beto')).toHaveLength(2);
    await svc.rodada(em(45));
    expect(alarmesPara('tok-beto')).toHaveLength(3);
  });

  it('R2 (8/28): 20 entradas na hora → Toque "teto" e a pessoa recebe o push comum + e-mail (nunca silêncio)', async () => {
    const vinte = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, id_alarme: 999, id_user: 50, passo: 0, canal: 'alarme', resultado: 'ok', criado_em: em(-3000 + i * 60) }));
    const { svc, alarmesPara, tabelas, notifications, mail } = montar({ extra: { plantao_Alarmes_Toques: vinte } });
    await svc.acionar(panico, em(0));
    expect(alarmesPara('tok-ana')).toHaveLength(0);
    expect(tabelas['plantao_Alarmes_Toques'].some((t) => t.id_user === 50 && t.resultado === 'teto')).toBe(true);
    expect(notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toContain('tok-ana');
    expect(mail.sendAlertaPlantao.mock.calls.map((c: any[]) => c[0])).toContain('ana@x.test');
  });

  it('R2 (26): re-toques não contam no teto de 20 por hora', async () => {
    const retoques = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, id_alarme: 999, id_user: 50, passo: 100, canal: 'retoque', resultado: 'ok', criado_em: em(-3000 + i * 60) }));
    const { svc, alarmesPara } = montar({ extra: { plantao_Alarmes_Toques: retoques } });
    await svc.acionar(panico, em(0));
    expect(alarmesPara('tok-ana')).toHaveLength(1);
  });

  it('janela pós-Ciente de 10 min: a mesma chave só registra; depois, toca de novo', async () => {
    const { svc, tabelas } = montar();
    await svc.acionar(panico, em(0));
    await svc.ciente(1, 50);
    const quando = tabelas['plantao_Alarmes'][0].encerrado_em as Date;
    expect(await svc.acionar(panico, new Date(quando.getTime() + 5 * 60_000))).toBe('absorvido');
    expect(await svc.acionar(panico, new Date(quando.getTime() + 11 * 60_000))).toBe('tocando');
  });

  it('R4: janela pós-esgotado de 10 min (não 30)', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    for (const s of [60, 120, 180, 360]) await svc.rodada(em(s));
    expect(await svc.acionar(panico, em(360 + 5 * 60))).toBe('absorvido');
    expect(await svc.acionar(panico, em(360 + 11 * 60))).toBe('tocando');
  });

  it('R4 (11): dentro da janela pós-esgotado, quem tem app antigo segue a janela de hoje (recebe de novo após 10 min do último aviso)', async () => {
    const { svc, notifications, mail } = montar();
    await svc.acionar(panico, em(0));
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    for (const s of [60, 120, 180, 360]) await svc.rodada(em(s));
    // 2 min depois do esgotado: a cascata não toca; o legado ainda está na janela de hoje (10 min do 1º aviso).
    expect(await svc.acionar(panico, em(480))).toBe('absorvido');
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    // 15 min: cascata ainda segura (esgotado há 9 min), mas o legado recebe push + e-mail.
    expect(await svc.acionar(panico, em(900))).toBe('absorvido');
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(mail.sendAlertaPlantao.mock.calls.filter((c: any[]) => c[0] === 'duda@x.test')).toHaveLength(2);
  });
});

describe('AlarmePlantaoService consultas e ganchos', () => {
  it('detalhe: estado, sou_alvo_agora e proibido', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    expect(await svc.detalhe(1, 50)).toMatchObject({ id: 1, estado: 'tocando', sou_alvo_agora: true, condominio: 'Boa Vista', motivo: 'alarme' });
    expect(await svc.detalhe(1, 51)).toMatchObject({ sou_alvo_agora: false });
    expect(await svc.detalhe(1, 60)).toEqual({ ok: false, motivo: 'proibido' });
    await svc.ciente(1, 51);
    expect(await svc.detalhe(1, 50)).toMatchObject({ estado: 'ciente', ciente_nome: 'Beto' });
  });

  it('resolverPorOrigem (visto no console) → resolvido, com o fim a quem tocou', async () => {
    const { svc, linha, alarmesPara } = montar();
    await svc.acionar(panico, em(0));
    await svc.resolverPorOrigem('guarita_alerta', 7, 'Zé (portaria)');
    expect(linha()).toMatchObject({ encerrado_motivo: 'resolvido' });
    await svc.ociosos();
    expect(alarmesPara('tok-ana', 'fim')[0][2]).toMatchObject({ motivo: 'resolvido', texto: 'Visto no console por Zé (portaria)' });
  });

  it('cancelarPorChave → cancelado', async () => {
    const { svc, linha } = montar();
    await svc.acionar({ ...panico, motivo: 'voz_fora', chave: 'voz_fora', origem: undefined }, em(0));
    await svc.cancelarPorChave(1, 'voz_fora', 'A portaria virtual voltou ao ar');
    expect(linha()).toMatchObject({ encerrado_motivo: 'cancelado' });
  });

  it('abertosDoUsuario: alarmes das últimas 24 h em que a pessoa foi alcançada', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    expect((await svc.abertosDoUsuario(50, em(60))).map((a) => a.id)).toEqual([1]);
    expect(await svc.abertosDoUsuario(52, em(60))).toEqual([]);
    expect(await svc.abertosDoUsuario(50, em(25 * 3600))).toEqual([]);
  });

  it('doDia: alarmes do condomínio com a linha do tempo', async () => {
    const { svc } = montar();
    await svc.acionar(panico, em(0));
    await svc.ciente(1, 50);
    const [a] = await svc.doDia(1, em(60));
    expect(a).toMatchObject({ id: 1, estado: 'ciente', ciente_nome: 'Ana' });
    expect(a.toques.map((t) => [t.nome, t.canal, t.resultado])).toEqual(
      expect.arrayContaining([['Ana', 'alarme', 'ok'], ['Duda', 'push', 'ok'], ['Duda', 'email', 'ok']]),
    );
  });

  it('teste: só responsável/síndico, toca só a pessoa, encerra após o 1º passo, teto de 3 por hora', async () => {
    const { svc, alarmesPara, notifications, mail, tabelas } = montar();
    expect(await svc.teste(60, em(0))).toEqual({ ok: false, motivo: 'nao_responsavel' });
    const r: any = await svc.teste(51, em(0));
    expect(r).toEqual({ ok: true, id: 1 });
    expect(alarmesPara('tok-beto')).toHaveLength(1);
    expect(notifications.enviarAlarme).toHaveBeenCalledTimes(1);
    await svc.rodada(em(60));
    expect(tabelas['plantao_Alarmes'][0]).toMatchObject({ encerrado_motivo: 'esgotado', motivo: 'teste' });
    expect(mail.sendAlertaPlantao).not.toHaveBeenCalled();
    await svc.teste(51, em(100));
    await svc.teste(51, em(200));
    expect(await svc.teste(51, em(300))).toEqual({ ok: false, motivo: 'teto' });
  });

  it('meuPlantao: síndico sem configuração atende alarmes; estranho não', async () => {
    const { svc, tabelas } = montar();
    expect(await svc.meuPlantao(50)).toEqual({ responsavel: true, alarmes: true });
    expect(await svc.meuPlantao(60)).toEqual({ responsavel: false, alarmes: false });
    tabelas['portaria_Responsaveis'].push({ id: 1, id_condominio: 1, id_user: 60, ativo: 1, alarmes: 0, emergencia: 1 });
    expect(await svc.meuPlantao(60)).toEqual({ responsavel: true, alarmes: false });
    // O condomínio agora tem configuração: o síndico fora da lista não atende alarmes.
    expect(await svc.meuPlantao(50)).toEqual({ responsavel: true, alarmes: false });
  });
});

describe('AlarmePlantaoService — onda de correção', () => {
  const emergencia900 = { ...panico, motivo: 'emergencia' as const, chave: 'emergencia:chamada:900', origem: { tipo: 'chamada' as const, id: 900 } };

  it('R1 (1/23): fila de 1 → no "todos" o último alvo volta a tocar e não recebe "passou"', async () => {
    const { svc, alarmesPara, linha } = montar({ devices: [ANDROID_50] });
    await svc.acionar(panico, em(0));
    await svc.rodada(em(60));
    expect(linha().passo).toBe(PASSO_TODOS);
    expect(alarmesPara('tok-ana')).toHaveLength(2);
    expect(alarmesPara('tok-ana', 'fim')).toHaveLength(0);
  });

  it('R5 (2): Ciente gravado durante o envio → quem acabou de ser tocado recebe o fim', async () => {
    const m = montar();
    await m.svc.acionar(panico, em(0));
    m.notifications.enviarAlarme.mockImplementation(async (token: string, _p: string, carga: any) => {
      if (token === 'tok-beto' && carga.tipo === 'alarme') {
        Object.assign(m.linha(), { ciente_em: em(61), ciente_por: 50, ciente_nome: 'Ana', encerrado_em: em(61), encerrado_motivo: 'ciente' });
      }
      return 'ok';
    });
    await m.svc.rodada(em(60));
    expect(m.alarmesPara('tok-beto', 'fim')[0][2]).toMatchObject({ motivo: 'ciente', cienteNome: 'Ana', cientePor: 50 });
  });

  it('R6 (3): o e-mail do "todos" não segura o acionar/rodada (segundo plano)', async () => {
    const m = montar();
    m.mail.sendAlertaPlantao.mockImplementation(() => new Promise(() => undefined));
    await expect(m.svc.acionar({ ...panico, motivo: 'emergencia', chave: 'emergencia:x', origem: undefined }, em(0))).resolves.toBe('tocando');
    await new Promise((r) => setImmediate(r));
    expect(m.mail.sendAlertaPlantao).toHaveBeenCalled();
  });

  it('R7 (17): chamada ainda com a IA → espera curta de 10 s; se a rodada do responsável começa, espera a janela dela', async () => {
    const sem = montar({ extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia' }] } });
    await sem.svc.acionar(emergencia900, em(0));
    expect(sem.linha().passo).toBe(PASSO_ESPERA);
    expect(sem.notifications.enviarAlarme).not.toHaveBeenCalled();
    await sem.svc.rodada(em(5));
    expect(sem.linha().passo).toBe(PASSO_ESPERA);
    await sem.svc.rodada(em(10));
    expect(sem.linha().passo).toBe(PASSO_TODOS);

    const com = montar({ extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia' }] } });
    await com.svc.acionar(emergencia900, em(0));
    Object.assign(com.tabelas['interfone_Chamadas'][0], { ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(3), tocou_ids: '[51]' });
    await com.svc.rodada(em(10));
    await com.svc.rodada(em(30));
    expect(com.linha().passo).toBe(PASSO_ESPERA);
    await com.svc.rodada(em(38));
    expect(com.linha().passo).toBe(PASSO_TODOS);
  });

  it('R7 (22): a chamada sai da IA sem atendimento de responsável → "todos" no tick seguinte', async () => {
    const m = montar({ extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia', ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(-2) }] } });
    await m.svc.acionar(emergencia900, em(0));
    expect(m.linha().passo).toBe(PASSO_ESPERA);
    m.tabelas['interfone_Chamadas'][0].estado = 'encerrada';
    await m.svc.rodada(em(5));
    expect(m.linha().passo).toBe(PASSO_TODOS);
  });

  it('R7 (20): 2ª emergência da mesma chamada com outra descrição → corpo novo e reenvio a quem toca', async () => {
    const m = montar();
    const em2 = { ...panico, motivo: 'emergencia' as const, chave: 'emergencia:chamada:77', origem: undefined };
    await m.svc.acionar(em2, em(0));
    expect(await m.svc.acionar({ ...em2, corpo: 'Agora há fogo no hall' }, em(25))).toBe('absorvido');
    expect(m.linha().corpo).toBe('Agora há fogo no hall');
    const ultimas = m.alarmesPara('tok-ana');
    expect(ultimas).toHaveLength(2);
    expect(ultimas[1][2]).toMatchObject({ corpo: 'Agora há fogo no hall' });
  });

  it('R7 (21): acima do limite suave de emergência, a cascata não toca quem desligou o interfone', async () => {
    const m = montar();
    m.tabelas['users'].find((u) => u.id === 51)!.interfone_receber = 0;
    await (m.svc as any).estado.definir('interfone:ia:emergencia:1', { em: T - 60_000, ids: [1, 2, 3] }, 60 * 60_000);
    await m.svc.acionar(emergencia900, em(0));
    expect(m.alarmesPara('tok-ana')).toHaveLength(1);
    expect(m.alarmesPara('tok-beto')).toHaveLength(0);
  });

  it('R9 (14): resolverPorOrigem não espera os envios do fim', async () => {
    const m = montar();
    await m.svc.acionar(panico, em(0));
    m.notifications.enviarAlarme.mockImplementation(() => new Promise(() => undefined));
    await expect(m.svc.resolverPorOrigem('guarita_alerta', 7, 'Central: Olga')).resolves.toBeUndefined();
    expect(m.linha()).toMatchObject({ encerrado_motivo: 'resolvido' });
  });

  it('temAlarmaveis: há alguém com o app do alarme na fila da emergência?', async () => {
    expect(await montar().svc.temAlarmaveis(1, 'emergencia')).toBe(true);
    expect(await montar({ devices: [] }).svc.temAlarmaveis(1, 'emergencia')).toBe(false);
    expect(await montar({ sindicos: false }).svc.temAlarmaveis(1, 'emergencia')).toBe(false);
  });
});

describe('Seg-pessoas (11/12): ver/dar ciente exige vínculo vigente, não só ter estado na fila', () => {
  function comZelador(ativo = 1) {
    const m = montar({
      extra: {
        funcionarios: [{ id: 1, id_user: 70, id_condominio: 1 }],
        portaria_Responsaveis: [
          {
            id: 1, id_condominio: 1, id_user: 70, papel: 'zelador', ordem: 0, emergencia: 1, condominio: 1,
            sem_resposta: 0, alarmes: 1, dias: '0123456', hora_inicio: null, hora_fim: null, ativo,
          },
        ],
      },
    });
    m.tabelas['users'].push({ id: 70, name: 'Zelador', email: 'z@x.test', fcm_token: 'tok-z', is_sindico: 0 });
    return m;
  }

  it('zelador alcançado e ainda na lista: vê e dá ciente', async () => {
    const { svc, tabelas } = comZelador();
    await svc.acionar(panico, em(0));
    tabelas['plantao_Alarmes_Toques'].push({ id: 900, id_alarme: 1, id_user: 70, canal: 'alarme', criado_em: em(1) });
    // Passa da trava (o alarme sem aparelho já pode ter esgotado: 'encerrado' é depois dela).
    expect((await svc.ciente(1, 70)) as any).not.toMatchObject({ motivo: 'proibido' });
  });

  it('zelador alcançado mas removido da lista durante a cascata: proibido', async () => {
    const { svc, tabelas } = comZelador();
    await svc.acionar(panico, em(0));
    tabelas['plantao_Alarmes_Toques'].push({ id: 900, id_alarme: 1, id_user: 70, canal: 'alarme', criado_em: em(1) });
    tabelas['portaria_Responsaveis'].splice(0, 1);
    expect(await svc.ciente(1, 70)).toEqual({ ok: false, motivo: 'proibido' });
  });

  it('zelador alcançado mas sem vínculo com o condomínio (saiu da equipe): proibido', async () => {
    const { svc, tabelas } = comZelador();
    await svc.acionar(panico, em(0));
    tabelas['plantao_Alarmes_Toques'].push({ id: 900, id_alarme: 1, id_user: 70, canal: 'alarme', criado_em: em(1) });
    tabelas['funcionarios'].splice(0, 1);
    expect(await svc.ciente(1, 70)).toEqual({ ok: false, motivo: 'proibido' });
  });
});
