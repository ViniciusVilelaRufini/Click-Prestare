import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ComunicadosService } from './comunicados.service';
import { ComunicadosController } from './comunicados.controller';

/**
 * Painel de leitura, lembrete e destinos disponíveis (Task 5): só staff com a
 * flag `comunicados`; `faltam` = unidades destinatárias sem leitura; leitura de
 * unidade apagada continua em `leram` com o rótulo gravado; lembrete só para
 * as contas das unidades que faltam, no máximo um a cada 24 h.
 */

const H = 60 * 60 * 1000;

function bancoFalso() {
  const db = {
    aptos: [
      { id: 1, bloco: 'A', apto: '101', id_condominio: 1 },
      { id: 2, bloco: 'A', apto: '102', id_condominio: 1 },
      { id: 3, bloco: 'B', apto: '201', id_condominio: 1 },
      { id: 4, bloco: null, apto: '301', id_condominio: 1 },
      { id: 6, bloco: ' b ', apto: '202', id_condominio: 1 },
      { id: 99, bloco: 'Z', apto: '1', id_condominio: 2 },
    ],
    comunicados: [
      { id: 20, id_condominio: 1, titulo: 'Obra no A', alvo: 'blocos', exige_ciencia: 1, lembrete_em: null as Date | null, updated_at: new Date('2026-12-01T00:00:00Z') },
      { id: 21, id_condominio: 1, titulo: 'Só 201', alvo: 'unidades', exige_ciencia: 0, lembrete_em: null as Date | null, updated_at: new Date('2026-12-01T00:00:00Z') },
      { id: 22, id_condominio: 2, titulo: 'Outro condomínio', alvo: 'todos', exige_ciencia: 0, lembrete_em: null as Date | null, updated_at: new Date('2026-12-01T00:00:00Z') },
      // Todas as unidades do recorte foram excluídas (destinos saíram em cascata).
      { id: 23, id_condominio: 1, titulo: 'Órfão', alvo: 'unidades', exige_ciencia: 0, lembrete_em: null as Date | null, updated_at: new Date('2026-12-01T00:00:00Z') },
      { id: 24, id_condominio: 1, titulo: 'Geral', alvo: 'todos', exige_ciencia: 0, lembrete_em: null as Date | null, updated_at: new Date('2026-12-01T00:00:00Z') },
    ] as any[],
    destinos: [
      { id_comunicado: 20, bloco: 'A', id_apto: null },
      { id_comunicado: 21, bloco: null, id_apto: 3 },
    ],
    leituras: [
      // 20 (bloco A): 101 leu e ficou ciente; 102 não leu.
      { id_comunicado: 20, id_user: 41, id_apto: 1, nome_leitor: 'Caio Souza', rotulo_unidade: 'Apto 101 Bloco A', lido_em: new Date('2026-12-01T13:05:00Z'), ciente_em: new Date('2026-12-01T13:06:00Z') },
      // Leitura de unidade fora do recorte (recorte editado): aparece em leram, não conta.
      { id_comunicado: 20, id_user: 44, id_apto: 3, nome_leitor: 'Dora', rotulo_unidade: 'Apto 201 Bloco B', lido_em: new Date('2026-12-02T15:00:00Z'), ciente_em: null },
      // 21: quem leu foi a unidade 5, apagada depois (destino saiu; a leitura fica).
      { id_comunicado: 21, id_user: 60, id_apto: 5, nome_leitor: 'Ex-morador', rotulo_unidade: 'Apto 501 Bloco C', lido_em: new Date('2026-12-03T10:00:00Z'), ciente_em: null },
      // 23: leitura antiga de unidade apagada.
      { id_comunicado: 23, id_user: 61, id_apto: 77, nome_leitor: 'Antigo', rotulo_unidade: 'Apto 9 Bloco Q', lido_em: new Date('2026-12-03T10:00:00Z'), ciente_em: null },
    ] as any[],
    vinculos: [
      { id_apto: 1, id_user: 41 },
      { id_apto: 2, id_user: 42 },
      { id_apto: 2, id_user: 43 },
      { id_apto: 2, id_user: 1 },
      { id_apto: 3, id_user: 44 },
      { id_apto: 99, id_user: 45 },
    ],
    users: [
      { id: 41, notif_comunicados: 1, fcm_token: 't41' },
      { id: 42, notif_comunicados: 1, fcm_token: 't42' },
      { id: 43, notif_comunicados: 1, fcm_token: null },
      // O síndico mora no 102: quem pede o lembrete não recebe.
      { id: 1, notif_comunicados: 1, fcm_token: 't1' },
      { id: 44, notif_comunicados: 1, fcm_token: 't44' },
      { id: 45, notif_comunicados: 1, fcm_token: 't45' },
    ],
  };
  const apto = (id: number) => db.aptos.find((a) => a.id === id);
  const comInclude = (c: any, include: any) => {
    const o: any = { ...c };
    if (include?.destinos) {
      o.destinos = db.destinos.filter((d) => d.id_comunicado === c.id).map(({ bloco, id_apto }) => ({ bloco, id_apto }));
    }
    if (include?.leituras) o.leituras = db.leituras.filter((l) => l.id_comunicado === c.id).map((l) => ({ ...l }));
    return o;
  };
  const casaLembrete = (c: any, w: any) => {
    if (w.lembrete_em !== undefined) return +c.lembrete_em === +w.lembrete_em;
    if (w.OR) {
      return w.OR.some((o: any) =>
        o.lembrete_em === null ? c.lembrete_em == null : c.lembrete_em != null && c.lembrete_em < o.lembrete_em.lt,
      );
    }
    return true;
  };
  const prisma: any = {
    isConnected: true,
    comunicados: {
      findUnique: jest.fn(async (a: any) => {
        const c = db.comunicados.find((x) => x.id === a.where.id);
        return c ? comInclude(c, a.include) : null;
      }),
      findMany: jest.fn(async (a: any) =>
        db.comunicados.filter((c) => c.id_condominio === a.where.id_condominio).map((c) => comInclude(c, a.include)),
      ),
      updateMany: jest.fn(async (a: any) => {
        const alvo = db.comunicados.filter((c) => c.id === a.where.id && casaLembrete(c, a.where));
        // lembrete_em é DateTime(0): o banco guarda sem milissegundos.
        const dados = { ...a.data };
        if (dados.lembrete_em instanceof Date) dados.lembrete_em = new Date(Math.floor(+dados.lembrete_em / 1000) * 1000);
        alvo.forEach((c) => Object.assign(c, dados));
        return { count: alvo.length };
      }),
    },
    apartamentos_Users: { findMany: jest.fn(async () => []) },
    apartamentos: {
      findMany: jest.fn(async (a: any) =>
        db.aptos.filter((x) => x.id_condominio === a.where.id_condominio).map(({ id, bloco, apto: n }) => ({ id, bloco, apto: n })),
      ),
    },
    users: {
      findMany: jest.fn(async (a: any) => {
        const v = a.where.apartamentosUsers.some;
        const ids: number[] | undefined = v.id_apto?.in;
        return db.users
          .filter((u) => u.notif_comunicados === a.where.notif_comunicados && u.fcm_token != null)
          .filter((u) => !a.where.id || u.id !== a.where.id.not)
          .filter((u) =>
            db.vinculos.some(
              (x) =>
                x.id_user === u.id &&
                apto(x.id_apto)?.id_condominio === v.apartamento.id_condominio &&
                (!ids || ids.includes(x.id_apto)),
            ),
          )
          .map((u) => ({ fcm_token: u.fcm_token }));
      }),
    },
  };
  const tenant: any = {
    assertCondominio: jest.fn(async (id: number, u: any) => {
      if (u?.condominioProibido === id) throw new ForbiddenException('Acesso negado.');
    }),
    assertEntidade: jest.fn(async (id: number, u: any) => {
      if (u?.condominioProibido === id) throw new ForbiddenException('Acesso negado.');
    }),
    assertPermissaoFuncionario: jest.fn(async (_id: number, _flag: string, payload: any) => {
      if ((payload?.typeAccess ?? '').toLowerCase() !== 'funcionario') return;
      if (payload.permissoes?.comunicados !== 1) throw new ForbiddenException('Acesso negado: sem permissão.');
    }),
  };
  const notifications = { sendPushNotification: jest.fn(async (): Promise<string | null> => 'msg-id') };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  const service = new ComunicadosService(prisma, auditoria as any, tenant, notifications as any);
  return { service, prisma, db, notifications, tenant, auditoria };
}

