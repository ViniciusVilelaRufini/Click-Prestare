/*
 * Alarme de plantão ponta a ponta (bancada da seção 8 da spec, em memória): serviços REAIS
 * (AlarmePlantaoService, AlertaPlantaoService, ResponsaveisService, PlantaoAppController,
 * GuaritaEventosService) sobre o banco falso do interfone, com relógio falso (Date) andando de 5 em 5 s
 * como o laço de produção e um GET_LOCK falso de verdade (exclusivo, com espera). Só FCM e SMTP falsos.
 * Duas réplicas = duas instâncias dos serviços sobre o mesmo banco.
 */
import { HttpException, Logger } from '@nestjs/common';
import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';
import { AlarmePlantaoService } from './alarme-plantao.service';
import { AlertaPlantaoService } from './alerta-plantao.service';
import { PlantaoAppController } from './plantao-app.controller';
import { GuaritaEventosService } from '../guarita/guarita-eventos.service';
import { PASSO_ESPERA, PASSO_TODOS } from './alarme-regras';
import { InterfoneIaAlertaService } from '../interfone/interfone-ia-alerta.service';

const T = Date.parse('2026-12-11T06:00:00Z');
const em = (s: number) => new Date(T + s * 1000);

type Dev = { id_user: number; fcm_token: string; plataforma: string; alarme_versao: number; alarme_critico?: number };
const ANDROID = (id: number): Dev => ({ id_user: id, fcm_token: `tok-${id}`, plataforma: 'android', alarme_versao: 1 });
const IOS = (id: number): Dev => ({ id_user: id, fcm_token: `tok-${id}`, plataforma: 'ios', alarme_versao: 1 });

/** GET_LOCK/RELEASE_LOCK do MySQL: exclusivo por nome, com espera (timeout em segundos ignorado: espera a liberação). */
function lockFalso(prisma: any) {
  const donos = new Map<string, number>();
  const filas = new Map<string, Array<() => void>>();
  let conexao = 0;
  const original = prisma.$transaction;
  prisma.$transaction = jest.fn(async (arg: any, ...resto: any[]) => {
    if (Array.isArray(arg)) return original(arg, ...resto);
    const id = ++conexao;
    const tx = {
      $queryRaw: async (partes: TemplateStringsArray, ...valores: any[]) => {
        const sql = partes.join('?');
        const [nome, espera] = valores;
        if (sql.includes('GET_LOCK')) {
          while (donos.has(nome)) {
            if (!espera) return [{ ok: 0 }];
            await new Promise<void>((res) => (filas.get(nome) ?? filas.set(nome, []).get(nome)!).push(res));
          }
          donos.set(nome, id);
          return [{ ok: 1 }];
        }
        if (sql.includes('RELEASE_LOCK')) {
          if (donos.get(nome) === id) donos.delete(nome);
          filas.get(nome)?.shift()?.();
          return [{ ok: 1 }];
        }
        throw new Error(`lock falso: SQL inesperado ${sql}`);
      },
    };
    return arg(tx);
  });
}

const USERS = [
  { id: 50, name: 'Ana', email: 'ana@x.test', fcm_token: 'tok-50', is_sindico: 1 },
  { id: 51, name: 'Beto', email: 'beto@x.test', fcm_token: 'tok-51', is_sindico: 1 },
  { id: 52, name: 'Caio', email: 'caio@x.test', fcm_token: 'tok-52', is_sindico: 1 },
  { id: 60, name: 'Estranho', email: 'x@x.test', fcm_token: 'tok-60', is_sindico: 0 },
];

