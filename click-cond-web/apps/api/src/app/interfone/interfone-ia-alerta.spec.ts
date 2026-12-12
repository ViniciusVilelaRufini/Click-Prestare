import {
  entradaDoAlertaDaIa,
  InterfoneIaAlertaService,
  JANELA_INDISPONIVEL_MS,
  JANELA_REPETIDO_MS,
  LIMITE_ALERTAS_POR_TIPO,
  TETO_ALERTAS_POR_HORA,
} from './interfone-ia-alerta.service';

/**
 * `alertar_sindico` da portaria virtual (a central é operada só pela IA, sem humano): o alerta
 * fica em Guarita_Alertas (console do prédio e central), e o síndico recebe push (urgente e
 * suspeita) e e-mail (urgente e indisponível). Nada aqui pode derrubar a conversa da IA.
 */
type Usuario = { id: number; name: string; email: string | null; fcm_token: string | null; is_sindico: number; conds: number[] };

/** Delegate Prisma falso de `estado_Compartilhado` (o mesmo de estado-interfone.spec): duas instâncias, uma tabela. */
function estadoFalso() {
  const linhas = new Map<string, any>();
  const casa = (l: any, where: any) => {
    if (typeof where.chave === 'string' && l.chave !== where.chave) return false;
    if (typeof where.valor === 'string' && l.valor !== where.valor) return false;
    if (where.expira_em?.lte && !(l.expira_em <= where.expira_em.lte)) return false;
    if (where.expira_em?.gt && !(l.expira_em > where.expira_em.gt)) return false;
    return true;
  };
  return {
    upsert: async ({ where, create, update }: any) => {
      const atual = linhas.get(where.chave);
      linhas.set(where.chave, atual ? { ...atual, ...update } : { ...create });
    },
    findUnique: async ({ where }: any) => linhas.get(where.chave) ?? null,
    create: async ({ data }: any) => {
      if (linhas.has(data.chave)) throw Object.assign(new Error('dup'), { code: 'P2002' });
      linhas.set(data.chave, { ...data });
    },
    deleteMany: async ({ where }: any) => {
      let count = 0;
      for (const l of [...linhas.values()]) if (casa(l, where)) (linhas.delete(l.chave), count++);
      return { count };
    },
    updateMany: async ({ where, data }: any) => {
      let count = 0;
      for (const l of linhas.values()) if (casa(l, where)) (Object.assign(l, data), count++);
      return { count };
    },
  };
}

/**
 * Banco da cascata visto pelo alerta da IA: aparelhos com o alarme (Users_Devices.alarme_versao >= 1),
 * toques do alarme (Plantao_Alarmes_Toques com resultado 'ok') e a chamada (rodada do responsável).
 */
type Cascata = {
  aparelhos?: Array<{ id_user: number; fcm_token: string | null }> | (() => never);
  /** Toques 'ok' do alarme da chave; função = lida a cada consulta (o toque sai durante o prazo). */
  toquesOk?: number | (() => number);
  chamada?: Record<string, unknown> | null;
};

function montar(opcoes: { usuarios?: Usuario[]; alertas?: any[]; semRealtime?: boolean; estado?: any; responsaveis?: any; alarmes?: any; cascata?: Cascata } = {}) {
  const alertas: any[] = opcoes.alertas ?? [];
  const usuarios: Usuario[] = opcoes.usuarios ?? [
    { id: 1, name: 'Síndica Ana', email: 'ana@boavista.test', fcm_token: 'tok-ana', is_sindico: 1, conds: [1] },
    { id: 2, name: 'Síndico Beto', email: 'beto@boavista.test', fcm_token: 'tok-beto', is_sindico: 1, conds: [1, 7] },
    // Síndico de outro condomínio.
    { id: 3, name: 'Síndico Caio', email: 'caio@outro.test', fcm_token: 'tok-caio', is_sindico: 1, conds: [7] },
    // Vínculo antigo de síndico, mas a conta não é mais de síndico.
    { id: 4, name: 'Ex-síndico', email: 'ex@boavista.test', fcm_token: 'tok-ex', is_sindico: 0, conds: [1] },
  ];
  const casaAlerta = (a: any, w: any) =>
    (w.id_condominio === undefined || a.id_condominio === w.id_condominio) &&
    (w.id_device === undefined || a.id_device === w.id_device) &&
    (w.tipo === undefined || (typeof w.tipo === 'string' ? a.tipo === w.tipo : w.tipo.in.includes(a.tipo))) &&
    (!w.created_at?.gte || a.created_at.getTime() >= w.created_at.gte.getTime()) &&
    (!w.dados?.startsWith || String(a.dados ?? '').startsWith(w.dados.startsWith)) &&
    (w.descricao === undefined || a.descricao === w.descricao);
  const prisma: any = {
    ...(opcoes.estado ? { isConnected: true, estado_Compartilhado: opcoes.estado } : {}),
    guarita_Alertas: {
      create: jest.fn(async ({ data }: any) => {
        const linha = { id: alertas.length + 100, created_at: new Date(), visto_em: null, ...data };
        alertas.push(linha);
        return linha;
      }),
      count: jest.fn(async ({ where }: any) => alertas.filter((a) => casaAlerta(a, where)).length),
    },
    users: {
      findMany: jest.fn(async ({ where, select }: any) =>
        usuarios
          .filter((u) => where.id?.in === undefined || where.id.in.includes(u.id))
          .filter((u) => where.is_sindico === undefined || u.is_sindico === where.is_sindico)
          .filter((u) => !where.sindicosCondominios || u.conds.includes(where.sindicosCondominios.some.id_condominio))
          .map((u) => Object.fromEntries(Object.keys(select).map((k) => [k, (u as any)[k]]))),
      ),
    },
  };
  const k = opcoes.cascata ?? {};
  prisma.users_Devices = {
    findMany: jest.fn(async ({ where }: any) => {
      if (typeof k.aparelhos === 'function') k.aparelhos();
      return (k.aparelhos ?? []).filter((d) => where.id_user.in.includes(d.id_user) && where.alarme_versao?.gte === 1);
    }),
  };
  prisma.plantao_Alarmes = { findFirst: jest.fn(async () => (k.toquesOk === undefined ? null : { id: 77 })) };
  prisma.plantao_Alarmes_Toques = {
    count: jest.fn(async () => (typeof k.toquesOk === 'function' ? k.toquesOk() : (k.toquesOk ?? 0))),
  };
  prisma.interfone_Chamadas = { findUnique: jest.fn(async () => k.chamada ?? null) };
  const notifications: any = { sendPushNotification: jest.fn(async () => 'msg-id') };
  const mail: any = { sendAlertaPortariaVirtual: jest.fn(async () => undefined) };
  const realtime: any = opcoes.semRealtime ? undefined : { emitirPortaria: jest.fn(), emitirCentral: jest.fn() };
  const svc = new InterfoneIaAlertaService(prisma, notifications, mail, realtime, opcoes.responsaveis, opcoes.alarmes);
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  (svc as any).logger = logger;
  return { svc, prisma, notifications, mail, realtime, alertas, logger };
}