/** Deixa o envio em segundo plano do lembrete terminar. */
async function esvaziar() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

const sindico: any = { sub: 1, nome: 'Síndico', typeAccess: 'Sindico', user: { id: 1 } };
const funcComFlag: any = { sub: 7, typeAccess: 'Funcionario', user: { id: 7 }, permissoes: { comunicados: 1 } };
const funcSemFlag: any = { sub: 8, typeAccess: 'Funcionario', user: { id: 8 }, permissoes: { comunicados: 0 } };
const porteiro: any = { sub: 3, nome: 'Porteiro', id_condominio: 1, turno: 'Noite', tipo_sub: 'funcionario_portaria' };
const morador: any = { sub: 41, nome: 'Caio', typeAccess: 'Morador', user: { id: 41 } };

describe('ComunicadosService — permissão do painel, lembrete e destinos', () => {
  const chamadas: Array<[string, (s: ComunicadosService, u: any) => Promise<unknown>]> = [
    ['destinos', (s, u) => s.destinosDisponiveis(1, u)],
    ['leituras', (s, u) => s.leituras(1, 20, u)],
    ['lembrete', (s, u) => s.lembrar(1, 20, u)],
  ];

  it.each(chamadas)('%s: morador, porteiro e funcionário sem a flag → 403', async (_nome, chamar) => {
    for (const u of [morador, porteiro, funcSemFlag]) {
      const { service, notifications } = bancoFalso();
      await expect(chamar(service, u)).rejects.toThrow(ForbiddenException);
      expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    }
  });

  it.each(chamadas)('%s: síndico e funcionário com a flag passam', async (_nome, chamar) => {
    for (const u of [sindico, funcComFlag]) {
      const { service } = bancoFalso();
      await expect(chamar(service, u)).resolves.toBeDefined();
    }
  });

  it('comunicado de outro condomínio (id da URL não bate) → 404 no painel e no lembrete', async () => {
    const { service, notifications, prisma } = bancoFalso();
    await expect(service.leituras(1, 22, sindico)).rejects.toThrow(NotFoundException);
    await expect(service.lembrar(1, 22, sindico)).rejects.toThrow(NotFoundException);
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
    expect(prisma.comunicados.updateMany).not.toHaveBeenCalled();
  });

  it('comunicado de condomínio sem vínculo (tenant recusa) → 403; destinos idem', async () => {
    const { service } = bancoFalso();
    const intruso = { ...sindico, condominioProibido: 2 };
    await expect(service.leituras(2, 22, intruso)).rejects.toThrow(ForbiddenException);
    await expect(service.lembrar(2, 22, intruso)).rejects.toThrow(ForbiddenException);
    await expect(service.destinosDisponiveis(2, intruso)).rejects.toThrow(ForbiddenException);
  });

  it('id inexistente → 404', async () => {
    const { service } = bancoFalso();
    await expect(service.leituras(1, 999, sindico)).rejects.toThrow(NotFoundException);
  });
});