function bancada(o: { sindicos: number[]; devices: Dev[]; replicas?: number; extra?: Record<string, any[]>; enviar?: (token: string, carga: any) => string }) {
  const { prisma, tabelas } = criarBancoFalso({
    condominios: [{ id: 1, nome: 'Boa Vista', interfone_toque_apto_s: 30 }],
    users: USERS,
    sindicos_Condominios: o.sindicos.map((id_user, i) => ({ id: i + 1, id_user, id_condominio: 1 })),
    users_Devices: o.devices.map((d, i) => ({ id: i + 1, alarme_critico: 0, ...d })),
    guarita_Alertas: [
      { id: 7, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico no Portão 1', created_at: em(-1) },
    ],
    ...(o.extra ?? {}),
  });
  lockFalso(prisma);
  // FCM e SMTP falsos, compartilhados pelas réplicas (contam o que saiu do cluster).
  const notifications: any = {
    enviarAlarme: jest.fn(async (token: string, _p: string, carga: any) => (o.enviar ? o.enviar(token, carga) : 'ok')),
    sendPushNotification: jest.fn(async () => 'id'),
  };
  const mail: any = { sendAlertaPlantao: jest.fn(async () => undefined) };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const realtime: any = { emitirCentral: jest.fn(), emitirPortaria: jest.fn() };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const replicas = Array.from({ length: o.replicas ?? 1 }, () => {
    const resp = new ResponsaveisService(prisma as any);
    const alarmes = new AlarmePlantaoService(prisma as any, resp, notifications, mail, auditoria, realtime);
    (alarmes as any).logger = logger;
    const alerta = new AlertaPlantaoService(prisma as any, resp, notifications, mail, alarmes);
    (alerta as any).logger = logger;
    const guarita = new GuaritaEventosService(prisma as any, undefined, alerta, alarmes);
    const app = new PlantaoAppController(alarmes as any);
    return { alarmes, alerta, guarita, app };
  });
  // estado_compartilhado é uma tabela no banco: as réplicas veem a mesma (o banco falso não tem a tabela).
  const estado = (replicas[0].alarmes as any).estado;
  for (const r of replicas) {
    (r.alarmes as any).estado = estado;
    (r.alerta as any).estado = estado;
  }
  const para = (token: string, tipo = 'alarme') =>
    notifications.enviarAlarme.mock.calls.filter((c: any[]) => c[0] === token && c[2].tipo === tipo);
  const fins = (token: string) => para(token, 'fim').map((c: any[]) => c[2].motivo);
  const linha = (id = 1) => tabelas['plantao_Alarmes'].find((a) => a.id === id)!;
  const user = (id: number) => ({ sub: id, typeAccess: 'sindico', user: { id, typeAccess: 'sindico' } }) as any;
  let agoraS = 0;
  /** O relógio anda de 5 em 5 s e cada réplica roda o seu tick (como o setInterval de produção). */
  async function ate(s: number) {
    while (agoraS < s) {
      agoraS += 5;
      jest.setSystemTime(em(agoraS));
      await Promise.all(replicas.map((r) => r.alarmes.rodada()));
      await Promise.all(replicas.map((r) => r.alarmes.ociosos()));
    }
  }
  return { prisma, tabelas, notifications, mail, auditoria, realtime, logger, replicas, r: replicas[0], para, fins, linha, user, ate };
}

const panico = {
  idCondominio: 1,
  chave: 'alarme:panico:device:3',
  titulo: 'Pânico acionado',
  corpo: 'Pânico no Portão 1',
  alarme: 'alarme' as const,
  origem: { tipo: 'guarita_alerta' as const, id: 7 },
};

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
}

beforeAll(() => Logger.overrideLogger(false));
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] });
  jest.setSystemTime(em(0));
});
afterEach(() => jest.useRealTimers());