function chamada(extra: Record<string, unknown> = {}): any {
  return {
    id: 50,
    tipo: 'facial_unidade',
    estado: 'ia',
    id_condominio: 1,
    id_facial: 3,
    id_apartamento: 10,
    condominio: { id: 1, nome: 'Boa Vista', central_contratada: 1, ia_portao_ativa: 1 },
    apartamento: { id: 10, apto: '106', bloco: 'A' },
    facial: { id: 3, nome: 'Portão social', interfone_dtmf: null },
    ...extra,
  };
}

/** alertar() devolve depois do registro; push e e-mail seguem em segundo plano. */
async function alertarEsperando(svc: InterfoneIaAlertaService, c: any, entrada: any) {
  const r = await svc.alertar(c, entrada);
  await svc.aguardarAvisos();
  return r;
}

describe('InterfoneIaAlertaService — alertar_sindico da portaria virtual', () => {
  it('urgente cria alerta, emite alerta:novo, manda push e e-mail aos síndicos', async () => {
    const { svc, alertas, realtime, notifications, mail } = montar();
    const r = await alertarEsperando(svc, chamada(), { motivo: 'Visitante diz que há uma pessoa passando mal', tipo: 'ia_urgente' });
    expect(r).toEqual({ entregue: true });

    const descricao = 'Portaria virtual: Visitante diz que há uma pessoa passando mal — Portão social (Bloco A · Apto 106)';
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ id_condominio: 1, id_device: 3, tipo: 'ia_urgente', descricao });
    expect(JSON.parse(alertas[0].dados)).toEqual({ id_chamada: 50, origem: 'portaria_virtual' });

    const payload = {
      id: alertas[0].id,
      id_condominio: 1,
      condominio: 'Boa Vista',
      tipo: 'ia_urgente',
      descricao,
      created_at: alertas[0].created_at,
      // R-emerg (30/11): a emergência leva a chamada e a marca para o console tocar.
      id_chamada: 50,
      urgente: true,
      tocar: true,
    };
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'alerta:novo', payload);
    expect(realtime.emitirCentral).toHaveBeenCalledWith('alerta:novo', payload);

    const tokens = notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0]).sort();
    expect(tokens).toEqual(['tok-ana', 'tok-beto']);
    const [, titulo, corpo, dados] = notifications.sendPushNotification.mock.calls[0];
    expect(titulo).toBe('Emergência na portaria — Boa Vista');
    expect(corpo).toBe(descricao);
    expect(dados).toEqual({ type: 'portaria_virtual_alerta', id_condominio: '1', id_chamada: '50', tipo: 'ia_urgente' });

    const emails = mail.sendAlertaPortariaVirtual.mock.calls.map((c: any[]) => c[0]).sort();
    expect(emails).toEqual(['ana@boavista.test', 'beto@boavista.test']);
    const ana = mail.sendAlertaPortariaVirtual.mock.calls.find((c: any[]) => c[0] === 'ana@boavista.test');
    expect(ana[1]).toBe('Síndica Ana');
    expect(ana[2]).toBe('Boa Vista');
    expect(ana[3]).toBe(descricao);
    expect(ana[4]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  });

  it('urgente também toca o responsável de emergência (sem repetir síndico) e suspeita não', async () => {
    const usuarios: Usuario[] = [
      { id: 1, name: 'Síndica Ana', email: 'ana@boavista.test', fcm_token: 'tok-ana', is_sindico: 1, conds: [1] },
      { id: 9, name: 'Zé Zelador', email: 'ze@boavista.test', fcm_token: 'tok-ze', is_sindico: 0, conds: [] },
    ];
    const responsaveis = { daHora: jest.fn(async () => [{ idUser: 9, nome: 'Zé', papel: 'zelador' }, { idUser: 1, nome: 'Ana', papel: 'sindico' }]) };
    const u = montar({ usuarios, responsaveis });
    await alertarEsperando(u.svc, chamada(), { motivo: 'Pessoa passando mal', tipo: 'ia_urgente' });
    expect(responsaveis.daHora).toHaveBeenCalledWith(1, 'emergencia', expect.any(Date));
    expect(u.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['tok-ana', 'tok-ze']);
    expect(u.mail.sendAlertaPortariaVirtual.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['ana@boavista.test', 'ze@boavista.test']);

    const s = montar({ usuarios, responsaveis: { daHora: jest.fn(async () => [{ idUser: 9, nome: 'Zé', papel: 'zelador' }]) } });
    await alertarEsperando(s.svc, chamada(), { motivo: 'Gente estranha', tipo: 'ia_suspeita' });
    expect(s.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-ana']);
  });

  /** Ana (1) e Beto (2) são os responsáveis de emergência; `comAlarme` diz quem tem o app com o alarme. */
  const daHoraAnaBeto = () => ({ daHora: jest.fn(async () => [{ idUser: 1, nome: 'Ana', papel: 'sindico' }, { idUser: 2, nome: 'Beto', papel: 'sindico' }]) });
  const aparelhosDe = (...ids: number[]) => ids.map((id) => ({ id_user: id, fcm_token: `alarme-${id}` }));

  it('emergência aciona o alarme (origem = chamada) e quem está na cascata sai do push/e-mail comum', async () => {
    const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1]) };
    const u = montar({ alarmes, responsaveis: daHoraAnaBeto(), cascata: { aparelhos: aparelhosDe(1), toquesOk: 1 } });
    const r = await alertarEsperando(u.svc, chamada(), { motivo: 'Pessoa passando mal', tipo: 'ia_urgente' });
    expect(r).toEqual({ entregue: true });
    expect(alarmes.acionar).toHaveBeenCalledWith(
      expect.objectContaining({ idCondominio: 1, motivo: 'emergencia', chave: 'emergencia:chamada:50', titulo: 'Emergência na portaria', origem: { tipo: 'chamada', id: 50 } }),
      expect.any(Date),
    );
    // Ana (id 1) toca pelo alarme; Beto (app antigo) segue com o push + e-mail de hoje.
    expect(u.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-beto']);
    expect(u.mail.sendAlertaPortariaVirtual.mock.calls.map((c: any[]) => c[0])).toEqual(['beto@boavista.test']);
  });

  it('todos na cascata: entregue pelo toque do alarme, sem aviso comum; alarme falhou ou legado: todos com o aviso de hoje', async () => {
    const todos = montar({
      alarmes: { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1, 2]) },
      responsaveis: daHoraAnaBeto(),
      cascata: { aparelhos: aparelhosDe(1, 2), toquesOk: 2 },
    });
    expect(await alertarEsperando(todos.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(todos.notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(todos.mail.sendAlertaPortariaVirtual).not.toHaveBeenCalled();
    expect(todos.logger.error).not.toHaveBeenCalled();

    const falhou = montar({
      alarmes: { acionar: jest.fn(async () => { throw new Error('banco'); }), filaAberta: jest.fn() },
      responsaveis: daHoraAnaBeto(),
      cascata: { aparelhos: aparelhosDe(1, 2) },
    });
    expect(await alertarEsperando(falhou.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(falhou.notifications.sendPushNotification).toHaveBeenCalledTimes(2);

    const legado = montar({
      alarmes: { acionar: jest.fn(async () => 'legado'), filaAberta: jest.fn() },
      responsaveis: daHoraAnaBeto(),
      cascata: { aparelhos: aparelhosDe(1, 2) },
    });
    await alertarEsperando(legado.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' });
    expect(legado.notifications.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(legado.mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(2);
  });

  it('quem tem o alarme no aparelho mas ficou fora da fila aberta recebe o aviso de hoje depois do acionar (nunca mudo)', async () => {
    const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1]) };
    const u = montar({ alarmes, responsaveis: daHoraAnaBeto(), cascata: { aparelhos: aparelhosDe(1, 2), toquesOk: 1 } });
    await alertarEsperando(u.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' });
    expect(u.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-beto']);
    expect(u.mail.sendAlertaPortariaVirtual.mock.calls.map((c: any[]) => c[0])).toEqual(['beto@boavista.test']);
  });

  it('síndico fora da lista de responsáveis não espera o alarme, mesmo com o app novo', async () => {
    const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1]) };
    const responsaveis = { daHora: jest.fn(async () => [{ idUser: 1, nome: 'Ana', papel: 'sindico' }]) };
    const u = montar({ alarmes, responsaveis, cascata: { aparelhos: aparelhosDe(1, 2), toquesOk: 1 } });
    await alertarEsperando(u.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' });
    expect(u.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-beto']);
  });

  it('consulta dos aparelhos com alarme falhou: todos recebem o aviso de hoje na hora (na dúvida, avisa)', async () => {
    const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1, 2]) };
    const u = montar({ alarmes, responsaveis: daHoraAnaBeto(), cascata: { aparelhos: () => { throw new Error('banco'); }, toquesOk: 1 } });
    expect(await alertarEsperando(u.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(u.notifications.sendPushNotification).toHaveBeenCalledTimes(2);
  });

  describe('E1/E2: a cascata não segura o prazo de 3 s e "entregue" só com entrega real', () => {
    afterEach(() => jest.useRealTimers());

    async function medir<T>(p: Promise<T>, maxMs = 10_000): Promise<{ r: T; ms: number }> {
      let r: T | undefined;
      let pronto = false;
      void p.then((v) => ((r = v), (pronto = true)));
      let ms = 0;
      while (!pronto && ms < maxMs) {
        await jest.advanceTimersByTimeAsync(100);
        ms += 100;
      }
      return { r: r as T, ms };
    }
    /** acionar que só termina em `ms` (e-mails do "todos" um a um, lock de outra réplica). */
    const acionarLento = (ms: number, r = 'tocando') => jest.fn(() => new Promise((ok) => setTimeout(() => ok(r), ms)));

    it('E1: push comum aos de app antigo sai antes do acionar e confirma, com o acionar levando 10 s', async () => {
      jest.useFakeTimers();
      const alarmes = { acionar: acionarLento(10_000), filaAberta: jest.fn(async () => [1]) };
      const u = montar({ alarmes, responsaveis: daHoraAnaBeto(), cascata: { aparelhos: aparelhosDe(1) } });
      const { r, ms } = await medir(u.svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: true });
      expect(ms).toBeLessThan(1000);
      expect(u.notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-beto']);
      // O push comum começou antes do acionar (o acionar vai em segundo plano depois dele).
      expect(u.notifications.sendPushNotification.mock.invocationCallOrder[0]).toBeLessThan(alarmes.acionar.mock.invocationCallOrder[0]);
      await jest.advanceTimersByTimeAsync(10_000);
      await u.svc.aguardarAvisos();
    });

    it('E1: só alarmáveis, acionar lento (e-mails em série), toque do alarme sai em 300 ms → entregue antes de 3 s', async () => {
      jest.useFakeTimers();
      const inicio = Date.now();
      const alarmes = { acionar: acionarLento(8_000), filaAberta: jest.fn(async () => [1, 2]) };
      const u = montar({
        alarmes,
        responsaveis: daHoraAnaBeto(),
        cascata: { aparelhos: aparelhosDe(1, 2), toquesOk: () => (Date.now() - inicio >= 300 ? 1 : 0) },
      });
      const { r, ms } = await medir(u.svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: true });
      expect(ms).toBeLessThan(1500);
      expect(u.logger.error).not.toHaveBeenCalled();
      // Só conta resultado 'ok' do alarme desta chamada (toque, e-mail ou o push comum do teto por pessoa).
      expect(u.prisma.plantao_Alarmes.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id_condominio: 1, chave: 'emergencia:chamada:50' } }));
      expect(u.prisma.plantao_Alarmes_Toques.count).toHaveBeenCalledWith({ where: { id_alarme: 77, resultado: 'ok', canal: { in: ['alarme', 'email', 'push'] } } });
      expect(u.notifications.sendPushNotification).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(8_000);
      await u.svc.aguardarAvisos();
      // Os dois estavam na fila: continuam sem o push comum.
      expect(u.notifications.sendPushNotification).not.toHaveBeenCalled();
    });

    it('E2: alarme "tocando" mas nenhum toque ok nem e-mail (Firebase desligado, SMTP fora) → não entregue + logger.error', async () => {
      jest.useFakeTimers();
      const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1, 2]) };
      const u = montar({ alarmes, responsaveis: daHoraAnaBeto(), cascata: { aparelhos: aparelhosDe(1, 2), toquesOk: 0 } });
      const { r, ms } = await medir(u.svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: false, motivo: 'sem_destino' });
      expect(ms).toBeLessThanOrEqual(3100);
      expect(u.logger.error).toHaveBeenCalledWith(expect.stringContaining('sem aviso confirmado'));
      await u.svc.aguardarAvisos();
    });

    it('E2: na espera (rodada do responsável de emergência já tocou alguém) → entregue sem toque do alarme', async () => {
      jest.useFakeTimers();
      const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1, 2]) };
      const u = montar({
        alarmes,
        responsaveis: daHoraAnaBeto(),
        cascata: {
          aparelhos: aparelhosDe(1, 2),
          toquesOk: 0,
          chamada: { estado: 'ia', ia_responsavel_motivo: 'emergencia', ia_chamando_em: new Date(), tocou_ids: '[1]' },
        },
      });
      const { r, ms } = await medir(u.svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: true });
      expect(ms).toBeLessThan(1000);
      await u.svc.aguardarAvisos();
    });

    it('E2: rodada do responsável sem toque saído (tocou_ids vazio) não conta como entregue', async () => {
      jest.useFakeTimers();
      const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1, 2]) };
      const u = montar({
        alarmes,
        responsaveis: daHoraAnaBeto(),
        cascata: {
          aparelhos: aparelhosDe(1, 2),
          toquesOk: 0,
          chamada: { estado: 'ia', ia_responsavel_motivo: 'emergencia', ia_chamando_em: new Date(), tocou_ids: '[]' },
        },
      });
      const { r } = await medir(u.svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: false, motivo: 'sem_destino' });
      await u.svc.aguardarAvisos();
    });

    it('E2: rodada do responsável de outro motivo, ou tocada há muito tempo, não conta', async () => {
      jest.useFakeTimers();
      for (const extra of [
        { ia_responsavel_motivo: 'condominio', ia_chamando_em: new Date(), tocou_ids: '[1]' },
        { ia_responsavel_motivo: 'emergencia', ia_chamando_em: new Date(Date.now() - 5 * 60_000), tocou_ids: '[1]' },
      ]) {
        const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1, 2]) };
        const u = montar({ alarmes, responsaveis: daHoraAnaBeto(), cascata: { aparelhos: aparelhosDe(1, 2), toquesOk: 0, chamada: { estado: 'ia', ...extra } } });
        const { r } = await medir(u.svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
        expect(r).toEqual({ entregue: false, motivo: 'sem_destino' });
        await u.svc.aguardarAvisos();
      }
    });
  });

  it('suspeita não aciona o alarme', async () => {
    const alarmes = { acionar: jest.fn(async () => 'tocando'), filaAberta: jest.fn(async () => [1]) };
    const u = montar({ alarmes });
    await alertarEsperando(u.svc, chamada(), { motivo: 'Gente estranha', tipo: 'ia_suspeita' });
    expect(alarmes.acionar).not.toHaveBeenCalled();
  });

  it('responsáveis fora do ar não tiram o aviso dos síndicos', async () => {
    const u = montar({ responsaveis: { daHora: jest.fn(async () => { throw new Error('banco'); }) } });
    const r = await alertarEsperando(u.svc, chamada(), { motivo: 'Socorro', tipo: 'ia_urgente' });
    expect(r).toEqual({ entregue: true });
    expect(u.notifications.sendPushNotification).toHaveBeenCalledTimes(2);
  });

  it('suspeita: push sem e-mail', async () => {
    const { svc, alertas, notifications, mail } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 'Pessoa insistiu sem dizer a unidade', tipo: 'ia_suspeita' });
    expect(alertas[0].tipo).toBe('ia_suspeita');
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(notifications.sendPushNotification.mock.calls[0][1]).toBe('Atenção na portaria — Boa Vista');
    expect(mail.sendAlertaPortariaVirtual).not.toHaveBeenCalled();
  });

  it('indisponível: e-mail sem push', async () => {
    const { svc, alertas, notifications, mail } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 'a portaria virtual ficou indisponível', tipo: 'ia_indisponivel' });
    expect(alertas[0].tipo).toBe('ia_indisponivel');
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(2);
  });

  it('3º urgente da mesma chamada é ignorado e devolve entregue false (limite)', async () => {
    const { svc, alertas, notifications, mail } = montar();
    expect(LIMITE_ALERTAS_POR_TIPO).toEqual({ ia_urgente: 2, ia_suspeita: 2 });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'primeiro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'segundo', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'terceiro', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(alertas.map((a) => a.descricao)).toEqual([expect.stringContaining('primeiro'), expect.stringContaining('segundo')]);
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(4);
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(4);
    // Outra chamada tem o seu próprio limite.
    await alertarEsperando(svc, chamada({ id: 51 }), { motivo: 'outra chamada', tipo: 'ia_urgente' });
    expect(alertas).toHaveLength(3);
  });

  it('suspeitas não gastam a cota da emergência: depois de 2 suspeitas, 2 urgentes ainda saem', async () => {
    const { svc, alertas, mail } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 's1', tipo: 'ia_suspeita' });
    await alertarEsperando(svc, chamada(), { motivo: 's2', tipo: 'ia_suspeita' });
    expect(await alertarEsperando(svc, chamada(), { motivo: 's3', tipo: 'ia_suspeita' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'fogo', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'fogo 2', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(alertas.map((a) => a.tipo)).toEqual(['ia_suspeita', 'ia_suspeita', 'ia_urgente', 'ia_urgente']);
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(4);
  });

  it('cota de urgente vale também com os dois primeiros gravados por outra instância', async () => {
    const agora = Date.now();
    const deOutraInstancia = (id: number, tipo: string, idChamada = 50, ha = 60_000) => ({
      id,
      id_condominio: 1,
      id_device: 3,
      tipo,
      descricao: 'Portaria virtual: x',
      dados: JSON.stringify({ id_chamada: idChamada, origem: 'portaria_virtual' }),
      created_at: new Date(agora - ha),
    });
    const { svc, alertas, notifications } = montar({
      alertas: [
        deOutraInstancia(1, 'ia_urgente'),
        deOutraInstancia(2, 'ia_urgente'),
        deOutraInstancia(3, 'ia_suspeita'),
        deOutraInstancia(4, 'ia_urgente', 500),
      ],
    });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'terceiro', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(alertas).toHaveLength(4);
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    // A suspeita de lá não conta para o urgente, e uma suspeita ainda cabe.
    expect(await alertarEsperando(svc, chamada(), { motivo: 'suspeita', tipo: 'ia_suspeita' })).toEqual({ entregue: true });
  });

  it('alertas da chamada com mais de 5 min não contam', async () => {
    const antigo = (id: number) => ({
      id,
      id_condominio: 1,
      id_device: 3,
      tipo: 'ia_urgente',
      descricao: 'Portaria virtual: x',
      dados: JSON.stringify({ id_chamada: 50, origem: 'portaria_virtual' }),
      created_at: new Date(Date.now() - 6 * 60_000),
    });
    const { svc, alertas } = montar({ alertas: [antigo(1), antigo(2)] });
    await alertarEsperando(svc, chamada(), { motivo: 'novo', tipo: 'ia_urgente' });
    expect(alertas).toHaveLength(3);
  });

  it('indisponível no fim sempre chega ao síndico, mesmo com as cotas da IA cheias', async () => {
    const { svc, alertas, mail } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 'primeiro', tipo: 'ia_suspeita' });
    await alertarEsperando(svc, chamada(), { motivo: 'segundo', tipo: 'ia_suspeita' });
    await alertarEsperando(svc, chamada(), { motivo: 'terceiro', tipo: 'ia_urgente' });
    await alertarEsperando(svc, chamada(), { motivo: 'quarto', tipo: 'ia_urgente' });
    await alertarEsperando(svc, chamada(), { motivo: 'a portaria virtual ficou indisponível', tipo: 'ia_indisponivel' });
    expect(alertas.map((a) => a.tipo)).toEqual(['ia_suspeita', 'ia_suspeita', 'ia_urgente', 'ia_urgente', 'ia_indisponivel']);
    // 12/12 (C28): o segundo indisponível do mesmo condomínio na janela fica só no console.
    mail.sendAlertaPortariaVirtual.mockClear();
    expect(await alertarEsperando(svc, chamada({ id: 51 }), { motivo: 'de novo', tipo: 'ia_indisponivel' })).toEqual({
      entregue: false,
      motivo: 'limite',
    });
    expect(mail.sendAlertaPortariaVirtual).not.toHaveBeenCalled();
    expect(alertas.map((a) => a.tipo)).toEqual(['ia_suspeita', 'ia_suspeita', 'ia_urgente', 'ia_urgente', 'ia_indisponivel', 'ia_indisponivel']);
  });

  it('indisponível em série (falha do Bedrock): um e-mail por condomínio na janela; outro condomínio recebe o seu', async () => {
    expect(JANELA_INDISPONIVEL_MS).toBeGreaterThanOrEqual(30 * 60_000);
    const { svc, alertas, mail } = montar({ estado: estadoFalso() });
    for (let i = 0; i < 5; i++) await alertarEsperando(svc, chamada({ id: 60 + i }), { motivo: 'falhou', tipo: 'ia_indisponivel' });
    // Os 5 ficam no console (nada se perde); só o primeiro foi por e-mail aos 2 síndicos.
    expect(alertas.filter((a) => a.tipo === 'ia_indisponivel')).toHaveLength(5);
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(2);
    mail.sendAlertaPortariaVirtual.mockClear();
    await alertarEsperando(svc, chamada({ id: 70, id_condominio: 7, condominio: { id: 7, nome: 'Outro', central_contratada: 1 } }), {
      motivo: 'falhou',
      tipo: 'ia_indisponivel',
    });
    expect(mail.sendAlertaPortariaVirtual.mock.calls.map((c: any[]) => c[0]).sort()).toEqual(['beto@boavista.test', 'caio@outro.test']);
  });

  // 12/12 (C03): quem chama já limitou (teto do plantão) — só o registro no console, sem push, e-mail nem cota.
  it('soConsole: registra no console e emite alerta:novo, sem push nem e-mail', async () => {
    const { svc, alertas, mail, notifications, realtime } = montar({ estado: estadoFalso() });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'teto do plantão', tipo: 'ia_suspeita', soConsole: true })).toEqual({ entregue: true });
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ tipo: 'ia_suspeita' });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'alerta:novo', expect.objectContaining({ tipo: 'ia_suspeita' }));
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(mail.sendAlertaPortariaVirtual).not.toHaveBeenCalled();
  });

  // 12/12 (lente interação): o registro só de console (varredura pelo nome, teto do plantão) não gasta a cota
  // da chamada — o alerta de pessoa bloqueada e o "não sou eu" da mesma chamada ainda saem.
  it('soConsole não conta na cota da chamada: 2 registros só de console e o ia_suspeita normal ainda sai', async () => {
    const { svc, alertas, notifications } = montar({ estado: estadoFalso() });
    for (const motivo of ['varredura pelo nome', 'teto do plantão']) {
      expect(await alertarEsperando(svc, chamada(), { motivo, tipo: 'ia_suspeita', soConsole: true })).toEqual({ entregue: true });
    }
    // Outra réplica (memória zerada): só o banco conta.
    const outra = montar({ estado: estadoFalso(), alertas });
    expect(await alertarEsperando(outra.svc, chamada(), { motivo: 'pessoa bloqueada no portão', tipo: 'ia_suspeita' })).toEqual({ entregue: true });
    expect(outra.notifications.sendPushNotification).toHaveBeenCalled();
    expect(await alertarEsperando(outra.svc, chamada(), { motivo: 'disse que não é ele', tipo: 'ia_suspeita' })).toEqual({ entregue: true });
    expect(alertas).toHaveLength(4);
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    // A cota continua valendo para os alertas normais.
    expect(await alertarEsperando(outra.svc, chamada(), { motivo: 'terceiro alerta', tipo: 'ia_suspeita' })).toEqual({ entregue: false, motivo: 'limite' });
  });

  it('indisponível: estado compartilhado com erro → avisa (na dúvida, o e-mail sai)', async () => {
    const quebrado = {
      ...estadoFalso(),
      findUnique: async () => {
        throw new Error('banco fora');
      },
      create: async () => {
        throw new Error('banco fora');
      },
    };
    const { svc, mail } = montar({ estado: quebrado });
    await alertarEsperando(svc, chamada(), { motivo: 'falhou', tipo: 'ia_indisponivel' });
    await alertarEsperando(svc, chamada({ id: 51 }), { motivo: 'falhou', tipo: 'ia_indisponivel' });
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(4);
  });

  it('emergência: falha do e-mail e do push não lança, e só o console não conta como entregue', async () => {
    const { svc, mail, notifications, alertas, logger } = montar();
    mail.sendAlertaPortariaVirtual.mockRejectedValue(new Error('SMTP fora'));
    notifications.sendPushNotification.mockRejectedValue(new Error('FCM fora'));
    await expect(alertarEsperando(svc, chamada(), { motivo: 'fogo no hall', tipo: 'ia_urgente' })).resolves.toEqual({
      entregue: false,
      motivo: 'sem_destino',
    });
    expect(alertas).toHaveLength(1);
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('emergência'));
  });

  it('suspeita: o registro no console basta para entregue', async () => {
    const { svc, mail, notifications } = montar();
    notifications.sendPushNotification.mockRejectedValue(new Error('FCM fora'));
    expect(await alertarEsperando(svc, chamada(), { motivo: 'estranho', tipo: 'ia_suspeita' })).toEqual({ entregue: true });
    expect(mail.sendAlertaPortariaVirtual).not.toHaveBeenCalled();
  });

  it('emergência: um único e-mail enviado já confirma (push morto)', async () => {
    const { svc, notifications } = montar();
    notifications.sendPushNotification.mockResolvedValue(null);
    expect(await alertarEsperando(svc, chamada(), { motivo: 'fogo', tipo: 'ia_urgente' })).toEqual({ entregue: true });
  });

  it('falha do banco não lança: o push aceito pelo FCM é o que confirma a entrega', async () => {
    const { svc, prisma, notifications, mail, realtime } = montar();
    prisma.guarita_Alertas.create.mockRejectedValue(new Error('banco fora'));
    prisma.guarita_Alertas.count.mockRejectedValue(new Error('banco fora'));
    await expect(alertarEsperando(svc, chamada(), { motivo: 'fogo no hall', tipo: 'ia_urgente' })).resolves.toEqual({ entregue: true });
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(2);
  });

  it('sem registro e sem nenhum envio confirmado → entregue false (sem_destino) e logger.error na emergência', async () => {
    const { svc, prisma, notifications, mail, logger } = montar();
    prisma.guarita_Alertas.create.mockRejectedValue(new Error('banco fora'));
    notifications.sendPushNotification.mockResolvedValue(null); // Firebase desligado
    mail.sendAlertaPortariaVirtual.mockRejectedValue(new Error('SMTP fora'));
    expect(await alertarEsperando(svc, chamada(), { motivo: 'fogo no hall', tipo: 'ia_urgente' })).toEqual({
      entregue: false,
      motivo: 'sem_destino',
    });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('emergência'));
  });

  it('emergência sem síndico alcançável (sem token nem e-mail) → entregue false e logger.error, mesmo com o console avisado', async () => {
    const { svc, logger, alertas } = montar({
      usuarios: [{ id: 1, name: 'Ana', email: null, fcm_token: null, is_sindico: 1, conds: [1] }],
    });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'fogo', tipo: 'ia_urgente' })).toEqual({
      entregue: false,
      motivo: 'sem_destino',
    });
    expect(alertas).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringMatching(/emergência.*nenhum síndico/));
  });

  it('suspeita sem síndico alcançável não é erro (só aviso)', async () => {
    const { svc, logger } = montar({ usuarios: [] });
    await alertarEsperando(svc, chamada(), { motivo: 'estranho', tipo: 'ia_suspeita' });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('nenhum síndico'));
  });

  it('busca de síndicos falhando não lança', async () => {
    const { svc, prisma, alertas, logger } = montar();
    prisma.users.findMany.mockRejectedValue(new Error('banco fora'));
    await expect(alertarEsperando(svc, chamada(), { motivo: 'fogo no hall', tipo: 'ia_urgente' })).resolves.toEqual({
      entregue: false,
      motivo: 'sem_destino',
    });
    expect(alertas).toHaveLength(1);
    expect(logger.error).toHaveBeenCalled();
  });

  describe('prazo da emergência (o serviço de voz espera a rota só 5 s)', () => {
    afterEach(() => jest.useRealTimers());

    /** Resolve `p` e diz em quantos ms (relógio falso) ele resolveu, avançando de 100 em 100. */
    async function medir<T>(p: Promise<T>, maxMs = 10_000): Promise<{ r: T; ms: number }> {
      let r: T | undefined;
      let pronto = false;
      void p.then((v) => ((r = v), (pronto = true)));
      let ms = 0;
      while (!pronto && ms < maxMs) {
        await jest.advanceTimersByTimeAsync(100);
        ms += 100;
      }
      return { r: r as T, ms };
    }

    it('conta desde o início: banco lento (2 s na contagem + 2 s no registro) e síndico sem confirmar → sai em 3 s, não em 7', async () => {
      jest.useFakeTimers();
      const { svc, prisma, notifications, mail, alertas } = montar();
      const lento = <T>(v: T) => new Promise<T>((ok) => setTimeout(() => ok(v), 2000));
      prisma.guarita_Alertas.count.mockImplementation(() => lento(0));
      const criar = prisma.guarita_Alertas.create.getMockImplementation();
      prisma.guarita_Alertas.create.mockImplementation((a: any) => lento(null).then(() => criar(a)));
      notifications.sendPushNotification.mockImplementation(() => new Promise(() => undefined)); // FCM pendurado
      mail.sendAlertaPortariaVirtual.mockImplementation(() => new Promise(() => undefined)); // SMTP pendurado
      const { r, ms } = await medir(svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: false, motivo: 'sem_destino' });
      expect(ms).toBeLessThanOrEqual(3100);
      // O registro no console continua e termina em segundo plano.
      await jest.advanceTimersByTimeAsync(2000);
      expect(alertas).toHaveLength(1);
    });

    it('registro lento não segura a emergência já confirmada pelo push', async () => {
      jest.useFakeTimers();
      const { svc, prisma, alertas } = montar();
      const criar = prisma.guarita_Alertas.create.getMockImplementation();
      prisma.guarita_Alertas.create.mockImplementation(
        (a: any) => new Promise((ok) => setTimeout(() => ok(criar(a)), 4000)),
      );
      const { r, ms } = await medir(svc.alertar(chamada(), { motivo: 'assalto', tipo: 'ia_urgente' }));
      expect(r).toEqual({ entregue: true });
      expect(ms).toBeLessThan(1000);
      await jest.advanceTimersByTimeAsync(4000);
      expect(alertas).toHaveLength(1);
    });
  });

  it('busca dos síndicos corre junto com o registro (não espera o banco gravar)', async () => {
    const { svc, prisma } = montar();
    let gravar!: () => void;
    prisma.guarita_Alertas.create.mockImplementation(
      ({ data }: any) => new Promise((ok) => (gravar = () => ok({ id: 1, created_at: new Date(), ...data }))),
    );
    const r = svc.alertar(chamada(), { motivo: 'fogo', tipo: 'ia_urgente' });
    for (let i = 0; i < 5; i++) await new Promise((ok) => setImmediate(ok));
    expect(prisma.users.findMany).toHaveBeenCalled();
    gravar();
    await expect(r).resolves.toEqual({ entregue: true });
    await svc.aguardarAvisos();
  });

  it('síndico de outro condomínio não recebe', async () => {
    const { svc, prisma, notifications, mail } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 'assalto em andamento', tipo: 'ia_urgente' });
    expect(prisma.users.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { is_sindico: 1, sindicosCondominios: { some: { id_condominio: 1 } } } }),
    );
    const tokens = notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0]);
    const emails = mail.sendAlertaPortariaVirtual.mock.calls.map((c: any[]) => c[0]);
    expect(tokens).not.toContain('tok-caio');
    expect(emails).not.toContain('caio@outro.test');
    // Conta que deixou de ser síndico também não.
    expect(tokens).not.toContain('tok-ex');
    expect(emails).not.toContain('ex@boavista.test');
  });

  it('síndico sem token não recebe push, sem e-mail não recebe e-mail; aparelho repetido recebe uma vez', async () => {
    const { svc, notifications, mail } = montar({
      usuarios: [
        { id: 1, name: 'Ana', email: null, fcm_token: 'tok-x', is_sindico: 1, conds: [1] },
        { id: 2, name: 'Beto', email: 'BETO@boavista.test', fcm_token: null, is_sindico: 1, conds: [1] },
        { id: 3, name: 'Beto de novo', email: 'beto@boavista.test', fcm_token: 'tok-x', is_sindico: 1, conds: [1] },
      ],
    });
    await alertarEsperando(svc, chamada(), { motivo: 'fogo', tipo: 'ia_urgente' });
    expect(notifications.sendPushNotification.mock.calls.map((c: any[]) => c[0])).toEqual(['tok-x']);
    expect(mail.sendAlertaPortariaVirtual).toHaveBeenCalledTimes(1);
  });

  it('sem facial: pula o registro, mas o síndico é avisado', async () => {
    const { svc, alertas, realtime, notifications } = montar();
    expect(await alertarEsperando(svc, chamada({ id_facial: null, facial: null }), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({
      entregue: true,
    });
    expect(alertas).toHaveLength(0);
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
    expect(notifications.sendPushNotification.mock.calls[0][2]).toBe('Portaria virtual: socorro (Bloco A · Apto 106)');
  });

  it('revisão 29e I3: emergência da IA numa chamada do 0 (facial_portaria, sem unidade) chega à sala da portaria do condomínio, além da central', async () => {
    const { svc, alertas, realtime } = montar();
    const c = chamada({ tipo: 'facial_portaria', id_apartamento: null, apartamento: null });
    expect(await alertarEsperando(svc, c, { motivo: 'assalto no portão', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(alertas).toHaveLength(1);
    // O mesmo canal e evento que o console usa para os alertas da Guarita.
    expect(realtime.emitirPortaria).toHaveBeenCalledTimes(1);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'alerta:novo', expect.objectContaining({ tipo: 'ia_urgente', id_condominio: 1 }));
    expect(realtime.emitirCentral).toHaveBeenCalledWith('alerta:novo', expect.objectContaining({ tipo: 'ia_urgente' }));
  });

  it('condomínio sem central: alerta:novo só no console do prédio', async () => {
    const { svc, realtime } = montar();
    await alertarEsperando(svc, chamada({ condominio: { id: 1, nome: 'Boa Vista', central_contratada: 0 } }), {
      motivo: 'socorro',
      tipo: 'ia_urgente',
    });
    expect(realtime.emitirPortaria).toHaveBeenCalledTimes(1);
    expect(realtime.emitirCentral).not.toHaveBeenCalled();
  });

  it('sem unidade: descrição sem parênteses; motivo vazio vira o padrão do tipo; descrição cabe em 255', async () => {
    const { svc, alertas } = montar();
    await alertarEsperando(svc, chamada({ id_apartamento: null, apartamento: null }), { motivo: '  ', tipo: 'ia_urgente' });
    expect(alertas[0].descricao).toBe('Portaria virtual: emergência relatada no portão — Portão social');

    await alertarEsperando(svc, chamada({ id: 51 }), { motivo: 'x'.repeat(400), tipo: 'ia_suspeita' });
    const longa = alertas[1].descricao as string;
    expect(longa.length).toBeLessThanOrEqual(255);
    expect(longa.startsWith('Portaria virtual: xxx')).toBe(true);
    expect(longa.endsWith('… — Portão social (Bloco A · Apto 106)')).toBe(true);
  });

  it('quebras de linha e controle no motivo viram espaço', async () => {
    const { svc, alertas } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 'linha 1\n\tlinha\u0000 2', tipo: 'ia_suspeita' });
    expect(alertas[0].descricao).toBe('Portaria virtual: linha 1 linha 2 — Portão social (Bloco A · Apto 106)');
  });

  it('sem o gateway em tempo real: grava e avisa o síndico sem quebrar', async () => {
    const { svc, alertas, notifications } = montar({ semRealtime: true });
    await alertarEsperando(svc, chamada(), { motivo: 'socorro', tipo: 'ia_urgente' });
    expect(alertas).toHaveLength(1);
    expect(notifications.sendPushNotification).toHaveBeenCalled();
  });

  it('tipo desconhecido é ignorado', async () => {
    const { svc, alertas, notifications } = montar();
    expect(await alertarEsperando(svc, chamada(), { motivo: 'x', tipo: 'panico' as any })).toEqual({ entregue: false, motivo: 'tipo_invalido' });
    expect(alertas).toHaveLength(0);
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
  });
});