describe('ComunicadosService — painel de leitura', () => {
  it('faltam = destinatárias sem leitura; leram lista todo mundo com data de Brasília', async () => {
    const { service } = bancoFalso();
    const p: any = await service.leituras(1, 20, sindico);
    expect(p).toMatchObject({ unidades_total: 2, unidades_leram: 1, unidades_cientes: 1 });
    expect(p.faltam).toEqual([{ id_apto: 2, unidade: 'Apto 102 Bloco A' }]);
    expect(p.leram).toEqual([
      { id_apto: 3, unidade: 'Apto 201 Bloco B', leitor: 'Dora', lido_em: '02/12/2026 12:00', ciente_em: null },
      { id_apto: 1, unidade: 'Apto 101 Bloco A', leitor: 'Caio Souza', lido_em: '01/12/2026 10:05', ciente_em: '01/12/2026 10:06' },
    ]);
  });

  it('bate com a contagem `leitura` do findOne e do findAll', async () => {
    const { service } = bancoFalso();
    for (const id of [20, 21, 23, 24]) {
      const p: any = await service.leituras(1, id, sindico);
      const det: any = await service.findOne(id, sindico);
      const lista: any[] = await service.findAll(1, sindico);
      const numeros = { unidades_total: p.unidades_total, unidades_leram: p.unidades_leram, unidades_cientes: p.unidades_cientes };
      expect(det.leitura).toEqual(numeros);
      expect(lista.find((c) => c.id === id).leitura).toEqual(numeros);
    }
  });

  it('unidade apagada some de faltam e a leitura antiga continua em leram com o rótulo gravado', async () => {
    const { service } = bancoFalso();
    const p: any = await service.leituras(1, 21, sindico);
    expect(p).toMatchObject({ unidades_total: 1, unidades_leram: 0, unidades_cientes: 0 });
    expect(p.faltam).toEqual([{ id_apto: 3, unidade: 'Apto 201 Bloco B' }]);
    expect(p.leram).toEqual([
      { id_apto: 5, unidade: 'Apto 501 Bloco C', leitor: 'Ex-morador', lido_em: '03/12/2026 07:00', ciente_em: null },
    ]);
  });

  it("'unidades' com todas as unidades excluídas: 0 de 0, sem quebrar", async () => {
    const { service } = bancoFalso();
    const p: any = await service.leituras(1, 23, sindico);
    expect(p).toMatchObject({ unidades_total: 0, unidades_leram: 0, unidades_cientes: 0, faltam: [] });
    expect(p.leram).toHaveLength(1);
    expect(p.leram[0]).toMatchObject({ id_apto: 77, unidade: 'Apto 9 Bloco Q' });
  });

  it("'todos': faltam são todas as unidades do condomínio, ordenadas, rótulo no formato rotuloBloco", async () => {
    const { service } = bancoFalso();
    const p: any = await service.leituras(1, 24, sindico);
    expect(p.unidades_total).toBe(5);
    expect(p.faltam).toEqual([
      { id_apto: 4, unidade: 'Apto 301' },
      { id_apto: 1, unidade: 'Apto 101 Bloco A' },
      { id_apto: 2, unidade: 'Apto 102 Bloco A' },
      { id_apto: 3, unidade: 'Apto 201 Bloco B' },
      { id_apto: 6, unidade: 'Apto 202 Bloco b' },
    ]);
  });
});