describe('bancada em memória: alarme de plantão ponta a ponta', () => {
  it('1 responsável (Android): toca, "todos" no mesmo, e-mail uma vez, esgotado com fim; nada de "passou"', async () => {
    const b = bancada({ sindicos: [50], devices: [ANDROID(50)] });
    expect(await b.r.alerta.avisar(panico)).toEqual({ avisados: 1 });
    expect(b.para('tok-50')).toHaveLength(1);
    await b.ate(55);
    expect(b.para('tok-50')).toHaveLength(1); // Android não re-toca
    await b.ate(60);
    expect(b.linha().passo).toBe(PASSO_TODOS);
    expect(b.para('tok-50')).toHaveLength(2); // entrada no "todos"
    expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(1);
    await b.ate(400);
    expect(b.linha().encerrado_motivo).toBe('esgotado');
    expect(b.fins('tok-50')).toEqual(['esgotado']);
    expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(1);
  });

  it('2 responsáveis, o 1º ignora: o 2º toca aos 60 s, o 1º recebe "passou"; o 2º dá Ciente pelo app → o 1º recebe "Beto está cuidando" e o console vê o visto', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [ANDROID(50), IOS(51)] });
    await b.r.alerta.avisar(panico);
    await b.ate(30);
    expect(b.para('tok-51')).toHaveLength(0);
    await b.ate(60);
    expect(b.para('tok-51')).toHaveLength(1);
    expect(b.fins('tok-50')).toEqual(['passou']);
    await b.ate(90);
    expect(b.para('tok-51')).toHaveLength(2); // re-toque do iPhone
    expect(await status(b.r.app.ciente(1, b.user(51)))).toBe(200);
    expect(b.fins('tok-50')).toEqual(['passou', 'ciente']);
    expect(b.tabelas['guarita_Alertas'][0]).toMatchObject({ visto_por: 'Plantão: Beto' });
    const lista = await b.r.guarita.listarAlertas(1, true);
    expect(lista).toHaveLength(0);
    await b.ate(400);
    expect(b.para('tok-51')).toHaveLength(2); // nada toca depois do Ciente
    expect(b.para('tok-50')).toHaveLength(1);
  });

  it('3 responsáveis, ninguém confirma: 0→1→2→todos (3 min) → esgotado aos ~6 min; e-mail uma vez a cada um', async () => {
    const b = bancada({ sindicos: [50, 51, 52], devices: [ANDROID(50), IOS(51), ANDROID(52)] });
    await b.r.alerta.avisar(panico);
    await b.ate(175);
    expect(b.linha().passo).toBe(2);
    await b.ate(180);
    expect(b.linha().passo).toBe(PASSO_TODOS);
    await b.ate(355);
    expect(b.linha().encerrado_em).toBeNull();
    await b.ate(360);
    expect(b.linha().encerrado_motivo).toBe('esgotado');
    expect(b.mail.sendAlertaPlantao.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['ana@x.test', 'beto@x.test', 'caio@x.test']);
    for (const t of ['tok-50', 'tok-51', 'tok-52']) expect(b.fins(t).filter((m: string) => m === 'esgotado')).toHaveLength(1);
    // "passou" só nos individuais (0→1 e 1→2), nunca na entrada do "todos".
    expect(b.fins('tok-50')).toEqual(['passou', 'esgotado']);
    expect(b.fins('tok-51')).toEqual(['passou', 'esgotado']);
    expect(b.fins('tok-52')).toEqual(['esgotado']);
  });

  it('Ciente corrido entre dois (duas réplicas): um 200, o outro 409 com o nome; um só fim por aparelho', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [ANDROID(50), ANDROID(51)], replicas: 2 });
    await b.r.alerta.avisar(panico);
    await b.ate(60);
    const [x, y] = await Promise.all([status(b.replicas[0].app.ciente(1, b.user(50))), status(b.replicas[1].app.ciente(1, b.user(51)))]);
    expect([x, y].sort()).toEqual([200, 409]);
    expect(await status(b.r.app.ciente(1, b.user(50)))).toBe(409);
    expect(b.fins('tok-50').filter((m: string) => m === 'ciente')).toHaveLength(1);
    expect(b.fins('tok-51').filter((m: string) => m === 'ciente')).toHaveLength(1);
    expect(await status(b.r.app.ciente(1, b.user(60)))).toBe(403);
  });

  it('Não posso: o 1º recusa → o 2º toca na hora; no "todos" o 1º não toca; GET mostra sou_alvo_agora certo', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [IOS(50), IOS(51)] });
    await b.r.alerta.avisar(panico);
    expect((await b.r.app.detalhe(1, b.user(50))).sou_alvo_agora).toBe(true);
    expect(await status(b.r.app.naoPosso(1, b.user(51)))).toBe(409);
    expect(await status(b.r.app.naoPosso(1, b.user(50)))).toBe(200);
    expect(b.linha().passo).toBe(1);
    expect(b.para('tok-51')).toHaveLength(1);
    expect(b.fins('tok-50')).toEqual([]);
    expect((await b.r.app.detalhe(1, b.user(50))).sou_alvo_agora).toBe(false);
    await b.ate(60);
    expect(b.linha().passo).toBe(PASSO_TODOS);
    const antes = b.para('tok-50').length;
    await b.ate(200);
    expect(b.para('tok-50')).toHaveLength(antes);
    expect(b.para('tok-51').length).toBeGreaterThanOrEqual(3);
  });

  it('porta violada piscando 20x em 2 min: 1 alarme, as repetições contadas; o app antigo recebe 1 aviso só', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [ANDROID(50)] });
    const porta = { ...panico, chave: 'alarme:porta_violada:device:3', titulo: 'Porta violada', corpo: 'Porta violada no Portão 1' };
    for (let i = 0; i < 20; i++) {
      await b.ate(i * 6);
      await b.r.alerta.avisar({ ...porta, origem: { tipo: 'guarita_alerta', id: 100 + i } });
    }
    expect(b.tabelas['plantao_Alarmes']).toHaveLength(1);
    expect(b.linha().repeticoes).toBe(19);
    expect(b.notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    expect(b.notifications.sendPushNotification.mock.calls[0][0]).toBe('tok-51');
  });

  it('voz cai e volta: alarme "fora do ar" e depois o fim "voltou ao ar" (cancelado)', async () => {
    const b = bancada({ sindicos: [50], devices: [ANDROID(50)] });
    const voz = { idCondominio: 1, chave: 'voz_fora', alarme: 'voz_fora' as const, titulo: 'Portaria virtual fora do ar', corpo: 'A central de voz parou.' };
    expect(await b.r.alerta.avisar(voz, new Date(), 60 * 60_000)).toEqual({ avisados: 1 });
    await b.ate(20);
    await b.r.alarmes.cancelarPorChave(1, 'voz_fora', 'A portaria virtual voltou ao ar.');
    await b.r.alarmes.ociosos();
    expect(b.linha().encerrado_motivo).toBe('cancelado');
    expect(b.para('tok-50', 'fim')[0][2]).toMatchObject({ motivo: 'cancelado', texto: 'A portaria virtual voltou ao ar.' });
    await b.ate(400);
    expect(b.para('tok-50')).toHaveLength(1);
  });

  it('app antigo misturado com novo: o antigo recebe push comum + e-mail na hora; o novo entra na cascata', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [ANDROID(51)] });
    await b.r.alerta.avisar(panico);
    expect(b.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-50']);
    expect(b.mail.sendAlertaPlantao.mock.calls.map((c: any[]) => c[0])).toEqual(['ana@x.test']);
    expect(b.para('tok-51')).toHaveLength(1);
    expect(b.linha().fila).toBe('[51]');
    // A pessoa do app antigo vê o alarme no banner e pode dar Ciente (foi alcançada pelo aviso comum).
    expect((await b.r.app.abertos(undefined, b.user(50))).map((a: any) => a.id)).toEqual([1]);
    expect(await status(b.r.app.ciente(1, b.user(50)))).toBe(200);
    expect(b.fins('tok-51')).toEqual(['ciente']);
  });

  it('Ciente marca vistos TODOS os alertas pendentes do mesmo fato (não os antigos nem de outro aparelho) e avisa a central', async () => {
    const b = bancada({
      sindicos: [50],
      devices: [ANDROID(50)],
      extra: {
        guarita_Alertas: [
          { id: 5, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico de ontem', created_at: new Date(T - 24 * 3600_000) },
          { id: 7, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico no Portão 1', created_at: em(-1) },
          { id: 8, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico no Portão 1', created_at: em(4) },
          { id: 9, id_condominio: 1, id_device: 4, tipo: 'panico', descricao: 'Pânico no Portão 2', created_at: em(4) },
          { id: 10, id_condominio: 1, id_device: 3, tipo: 'porta_violada', descricao: 'Porta violada', created_at: em(4) },
        ],
      },
    });
    await b.r.alerta.avisar(panico);
    await b.ate(10);
    expect(await status(b.r.app.ciente(1, b.user(50)))).toBe(200);
    const visto = (id: number) => b.tabelas['guarita_Alertas'].find((a) => a.id === id)!;
    expect(visto(7)).toMatchObject({ visto_por: 'Plantão: Ana' });
    expect(visto(8)).toMatchObject({ visto_por: 'Plantão: Ana' });
    for (const id of [5, 9, 10]) expect(visto(id).visto_em).toBeNull();
    const emitidos = b.realtime.emitirCentral.mock.calls.filter((c: any[]) => c[0] === 'alerta:visto').map((c: any[]) => c[1].id).sort();
    expect(emitidos).toEqual([7, 8]);
    expect(b.realtime.emitirCentral.mock.calls[0][1]).toMatchObject({ id_condominio: 1, visto_por: 'Plantão: Ana' });
  });

  it('visto num alerta ANTIGO do mesmo aparelho (de antes do alarme) não resolve o alarme de agora', async () => {
    const b = bancada({
      sindicos: [50],
      devices: [IOS(50)],
      extra: {
        guarita_Alertas: [
          { id: 5, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico de ontem', created_at: new Date(T - 24 * 3600_000) },
          { id: 7, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico no Portão 1', created_at: em(-1) },
        ],
      },
    });
    await b.r.alerta.avisar(panico);
    await b.r.guarita.marcarVisto(1, 5, 'Portaria: Zé');
    await b.r.alarmes.ociosos();
    expect(b.linha().encerrado_em).toBeNull();
  });

  it('fila mista com SMTP lento: o alarme toca sem esperar o e-mail do app antigo', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [ANDROID(51)] });
    let soltar!: () => void;
    b.mail.sendAlertaPlantao.mockImplementation(() => new Promise<void>((res) => (soltar = res)));
    const aviso = b.r.alerta.avisar(panico);
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(1); // o e-mail do app antigo está pendurado
    expect(b.para('tok-51')).toHaveLength(1); // e o alarme já tocou
    soltar();
    expect(await aviso).toEqual({ avisados: 1 });
  });

  it('visto no console (Guarita) → resolvido, fim "Visto no console por X" e para de tocar', async () => {
    const b = bancada({ sindicos: [50, 51], devices: [IOS(50), IOS(51)] });
    await b.r.alerta.avisar(panico);
    await b.ate(10);
    await b.r.guarita.marcarVisto(1, 7, 'Portaria: Zé');
    await b.r.alarmes.ociosos();
    expect(b.linha().encerrado_motivo).toBe('resolvido');
    expect(b.para('tok-50', 'fim')[0][2]).toMatchObject({ motivo: 'resolvido', texto: 'Visto no console por Portaria: Zé' });
    await b.ate(400);
    expect(b.para('tok-50')).toHaveLength(1);
    expect(b.para('tok-51')).toHaveLength(0);
  });

  it('visto no console do alerta REPETIDO (o pânico apertado de novo) também para o alarme do mesmo fato', async () => {
    const b = bancada({
      sindicos: [50],
      devices: [IOS(50)],
      extra: {
        guarita_Alertas: [
          { id: 7, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico no Portão 1', created_at: em(-1) },
          { id: 8, id_condominio: 1, id_device: 3, tipo: 'panico', descricao: 'Pânico no Portão 1', created_at: em(4) },
        ],
      },
    });
    await b.r.alerta.avisar(panico);
    await b.ate(5);
    expect(await b.r.alerta.avisar({ ...panico, origem: { tipo: 'guarita_alerta', id: 8 } })).toEqual({ avisados: 0, motivo: 'repetido' });
    // O porteiro vê os dois cartões e dá visto no mais novo.
    await b.r.guarita.marcarVisto(1, 8, 'Portaria: Zé');
    await b.r.alarmes.ociosos();
    expect(b.linha().encerrado_motivo).toBe('resolvido');
  });

  it('emergência sem chamada tocando → todos na hora; com a chamada do responsável tocando → espera e o atendimento vira Ciente automático', async () => {
    const b = bancada({
      sindicos: [50, 51],
      devices: [ANDROID(50), ANDROID(51)],
      extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia', ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(-2), tocou_ids: '[51]' }] },
    });
    const sem = await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:chamada:800', titulo: 'Emergência', corpo: 'SAMU' });
    expect(sem).toBe('tocando');
    expect(b.linha(1).passo).toBe(PASSO_TODOS);
    const com = await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:chamada:900', titulo: 'Emergência', corpo: 'SAMU', origem: { tipo: 'chamada', id: 900 } });
    expect(com).toBe('tocando');
    expect(b.linha(2).passo).toBe(PASSO_ESPERA);
    const tocouAntes = b.notifications.enviarAlarme.mock.calls.filter((c: any[]) => c[2].id === 2).length;
    expect(tocouAntes).toBe(0);
    await b.ate(15);
    Object.assign(b.tabelas['interfone_Chamadas'][0], { estado: 'atendida', atendida_por_tipo: 'morador', atendida_por_id: 51, atendida_por_nome: 'Beto' });
    await b.ate(20);
    expect(b.linha(2)).toMatchObject({ encerrado_motivo: 'ciente', ciente_origem: 'chamada', ciente_nome: 'Beto' });
    expect(b.notifications.enviarAlarme.mock.calls.filter((c: any[]) => c[2].id === 2 && c[2].tipo === 'alarme')).toHaveLength(0);
  });

  it('emergência pela IA (Sou do SAMU) com a chamada na IA: app antigo recebe o aviso comum na hora; o do alarme não recebe o comum e, sem rodada do responsável, toca no "todos" em ~1,5 s (W1, mesmo com a IA já confirmada pelo push comum)', async () => {
    const b = bancada({
      sindicos: [50, 51],
      devices: [ANDROID(51)],
      extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia' }] },
    });
    b.notifications.sendPushNotification.mockResolvedValue('id');
    const mailIa: any = { sendAlertaPortariaVirtual: jest.fn(async () => undefined) };
    const ia = new InterfoneIaAlertaService(b.prisma, b.notifications, mailIa, undefined, new ResponsaveisService(b.prisma), b.r.alarmes);
    (ia as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const c: any = { id: 900, id_condominio: 1, id_facial: 3, condominio: { nome: 'Boa Vista', central_contratada: 1 }, apartamento: null, facial: { nome: 'Portão' } };
    jest.useRealTimers();
    const r = await ia.alertar(c, { tipo: 'ia_urgente', motivo: 'Sou do SAMU, paciente no bloco A' } as any);
    await ia.aguardarAvisos();
    expect(r).toEqual({ entregue: true });
    expect(b.notifications.sendPushNotification.mock.calls.map((x: any[]) => x[0])).toEqual(['tok-50']);
    expect(b.linha().passo).toBe(PASSO_TODOS);
    expect(b.para('tok-51')).toHaveLength(1);
  });

  describe('W1: emergência da IA com o AlarmePlantaoService real (junção)', () => {
    function comIa(extraChamada: Record<string, unknown> = {}) {
      const b = bancada({
        sindicos: [51],
        devices: [ANDROID(51)],
        extra: { interfone_Chamadas: [{ id: 900, id_condominio: 1, estado: 'ia', tocou_ids: '[]', ...extraChamada }] },
      });
      const ia = new InterfoneIaAlertaService(b.prisma, b.notifications, { sendAlertaPortariaVirtual: jest.fn(async () => undefined) } as any, undefined, new ResponsaveisService(b.prisma), b.r.alarmes);
      (ia as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
      const c: any = { id: 900, id_condominio: 1, id_facial: 3, condominio: { nome: 'Boa Vista', central_contratada: 1 }, apartamento: null, facial: { nome: 'Portão' } };
      const alertar = () => ia.alertar(c, { tipo: 'ia_urgente', motivo: 'Sou do SAMU' } as any);
      return { b, ia, alertar, chamada: () => b.tabelas['interfone_Chamadas'][0] };
    }

    it('sem rodada do responsável e todos com o alarme: o alarme entra no "todos" dentro do prazo e a IA ouve "entregue"', async () => {
      jest.useRealTimers();
      const { b, ia, alertar } = comIa();
      const t0 = Date.now();
      const r = await alertar();
      const ms = Date.now() - t0;
      await ia.aguardarAvisos();
      expect(r).toEqual({ entregue: true });
      expect(ms).toBeLessThan(3000);
      expect(b.linha().passo).toBe(PASSO_TODOS);
      expect(b.para('tok-51')).toHaveLength(1);
    });

    it('rodada do responsável começa aos 0,5 s e toca aos 0,8 s: "entregue", o alarme segue em espera e não toca', async () => {
      jest.useRealTimers();
      const { b, ia, alertar, chamada } = comIa();
      setTimeout(() => Object.assign(chamada(), { ia_responsavel_motivo: 'emergencia', ia_chamando_em: new Date() }), 500);
      setTimeout(() => Object.assign(chamada(), { tocou_ids: '[51]' }), 800);
      const r = await alertar();
      await ia.aguardarAvisos();
      expect(r).toEqual({ entregue: true });
      expect(b.linha().passo).toBe(PASSO_ESPERA);
      expect(b.notifications.enviarAlarme).not.toHaveBeenCalled();
    });

    it('rodada começada que não tocou ninguém não segura a espera: "todos" até ~10 s', async () => {
      const { b } = comIa({ ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(1) });
      jest.setSystemTime(em(1));
      await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:chamada:900', titulo: 'Emergência', corpo: 'SAMU', origem: { tipo: 'chamada', id: 900 } });
      expect(b.linha().passo).toBe(PASSO_ESPERA);
      await b.ate(10);
      expect(b.linha().passo).toBe(PASSO_TODOS);
      expect(b.para('tok-51')).toHaveLength(1);
    });

    it('rodada que tocou alguém segura a espera até a janela do toque (+5 s)', async () => {
      const { b } = comIa({ ia_responsavel_motivo: 'emergencia', ia_chamando_em: em(0), tocou_ids: '[51]' });
      await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:chamada:900', titulo: 'Emergência', corpo: 'SAMU', origem: { tipo: 'chamada', id: 900 } });
      await b.ate(30);
      expect(b.linha().passo).toBe(PASSO_ESPERA);
      await b.ate(40);
      expect(b.linha().passo).toBe(PASSO_TODOS);
    });
  });

  describe('W2: aviso comum de quem passou do teto por pessoa', () => {
    const vinteToques = (id_user: number) =>
      Array.from({ length: 20 }, (_, i) => ({ id: 1000 + i, id_alarme: 999, id_user, passo: 0, canal: 'alarme', resultado: 'ok', criado_em: em(-600 + i) }));

    it('SMTP pendurado não trava o laço: a rodada termina, o Toque fica "teto" e o aviso comum sai em segundo plano', async () => {
      const b = bancada({ sindicos: [50, 51], devices: [ANDROID(50), ANDROID(51)], extra: { plantao_Alarmes_Toques: vinteToques(51) } });
      b.mail.sendAlertaPlantao.mockImplementation(() => new Promise<void>(() => undefined));
      await b.r.alerta.avisar(panico);
      jest.setSystemTime(em(60));
      const fim = await Promise.race([b.r.alarmes.rodada().then(() => 'terminou'), new Promise((r) => setTimeout(() => r('travou'), 500))]);
      expect(fim).toBe('terminou');
      expect(b.linha().passo).toBe(1);
      expect(b.tabelas['plantao_Alarmes_Toques'].some((t) => t.id_user === 51 && t.resultado === 'teto')).toBe(true);
      expect(b.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-51']);
    });

    it('no "todos" quem passou do teto recebe só o push comum (o e-mail é o do "todos"); o teste só registra o teto', async () => {
      const b = bancada({ sindicos: [51], devices: [ANDROID(51)], extra: { plantao_Alarmes_Toques: vinteToques(51) } });
      await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:x', titulo: 'Emergência', corpo: 'SAMU' });
      await b.r.alarmes.ociosos();
      expect(b.linha().passo).toBe(PASSO_TODOS);
      expect(b.notifications.sendPushNotification).toHaveBeenCalledTimes(1);
      expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(1); // só o do "todos"
      b.notifications.sendPushNotification.mockClear();
      b.mail.sendAlertaPlantao.mockClear();
      expect(await status(b.r.app.teste(b.user(51)))).toBe(200);
      await b.r.alarmes.ociosos();
      expect(b.notifications.sendPushNotification).not.toHaveBeenCalled();
      expect(b.mail.sendAlertaPlantao).not.toHaveBeenCalled();
      expect(b.tabelas['plantao_Alarmes_Toques'].filter((t) => t.id_alarme === 2 && t.resultado === 'teto')).toHaveLength(1);
    });
  });

  it('W3: falha passageira do banco na entrada do "todos" não deixa os Android mudos nem perde o e-mail', async () => {
    const b = bancada({ sindicos: [50, 51, 52], devices: [ANDROID(50), IOS(51), ANDROID(52)] });
    await b.r.alerta.avisar(panico);
    await b.ate(175);
    expect(b.linha().passo).toBe(2);
    const original = b.prisma.users.findMany.getMockImplementation();
    b.prisma.users.findMany.mockImplementationOnce(async () => {
      throw Object.assign(new Error('Timed out fetching a new connection'), { code: 'P2024' });
    });
    await b.ate(180);
    b.prisma.users.findMany.mockImplementation(original);
    expect(b.linha().passo).toBe(PASSO_TODOS);
    await b.ate(200);
    const doTodos = (t: string) => b.para(t).filter((c: any[]) => c[2].passo === PASSO_TODOS);
    expect(doTodos('tok-50')).toHaveLength(1);
    expect(doTodos('tok-52')).toHaveLength(1);
    expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(3);
    await b.ate(400);
    expect(doTodos('tok-50')).toHaveLength(1); // a entrada refeita é uma só
    expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(3);
  });

  describe('W4: menores', () => {
    it('e-mails do "todos" em paralelo: um SMTP pendurado não segura os outros', async () => {
      const b = bancada({ sindicos: [50, 51, 52], devices: [ANDROID(50), ANDROID(51), ANDROID(52)] });
      b.mail.sendAlertaPlantao.mockImplementationOnce(() => new Promise<void>(() => undefined));
      await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:x', titulo: 'Emergência', corpo: 'SAMU' });
      for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
      expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(3);
    });

    it('e-mail do "todos" não sai se o alarme já foi encerrado antes de ele rodar', async () => {
      const b = bancada({ sindicos: [50], devices: [ANDROID(50)] });
      await b.r.alarmes.acionar({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:x', titulo: 'Emergência', corpo: 'SAMU' });
      await b.r.alarmes.ociosos();
      b.mail.sendAlertaPlantao.mockClear();
      const linhaNaHoraDoAgendamento = { ...b.linha() };
      expect(await b.r.alarmes.ciente(1, 50)).toEqual({ ok: true });
      // O e-mail agendado com a linha ainda aberta roda depois do Ciente.
      await (b.r.alarmes as any).emailDoTodos(linhaNaHoraDoAgendamento);
      expect(b.mail.sendAlertaPlantao).not.toHaveBeenCalled();
    });

    it('2ª descrição da emergência 10 s depois chega também ao Android (o reenvio de texto não passa pelo limite de 20 s)', async () => {
      const b = bancada({ sindicos: [50], devices: [ANDROID(50)] });
      const e = { idCondominio: 1, motivo: 'emergencia' as const, chave: 'emergencia:x', titulo: 'Emergência', corpo: 'SAMU' };
      await b.r.alarmes.acionar(e);
      await b.ate(10);
      await b.r.alarmes.acionar({ ...e, corpo: 'SAMU: paciente no bloco B' });
      expect(b.para('tok-50').map((c: any[]) => c[2].corpo)).toEqual(['SAMU', 'SAMU: paciente no bloco B']);
    });
  });

  it('duas réplicas: o mesmo pânico chegando nas duas ao mesmo tempo vira 1 alarme; os ticks das duas não duplicam toque nem e-mail', async () => {
    const b = bancada({ sindicos: [50, 51, 52], devices: [ANDROID(50), IOS(51), ANDROID(52)], replicas: 2 });
    const [x, y] = await Promise.all([b.replicas[0].alerta.avisar(panico), b.replicas[1].alerta.avisar(panico)]);
    expect([x.avisados, y.avisados].sort()).toEqual([0, 1]);
    expect(b.tabelas['plantao_Alarmes']).toHaveLength(1);
    expect(b.para('tok-50')).toHaveLength(1);
    await b.ate(400);
    expect(b.para('tok-51', 'alarme').filter((c: any[]) => c[2].passo === 1)).toHaveLength(2); // entrada + 1 re-toque
    expect(b.para('tok-52', 'alarme').filter((c: any[]) => c[2].passo === 2)).toHaveLength(1);
    expect(b.mail.sendAlertaPlantao).toHaveBeenCalledTimes(3);
    for (const t of ['tok-50', 'tok-51', 'tok-52']) expect(b.fins(t).filter((m: string) => m === 'esgotado')).toHaveLength(1);
  });
});