describe('auditoria 01/12 B14: máscara do motivo, teto por hora e alerta repetido', () => {
  it('CPF no motivo sai mascarado no console, no push e no e-mail; o telefone de retorno fica', async () => {
    const { svc, alertas, notifications, mail } = montar();
    await alertarEsperando(svc, chamada(), { motivo: 'Assalto, CPF 529.982.247-25 do suspeito, retorno (17) 99660-8148', tipo: 'ia_urgente' });
    const descricao = 'Portaria virtual: Assalto, CPF ***.***.*47-25 do suspeito, retorno (17) 99660-8148 — Portão social (Bloco A · Apto 106)';
    expect(alertas[0].descricao).toBe(descricao);
    expect(notifications.sendPushNotification.mock.calls[0][2]).toBe(descricao);
    expect(mail.sendAlertaPortariaVirtual.mock.calls[0][3]).toBe(descricao);
  });

  it('o primeiro alerta sempre passa', async () => {
    expect(TETO_ALERTAS_POR_HORA.facial.ia_urgente).toBeGreaterThanOrEqual(1);
    expect(TETO_ALERTAS_POR_HORA.condominio.ia_urgente).toBeGreaterThanOrEqual(TETO_ALERTAS_POR_HORA.facial.ia_urgente);
    const { svc, notifications } = montar();
    expect(await alertarEsperando(svc, chamada(), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(notifications.sendPushNotification).toHaveBeenCalled();
  });

  it('teto por facial/hora: passado o teto, o alerta fica só no console (sem push nem e-mail) e a IA ouve limite', async () => {
    const { svc, alertas, notifications, mail, realtime } = montar();
    const teto = TETO_ALERTAS_POR_HORA.facial.ia_urgente;
    for (let i = 0; i < teto; i++) {
      expect(await alertarEsperando(svc, chamada({ id: 60 + i }), { motivo: `trote ${i}`, tipo: 'ia_urgente' })).toEqual({ entregue: true });
    }
    notifications.sendPushNotification.mockClear();
    mail.sendAlertaPortariaVirtual.mockClear();
    realtime.emitirPortaria.mockClear();
    expect(await alertarEsperando(svc, chamada({ id: 99 }), { motivo: 'mais um', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(mail.sendAlertaPortariaVirtual).not.toHaveBeenCalled();
    // Fica registrado (e toca) no console: nada se perde, só não repete no celular do síndico.
    expect(alertas).toHaveLength(teto + 1);
    expect(realtime.emitirPortaria).toHaveBeenCalledTimes(1);
    // Outro facial do mesmo condomínio tem o seu teto.
    const garagem = chamada({ id: 100, id_facial: 4, facial: { id: 4, nome: 'Garagem' } });
    expect(await alertarEsperando(svc, garagem, { motivo: 'fogo', tipo: 'ia_urgente' })).toEqual({ entregue: true });
  });

  it('teto por facial/hora vale entre as instâncias (estado compartilhado); depois de 1 h, libera', async () => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
    try {
      const inicio = new Date('2026-12-01T12:00:00Z').getTime();
      jest.setSystemTime(inicio);
      const estado = estadoFalso();
      const a = montar({ estado });
      const b = montar({ estado });
      const teto = TETO_ALERTAS_POR_HORA.facial.ia_urgente;
      for (let i = 0; i < teto; i++) {
        expect(await alertarEsperando(a.svc, chamada({ id: 60 + i }), { motivo: `trote ${i}`, tipo: 'ia_urgente' })).toEqual({ entregue: true });
      }
      expect(await alertarEsperando(b.svc, chamada({ id: 90 }), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
      expect(b.notifications.sendPushNotification).not.toHaveBeenCalled();

      jest.setSystemTime(inicio + 61 * 60_000);
      expect(await alertarEsperando(b.svc, chamada({ id: 91 }), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it('teto por condomínio/hora: vários portões do mesmo prédio somam; outro condomínio não é afetado', async () => {
    const { svc, notifications } = montar();
    const teto = TETO_ALERTAS_POR_HORA.condominio.ia_urgente;
    // Um por portão: nenhum chega ao próprio teto.
    for (let i = 0; i < teto; i++) {
      const c = chamada({ id: 200 + i, id_facial: 10 + i, facial: { id: 10 + i, nome: `Portão ${i}` } });
      expect(await alertarEsperando(svc, c, { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    }
    notifications.sendPushNotification.mockClear();
    expect(await alertarEsperando(svc, chamada({ id: 300 }), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(await alertarEsperando(svc, chamada({ id: 301, id_condominio: 7 }), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
  });

  it('suspeitas não gastam o teto por hora da emergência', async () => {
    const { svc } = montar();
    const teto = TETO_ALERTAS_POR_HORA.facial.ia_suspeita;
    for (let i = 0; i < teto; i++) {
      expect(await alertarEsperando(svc, chamada({ id: 400 + i }), { motivo: `estranho ${i}`, tipo: 'ia_suspeita' })).toEqual({ entregue: true });
    }
    expect(await alertarEsperando(svc, chamada({ id: 450 }), { motivo: 'outro', tipo: 'ia_suspeita' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(await alertarEsperando(svc, chamada({ id: 450 }), { motivo: 'fogo', tipo: 'ia_urgente' })).toEqual({ entregue: true });
  });

  it('alerta igual do mesmo portão em pouco tempo (outra chamada, outra instância) não sai de novo; depois do intervalo, sai', async () => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
    try {
      const inicio = new Date('2026-12-01T12:00:00Z').getTime();
      jest.setSystemTime(inicio);
      const estado = estadoFalso();
      const a = montar({ estado });
      const b = montar({ estado });
      expect(await alertarEsperando(a.svc, chamada({ id: 80 }), { motivo: 'Socorro, assalto!', tipo: 'ia_urgente' })).toEqual({ entregue: true });
      expect(await alertarEsperando(b.svc, chamada({ id: 81 }), { motivo: 'socorro,   ASSALTO!', tipo: 'ia_urgente' })).toEqual({
        entregue: false,
        motivo: 'limite',
      });
      expect(b.notifications.sendPushNotification).not.toHaveBeenCalled();
      expect(b.alertas).toHaveLength(0);
      // Motivo diferente passa; outro portão também.
      expect(await alertarEsperando(b.svc, chamada({ id: 82 }), { motivo: 'Fogo no hall', tipo: 'ia_urgente' })).toEqual({ entregue: true });
      const garagem = chamada({ id: 83, id_facial: 4, facial: { id: 4, nome: 'Portão social' } });
      expect(await alertarEsperando(b.svc, garagem, { motivo: 'Socorro, assalto!', tipo: 'ia_urgente' })).toEqual({ entregue: true });

      jest.setSystemTime(inicio + JANELA_REPETIDO_MS + 1000);
      expect(await alertarEsperando(b.svc, chamada({ id: 84 }), { motivo: 'Socorro, assalto!', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it('o alerta repetido não gasta a cota da chamada', async () => {
    const { svc } = montar();
    expect(await alertarEsperando(svc, chamada(), { motivo: 'assalto', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'assalto', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(await alertarEsperando(svc, chamada(), { motivo: 'agora atiraram', tipo: 'ia_urgente' })).toEqual({ entregue: true });
  });

  it('banco fora: teto e repetição pela memória desta instância, e a emergência ainda chega', async () => {
    const { svc, prisma, notifications } = montar();
    prisma.guarita_Alertas.count.mockRejectedValue(new Error('banco fora'));
    expect(await alertarEsperando(svc, chamada(), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: true });
    expect(await alertarEsperando(svc, chamada({ id: 51 }), { motivo: 'socorro', tipo: 'ia_urgente' })).toEqual({ entregue: false, motivo: 'limite' });
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(2);
  });
});

describe('entradaDoAlertaDaIa — corpo da rota POST ia/alerta', () => {
  it('urgente → ia_urgente; não urgente → ia_suspeita', () => {
    expect(entradaDoAlertaDaIa({ motivo: 'fogo', urgente: true })).toEqual({ motivo: 'fogo', tipo: 'ia_urgente' });
    expect(entradaDoAlertaDaIa({ motivo: 'estranho', urgente: false })).toEqual({ motivo: 'estranho', tipo: 'ia_suspeita' });
  });

  it('corpo inválido → null (a rota responde 400)', () => {
    expect(entradaDoAlertaDaIa(null)).toBeNull();
    expect(entradaDoAlertaDaIa({ motivo: 'fogo' })).toBeNull();
    expect(entradaDoAlertaDaIa({ motivo: 'fogo', urgente: 'sim' })).toBeNull();
    expect(entradaDoAlertaDaIa({ motivo: 3, urgente: true })).toBeNull();
  });

  it('motivo longo não perde o alerta (o serviço corta para caber na descrição)', () => {
    expect(entradaDoAlertaDaIa({ motivo: 'x'.repeat(1000), urgente: true })).toEqual({ motivo: 'x'.repeat(1000), tipo: 'ia_urgente' });
  });

  it('motivo vazio é aceito (o serviço usa o texto padrão do tipo)', () => {
    expect(entradaDoAlertaDaIa({ motivo: '', urgente: true })).toEqual({ motivo: '', tipo: 'ia_urgente' });
  });
});