describe('ComunicadosService — lembrete', () => {
  afterEach(() => jest.useRealTimers());

  it('avisa só as contas das unidades que faltam, com "Você ainda não leu: <título>", e grava lembrete_em', async () => {
    const { service, db, notifications, auditoria } = bancoFalso();
    const antes = Date.now();
    const r = await service.lembrar(1, 20, sindico);
    // Falta só o 102: 42 recebe; 43 sem token; o síndico (mora no 102) não; 41 (já leu) e 44 (bloco B) não.
    expect(r).toEqual({ enviados: 1 });
    await esvaziar();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    const [token, , corpo, data] = (notifications.sendPushNotification as jest.Mock).mock.calls[0];
    expect(token).toBe('t42');
    expect(corpo).toBe('Você ainda não leu: Obra no A');
    expect(data).toMatchObject({ type: 'comunicado', id: '20', id_condominio: '1' });
    const c = db.comunicados.find((x) => x.id === 20);
    expect(c.lembrete_em).toBeInstanceOf(Date);
    expect(+c.lembrete_em).toBeGreaterThanOrEqual(antes - 1000);
    // Lembrete não conta como edição do comunicado.
    expect(c.updated_at).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('responde sem esperar os pushes (contagem das contas) e audita quando o envio termina', async () => {
    const { service, notifications, auditoria } = bancoFalso();
    let soltar!: (v: string) => void;
    notifications.sendPushNotification.mockImplementation(() => new Promise<string>((r) => (soltar = r)));
    await expect(service.lembrar(1, 20, sindico)).resolves.toEqual({ enviados: 1 });
    await esvaziar();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).not.toHaveBeenCalled();
    soltar('msg-id');
    await esvaziar();
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('segundo lembrete antes de 24 h → 409 sem novo push', async () => {
    const { service, notifications } = bancoFalso();
    await service.lembrar(1, 20, sindico);
    await esvaziar();
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow(ConflictException);
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow('Já foi enviado um lembrete nas últimas 24 horas.');
    await esvaziar();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
  });

  it('dois cliques ao mesmo tempo mandam um lembrete só', async () => {
    const { service, notifications } = bancoFalso();
    const r = await Promise.allSettled([service.lembrar(1, 20, sindico), service.lembrar(1, 20, sindico)]);
    await esvaziar();
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
  });

  it('último lembrete há 23 h → 409; há 25 h → envia de novo', async () => {
    const { service, db, notifications } = bancoFalso();
    const c = db.comunicados.find((x) => x.id === 20);
    c.lembrete_em = new Date(Date.now() - 23 * H);
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow(ConflictException);
    c.lembrete_em = new Date(Date.now() - 25 * H);
    await expect(service.lembrar(1, 20, sindico)).resolves.toEqual({ enviados: 1 });
    await esvaziar();
    expect(notifications.sendPushNotification).toHaveBeenCalledTimes(1);
    expect(+c.lembrete_em).toBeGreaterThan(Date.now() - H);
  });

  it('ninguém faltando → 400 "Todas as unidades já leram." sem push nem gravação', async () => {
    const { service, db, prisma, notifications } = bancoFalso();
    db.leituras.push({ id_comunicado: 20, id_user: 42, id_apto: 2, nome_leitor: 'Ana', rotulo_unidade: 'Apto 102 Bloco A', lido_em: new Date(), ciente_em: null });
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow(BadRequestException);
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow('Todas as unidades já leram.');
    expect(prisma.comunicados.updateMany).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
  });

  it("'unidades' com todas as unidades excluídas (faltam vazio) → o mesmo 400", async () => {
    const { service } = bancoFalso();
    await expect(service.lembrar(1, 23, sindico)).rejects.toThrow('Todas as unidades já leram.');
  });

  it('nenhuma conta das unidades que faltam com app e notificações → 400 e nem reserva', async () => {
    const { service, db, prisma, notifications } = bancoFalso();
    db.users.find((u) => u.id === 42)!.fcm_token = null;
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow(BadRequestException);
    await expect(service.lembrar(1, 20, sindico)).rejects.toThrow(
      'Ninguém para lembrar: as unidades que faltam não têm o app com notificações ligadas.',
    );
    expect(prisma.comunicados.updateMany).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();
  });

  it('nenhum push saiu de fato (FCM devolve null) → reserva desfeita, sem auditoria, outro clique pode tentar', async () => {
    const { service, db, notifications, auditoria } = bancoFalso();
    notifications.sendPushNotification.mockResolvedValue(null);
    await expect(service.lembrar(1, 20, sindico)).resolves.toEqual({ enviados: 1 });
    await esvaziar();
    expect(db.comunicados.find((x) => x.id === 20).lembrete_em).toBeNull();
    expect(auditoria.registrar).not.toHaveBeenCalled();
    notifications.sendPushNotification.mockResolvedValue('msg-id');
    await expect(service.lembrar(1, 20, sindico)).resolves.toEqual({ enviados: 1 });
  });

  it('DateTime(0): agora com milissegundos — o rollback casa com o valor gravado em segundos', async () => {
    jest.useFakeTimers({
      now: new Date('2026-12-20T12:00:00.789Z'),
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    const { service, db, prisma, notifications } = bancoFalso();
    const c = db.comunicados.find((x) => x.id === 20);
    const anterior = new Date('2026-12-18T09:00:00.000Z');
    c.lembrete_em = anterior;
    notifications.sendPushNotification.mockResolvedValue(null);
    await service.lembrar(1, 20, sindico);
    const reserva = prisma.comunicados.updateMany.mock.calls[0][0];
    expect(reserva.data.lembrete_em).toEqual(new Date('2026-12-20T12:00:00.000Z'));
    expect(reserva.where.OR[1].lembrete_em.lt).toEqual(new Date('2026-12-19T12:00:00.000Z'));
    await esvaziar();
    const desfaz = prisma.comunicados.updateMany.mock.calls[1][0];
    expect(desfaz.where.lembrete_em).toEqual(new Date('2026-12-20T12:00:00.000Z'));
    expect(c.lembrete_em).toEqual(anterior);
  });
});

describe('ComunicadosService — destinos disponíveis', () => {
  it('blocos distintos (sem repetir pela forma normalizada) e unidades com rótulo, só do condomínio', async () => {
    const { service } = bancoFalso();
    const d = await service.destinosDisponiveis(1, sindico);
    expect(d.blocos).toEqual(['A', 'B']);
    expect(d.unidades).toEqual([
      { id_apto: 4, rotulo: 'Apto 301', bloco: null },
      { id_apto: 1, rotulo: 'Apto 101 Bloco A', bloco: 'A' },
      { id_apto: 2, rotulo: 'Apto 102 Bloco A', bloco: 'A' },
      { id_apto: 3, rotulo: 'Apto 201 Bloco B', bloco: 'B' },
      { id_apto: 6, rotulo: 'Apto 202 Bloco b', bloco: 'b' },
    ]);
  });
});

describe('ComunicadosController — rotas do painel', () => {
  it("'destinos' é declarada antes de ':id' (senão cai no ParseIntPipe)", () => {
    const nomes = Object.getOwnPropertyNames(ComunicadosController.prototype);
    expect(nomes.indexOf('destinos')).toBeGreaterThan(-1);
    expect(nomes.indexOf('destinos')).toBeLessThan(nomes.indexOf('get'));
  });

  it('repassa idCondominio, id e usuário ao service', async () => {
    const service: any = {
      destinosDisponiveis: jest.fn(async () => ({})),
      leituras: jest.fn(async () => ({})),
      lembrar: jest.fn(async () => ({ enviados: 0 })),
    };
    const ctrl = new ComunicadosController(service);
    await ctrl.destinos(1, sindico);
    await ctrl.painelLeituras(1, 20, sindico);
    await ctrl.lembrete(1, 20, sindico);
    expect(service.destinosDisponiveis).toHaveBeenCalledWith(1, sindico);
    expect(service.leituras).toHaveBeenCalledWith(1, 20, sindico);
    expect(service.lembrar).toHaveBeenCalledWith(1, 20, sindico);
  });
});
