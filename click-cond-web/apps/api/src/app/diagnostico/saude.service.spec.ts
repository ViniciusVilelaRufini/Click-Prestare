import { Logger } from '@nestjs/common';
import { SaudeService, MAPA_ITEM, resolverCodigo, PainelSaude, GrupoSaude } from './saude.service';
import { refFoto } from './envios.service';
import { REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';
import { lerConsultaSaude } from './saude.controller';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const MIN = 60_000;
const HORA = 60 * MIN;
const FOTO = 'https://arquivos/moradores/1.jpg';
const FOTO2 = 'https://arquivos/moradores/1-nova.jpg';

/** Avalia o `where` do Prisma nos operadores que o serviço usa. */
export function casa(linha: any, where: any): boolean {
  for (const [k, cond] of Object.entries(where ?? {})) {
    if (k === 'OR') {
      if (!(cond as any[]).some((w) => casa(linha, w))) return false;
      continue;
    }
    if (k === 'NOT') {
      if (casa(linha, cond)) return false;
      continue;
    }
    if (k === 'user' && cond && typeof cond === 'object' && 'is' in (cond as any)) {
      if (!casa(linha.user ?? {}, (cond as any).is)) return false;
      continue;
    }
    if (k === 'AND') {
      if (!(cond as any[]).every((w) => casa(linha, w))) return false;
      continue;
    }
    const v = linha[k];
    if (cond === null) {
      if (v !== null && v !== undefined) return false;
    } else if (cond instanceof Date) {
      if (!(v instanceof Date) || v.getTime() !== cond.getTime()) return false;
    } else if (typeof cond === 'object') {
      const c: any = cond;
      if ('in' in c && !c.in.includes(v)) return false;
      if ('notIn' in c && c.notIn.includes(v)) return false;
      if ('gte' in c && !(v != null && v >= c.gte)) return false;
      if ('lt' in c && !(v != null && v < c.lt)) return false;
      if ('lte' in c && !(v != null && v <= c.lte)) return false;
      if ('not' in c) {
        if (c.not === null ? v === null || v === undefined : v === c.not) return false;
      }
    } else if (v !== cond) {
      return false;
    }
  }
  return true;
}

function projetar(l: any, select: any): any {
  if (!select) return { ...l };
  const o: any = {};
  for (const [k, s] of Object.entries(select)) {
    if (s === true) o[k] = l[k];
    else if (s && typeof s === 'object' && (s as any).select) o[k] = l[k] == null ? null : projetar(l[k], (s as any).select);
  }
  return o;
}

function ordenar(r: any[], orderBy: any): any[] {
  if (!orderBy) return r;
  const chaves: Array<[string, string]> = (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap((o: any) => Object.entries(o)) as any;
  return [...r].sort((x, y) => {
    for (const [k, dir] of chaves) {
      if (x[k] === y[k]) continue;
      return (x[k] < y[k] ? -1 : 1) * (dir === 'desc' ? -1 : 1);
    }
    return 0;
  });
}

export function tabela(linhas: any[]) {
  return {
    linhas,
    findMany: jest.fn(async (a: any = {}) => {
      let r = ordenar(linhas.filter((l) => casa(l, a.where)), a.orderBy);
      if (a.take) r = r.slice(0, a.take);
      return r.map((l) => projetar(l, a.select));
    }),
    findFirst: jest.fn(async (a: any = {}) => {
      const r = ordenar(linhas.filter((l) => casa(l, a.where)), a.orderBy);
      return r[0] ? projetar(r[0], a.select) : null;
    }),
    count: jest.fn(async (a: any = {}) => linhas.filter((l) => casa(l, a.where)).length),
    update: jest.fn(async ({ where, data }: any) => {
      const l = linhas.find((x) => casa(x, where));
      if (!l) throw new Error('não achou');
      Object.assign(l, data);
      return { ...l };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const l of linhas) {
        if (casa(l, where)) {
          Object.assign(l, data);
          count++;
        }
      }
      return { count };
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      let count = 0;
      for (let i = linhas.length - 1; i >= 0; i--) {
        if (casa(linhas[i], where)) {
          linhas.splice(i, 1);
          count++;
        }
      }
      return { count };
    }),
  };
}

export function bancoSaude(d: Partial<Record<string, any[]>> = {}) {
  const t = (n: string) => tabela(d[n] ?? []);
  return {
    saude_Fotos: t('saude_Fotos'),
    saude_Varreduras: t('saude_Varreduras'),
    diagnostico_Envios: t('diagnostico_Envios'),
    moradores: t('moradores'),
    pessoas: t('pessoas'),
    prestadores_servico: t('prestadores_servico'),
    visitantes: t('visitantes'),
    users_Devices: t('users_Devices'),
    facial_Credenciais: t('facial_Credenciais'),
    encomendas: t('encomendas'),
    consentimentos: t('consentimentos'),
    condominios: t('condominios'),
    rostos_Colecao: t('rostos_Colecao'),
    rostos_Achados: t('rostos_Achados'),
    // Transação em lista: roda em ordem (o banco falso não desfaz).
    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
  } as any;
}

export const estadoSuporte = (extra: any = {}) => ({
  condominioAtivo: true,
  agente: { online: true, ultimoPollEm: null, versao: '1', so: null, iniciadoEm: null, eventosPendentes: 0, atualizacao: null, falaSuporte: true },
  aparelhos: [],
  acoesAgente: [],
  ...extra,
});

export const morador = (id: number, extra: any = {}) => ({
  id, nome: `Morador ${id}`, bloco: 'A', apartamento: String(100 + id), id_condominio: 1, id_user: 1000 + id,
  documento: '123.456.789-00', email: `m${id}@x.com`, telefone: '1799999', foto_pessoa: FOTO, face_sync_status: 'synced',
  face_sync_error: null, data_nascimento: new Date('1980-01-01'), created_at: new Date(AGORA.getTime() - 10 * 24 * HORA),
  updated_at: AGORA, user: { login: `m${id}@x.com`, fcm_token: null }, ...extra,
});
const aceite = (idUser: number, aceito = 1, quando = AGORA) =>
  ({ id: idUser, id_user: idUser, tipo: 'biometria', aceito, registrado_em: quando });

function montar(dados: Partial<Record<string, any[]>> = {}, estado: any = estadoSuporte(), colecao?: any) {
  const prisma = bancoSaude({ condominios: [{ id: 1, saude_varredura: 1 }, { id: 2, saude_varredura: 1 }], ...dados });
  const suporte: any = { estado: jest.fn(async () => estado) };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  return { prisma, suporte, auditoria, svc: new SaudeService(prisma, suporte, auditoria, undefined, colecao) };
}

const grupo = (p: PainelSaude, tipo: string): GrupoSaude | undefined => p.grupos.find((g) => g.tipo === tipo);
const ids = (p: PainelSaude, tipo: string) => (grupo(p, tipo)?.itens ?? []).map((i) => i.alvo.id);

describe('SaudeService.levantar', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  const ruim = (tipo: string, id: number, foto = FOTO, extra: any = {}) =>
    ({ id_condominio: 1, pessoa_tipo: tipo, pessoa_id: id, ref: refFoto(foto), hash: 'h', estado: 'ruim', motivo: 'escura', avaliada_em: AGORA, ...extra });

  it('foto_ruim só com ref igual à foto atual (trocou a foto → some)', async () => {
    const { svc } = montar({
      saude_Fotos: [ruim('morador', 1), ruim('morador', 2)],
      moradores: [morador(1), morador(2, { foto_pessoa: FOTO2 })],
      consentimentos: [aceite(1001), aceite(1002)],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'foto_ruim')).toEqual([1]);
    expect(grupo(p, 'foto_ruim')!.itens[0]).toMatchObject({ ficha: 'pessoa', acao: 'conversar', chave: 'foto_ruim:morador:1' });
  });

  it('foto_ruim de terceiros (pessoa, prestador, visitante) com a mesma ref', async () => {
    const { svc } = montar({
      saude_Fotos: [ruim('pessoa', 5), ruim('prestador', 6), ruim('visitante', 7), ruim('pessoa', 8)],
      pessoas: [{ id: 5, nome: 'P', id_condominio: 1, foto_pessoa: FOTO, bloqueado: 0 }, { id: 8, nome: 'Bloq', id_condominio: 1, foto_pessoa: FOTO, bloqueado: 1 }],
      prestadores_servico: [{ id: 6, nome: 'S', id_condominio: 1, foto_pessoa: FOTO, bloqueado: 0 }],
      visitantes: [{ id: 7, nome: 'V', id_condominio: 1, foto_pessoa: FOTO, bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() + HORA) }],
    });
    const p = await svc.levantar(1);
    expect(grupo(p, 'foto_ruim')!.itens.map((i) => `${i.alvo.tipo}:${i.alvo.id}`).sort()).toEqual(['pessoa:5', 'prestador:6', 'visitante:7']);
  });

  it('foto_ruim de visita que já terminou não aparece', async () => {
    const { svc } = montar({
      saude_Fotos: [ruim('visitante', 7)],
      visitantes: [{ id: 7, nome: 'V', id_condominio: 1, foto_pessoa: FOTO, bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() - HORA) }],
    });
    const p = await svc.levantar(1);
    expect(grupo(p, 'foto_ruim')).toBeUndefined();
  });

  it('morador que revogou depois da varredura → some do foto_ruim', async () => {
    const { svc } = montar({
      saude_Fotos: [ruim('morador', 1), ruim('morador', 2), ruim('morador', 3)],
      moradores: [morador(1), morador(2), morador(3, { face_sync_error: REVOGADO_PELO_OPERADOR })],
      consentimentos: [
        aceite(1001),
        aceite(1002, 1, new Date(AGORA.getTime() - 2 * HORA)), aceite(1002, 0, AGORA),
        aceite(1003),
      ],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'foto_ruim')).toEqual([1]);
  });

  it('foto_a_refazer esconde o foto_ruim da mesma pessoa', async () => {
    const { svc } = montar({
      saude_Fotos: [ruim('morador', 1), ruim('morador', 2)],
      moradores: [morador(1), morador(2)],
      consentimentos: [aceite(1001), aceite(1002)],
      diagnostico_Envios: [
        { id_condominio: 1, tipo: 'foto_nova', resultado: 'enviado', alvo_tipo: 'morador', alvo_id: 1, ref: refFoto(FOTO), criado_em: new Date(AGORA.getTime() - 2 * 24 * HORA) },
        // ref antiga (a foto já mudou): não conta
        { id_condominio: 1, tipo: 'foto_nova', resultado: 'enviado', alvo_tipo: 'morador', alvo_id: 2, ref: refFoto('outra'), criado_em: AGORA },
      ],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'foto_a_refazer')).toEqual([1]);
    expect(ids(p, 'foto_ruim')).toEqual([2]);
  });

  it('rosto_pendente só depois de 30 min; rosto_erro aplica regravar', async () => {
    const { svc } = montar({
      moradores: [
        morador(1, { face_sync_status: 'pending', updated_at: new Date(AGORA.getTime() - 31 * MIN) }),
        morador(2, { face_sync_status: 'pending', updated_at: new Date(AGORA.getTime() - 10 * MIN) }),
        morador(3, { face_sync_status: 'error' }),
      ],
      prestadores_servico: [
        { id: 6, nome: 'S', id_condominio: 1, face_sync_status: 'error', bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() - HORA), updated_at: AGORA },
        { id: 7, nome: 'T', id_condominio: 1, face_sync_status: 'error', bloqueado: 0, data_hora_termino: null, updated_at: AGORA },
      ],
      visitantes: [
        { id: 8, nome: 'V', id_condominio: 1, face_sync_status: 'error', bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() + HORA), updated_at: AGORA },
        { id: 9, nome: 'W', id_condominio: 1, face_sync_status: 'error', bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() - HORA), updated_at: AGORA },
      ],
      pessoas: [{ id: 10, nome: 'B', id_condominio: 1, face_sync_status: 'error', bloqueado: 1, updated_at: AGORA }],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'rosto_pendente')).toEqual([1]);
    expect(grupo(p, 'rosto_erro')!.itens.map((i) => `${i.alvo.tipo}:${i.alvo.id}`)).toEqual(['morador:3', 'prestador:7', 'visitante:8']);
    expect(grupo(p, 'rosto_erro')!.itens[0].acao).toBe('aplicar');
  });

  it('aguardando_aceite não inclui quem recusou nem revogado pelo operador', async () => {
    const { svc } = montar({
      moradores: [
        morador(1), // nunca respondeu
        morador(2), // recusou
        morador(3, { face_sync_error: REVOGADO_PELO_OPERADOR }),
        morador(4), // aceitou
        morador(5, { user: { login: '', fcm_token: null } }), // sem conta
      ],
      consentimentos: [aceite(1002, 0), aceite(1004, 1)],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'aguardando_aceite')).toEqual([1]);
  });

  it('contas filtra o login no where e não o lê no select', async () => {
    const { svc, prisma } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
    await svc.levantar(1);
    const chamada = prisma.moradores.findMany.mock.calls.map((c: any) => c[0]).find((a: any) => a.select?.user);
    expect(Object.keys(chamada.select.user.select)).not.toContain('login');
    expect(JSON.stringify(chamada.where)).toContain('login');
  });

  it('sem_app só maior com conta e sem aparelho', async () => {
    const { svc } = montar({
      moradores: [
        morador(1),
        morador(2, { data_nascimento: new Date('2015-01-01') }),
        morador(3, { user: { login: null, fcm_token: null } }),
        morador(4),
        morador(5, { user: { login: 'x', fcm_token: 'tok' } }),
      ],
      users_Devices: [{ id_user: 1004, fcm_token: 'a' }],
      consentimentos: [aceite(1001), aceite(1002), aceite(1003), aceite(1004), aceite(1005)],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'sem_app')).toEqual([1]);
    expect(grupo(p, 'sem_app')!.itens[0].ficha).toBe('app');
  });

  it('listas grandes: total completo e só os 50 primeiros', async () => {
    const muitos = Array.from({ length: 70 }, (_, i) => morador(i + 1));
    const { svc } = montar({ moradores: muitos });
    const p = await svc.levantar(1);
    expect(grupo(p, 'aguardando_aceite')!.total).toBe(70);
    expect(grupo(p, 'aguardando_aceite')!.itens).toHaveLength(50);
  });

  it('relogio e aparelho_offline do estado do suporte; agente offline vira um item só', async () => {
    const aparelhos = [
      { id: 12, nome: 'Portão', ativo: true, online: false, relogioDesvioS: null },
      { id: 13, nome: 'Garagem', ativo: true, online: true, relogioDesvioS: 120 },
      { id: 14, nome: 'Velho', ativo: false, online: false, relogioDesvioS: 500 },
      { id: 15, nome: 'Hall', ativo: true, online: true, relogioDesvioS: 30 },
    ];
    const { svc } = montar({}, estadoSuporte({ aparelhos }));
    const p = await svc.levantar(1);
    expect(grupo(p, 'aparelho_offline')!.itens.map((i) => i.chave)).toEqual(['aparelho_offline:aparelho:12']);
    const rel = grupo(p, 'relogio')!.itens;
    expect(rel.map((i) => i.alvo.id)).toEqual([13]);
    expect(rel[0].acao).toBe('aplicar');
    expect(resolverCodigo(MAPA_ITEM.relogio.sozinha!, rel[0].alvo)).toBe('acertar_relogio:13');
    expect(grupo(p, 'agente_offline')).toBeUndefined();

    const off = montar({}, estadoSuporte({ agente: { online: false, ultimoPollEm: null }, aparelhos }));
    const p2 = await off.svc.levantar(1);
    expect(grupo(p2, 'agente_offline')!.itens).toEqual([expect.objectContaining({ chave: 'agente_offline:portaria:0', ficha: 'aparelhos' })]);
    expect(grupo(p2, 'aparelho_offline')).toBeUndefined();
    expect(grupo(p2, 'relogio')).toBeUndefined();
  });

  it('pin_erro: erro → acao aplicar; conflito → conversar; removida ou visita vencida fica fora', async () => {
    const { svc } = montar({
      facial_Credenciais: [
        { id_condominio: 1, id_pessoa: 40, id_visita: 400, status: 'erro', removido_em: null, atualizado_em: AGORA },
        { id_condominio: 1, id_pessoa: 41, id_visita: 410, status: 'conflito', removido_em: null, atualizado_em: AGORA },
        { id_condominio: 1, id_pessoa: 42, id_visita: 420, status: 'erro', removido_em: AGORA, atualizado_em: AGORA },
        { id_condominio: 1, id_pessoa: 43, id_visita: 430, status: 'erro', removido_em: null, atualizado_em: AGORA },
      ],
      visitantes: [
        { id: 400, nome: 'A', id_condominio: 1, bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() + HORA) },
        { id: 410, nome: 'B', id_condominio: 1, bloqueado: 0, data_hora_termino: null },
        { id: 420, nome: 'C', id_condominio: 1, bloqueado: 0, data_hora_termino: null },
        { id: 430, nome: 'D', id_condominio: 1, bloqueado: 0, data_hora_termino: new Date(AGORA.getTime() - HORA) },
      ],
    });
    const p = await svc.levantar(1);
    const itens = grupo(p, 'pin_erro')!.itens;
    expect(itens.map((i) => [i.alvo.tipo, i.alvo.id, i.acao])).toEqual([['pessoa', 40, 'aplicar'], ['pessoa', 41, 'conversar']]);
    expect(itens[0].ficha).toBe('convite');
  });

  it('encomenda_sem_aviso só Aguardando há mais de 2 h', async () => {
    const velha = new Date(AGORA.getTime() - 3 * HORA);
    const { svc } = montar({
      encomendas: [
        { id: 1, id_condominio: 1, status: 'Aguardando', notificado: 0, created_at: velha, destinatario_bloco: 'A', destinatario_apto: '101' },
        { id: 2, id_condominio: 1, status: 'Aguardando', notificado: null, created_at: velha, destinatario_bloco: null, destinatario_apto: '7' },
        { id: 3, id_condominio: 1, status: 'Aguardando', notificado: 1, created_at: velha, destinatario_apto: '1' },
        { id: 4, id_condominio: 1, status: 'Entregue', notificado: 0, created_at: velha, destinatario_apto: '1' },
        { id: 5, id_condominio: 1, status: 'Aguardando', notificado: 0, created_at: new Date(AGORA.getTime() - HORA), destinatario_apto: '1' },
      ],
    });
    const p = await svc.levantar(1);
    expect(ids(p, 'encomenda_sem_aviso')).toEqual([1, 2]);
    expect(grupo(p, 'encomenda_sem_aviso')!.itens[0]).toMatchObject({ titulo: 'Encomenda para A-101', ficha: 'entrega', alvo: { tipo: 'encomenda', id: 1 } });
  });

  it('grupo que estoura o prazo vem naoVerificado e os outros seguem', async () => {
    const { svc, prisma } = montar({ moradores: [morador(1, { face_sync_status: 'error' })] }, estadoSuporte());
    (svc as any).suporte.estado = jest.fn(() => new Promise(() => undefined));
    prisma.encomendas.findMany.mockRejectedValueOnce(new Error('caiu'));
    const pr = svc.levantar(1);
    await jest.advanceTimersByTimeAsync(4_100);
    const p = await pr;
    for (const t of ['agente_offline', 'aparelho_offline', 'relogio', 'encomenda_sem_aviso']) {
      expect(grupo(p, t)).toMatchObject({ naoVerificado: true, total: 0, itens: [] });
    }
    expect(ids(p, 'rosto_erro')).toEqual([1]);
  });

  it('cache de 60 s (segunda chamada não consulta); semCache consulta de novo', async () => {
    const { svc, prisma } = montar({ moradores: [morador(1)] });
    await svc.levantar(1);
    const n = prisma.moradores.findMany.mock.calls.length;
    await svc.levantar(1);
    expect(prisma.moradores.findMany.mock.calls.length).toBe(n);
    jest.setSystemTime(AGORA.getTime() + 61_000);
    await svc.levantar(1);
    expect(prisma.moradores.findMany.mock.calls.length).toBeGreaterThan(n);
    const m = prisma.moradores.findMany.mock.calls.length;
    await svc.levantar(1, { semCache: true });
    expect(prisma.moradores.findMany.mock.calls.length).toBeGreaterThan(m);
  });

  it('tipos: só o grupo pedido', async () => {
    const { svc, suporte } = montar({ moradores: [morador(1, { face_sync_status: 'error' })] });
    const p = await svc.levantar(1, { semCache: true, tipos: ['rosto_erro'] });
    expect(p.grupos.map((g) => g.tipo)).toEqual(['rosto_erro']);
    expect(suporte.estado).not.toHaveBeenCalled();
  });

  it('outro condomínio nunca aparece', async () => {
    const velha = new Date(AGORA.getTime() - 3 * HORA);
    const { svc, prisma } = montar({
      saude_Fotos: [ruim('morador', 9, FOTO, { id_condominio: 2 })],
      moradores: [morador(9, { id_condominio: 2, face_sync_status: 'error' })],
      consentimentos: [aceite(1009)],
      encomendas: [{ id: 1, id_condominio: 2, status: 'Aguardando', notificado: 0, created_at: velha, destinatario_apto: '1' }],
      facial_Credenciais: [{ id_condominio: 2, id_pessoa: 40, id_visita: 400, status: 'erro', removido_em: null, atualizado_em: AGORA }],
      visitantes: [{ id: 400, nome: 'A', id_condominio: 2, bloqueado: 0, data_hora_termino: null }],
    });
    const p = await svc.levantar(1);
    expect(p.grupos).toEqual([]);
    for (const nome of ['saude_Fotos', 'moradores', 'pessoas', 'prestadores_servico', 'visitantes', 'facial_Credenciais', 'encomendas', 'diagnostico_Envios']) {
      for (const [a] of prisma[nome].findMany.mock.calls) expect(a.where.id_condominio).toBe(1);
    }
  });

  it('JSON sem documento, e-mail, telefone ou foto', async () => {
    const { svc, prisma } = montar({
      saude_Fotos: [ruim('morador', 1)],
      moradores: [morador(1), morador(2, { face_sync_status: 'error' })],
      consentimentos: [aceite(1001)],
    });
    const p = await svc.levantar(1);
    expect(p.grupos.length).toBeGreaterThan(0);
    const json = JSON.stringify(p);
    expect(json).not.toContain('123.456.789-00');
    expect(json).not.toContain('@x.com');
    expect(json).not.toContain('1799999');
    expect(json).not.toContain(FOTO);
    expect(json).not.toMatch(/documento|email|telefone|foto_pessoa/);
    for (const [a] of prisma.moradores.findMany.mock.calls) {
      expect(Object.keys(a.select)).not.toEqual(expect.arrayContaining(['documento']));
      expect(a.select.email).toBeUndefined();
      expect(a.select.telefone).toBeUndefined();
      expect(a.select.documento).toBeUndefined();
    }
  });

  it('ultimaVarreduraEm vem da última passada terminada', async () => {
    const { svc } = montar({
      saude_Varreduras: [
        { id_condominio: 1, iniciada_em: new Date('2026-12-15T04:00:00Z'), terminada_em: new Date('2026-12-15T04:05:00Z') },
        { id_condominio: 1, iniciada_em: new Date('2026-12-16T04:00:00Z'), terminada_em: null },
        { id_condominio: 2, iniciada_em: AGORA, terminada_em: AGORA },
      ],
    });
    const p = await svc.levantar(1);
    expect(p.ultimaVarreduraEm).toBe('2026-12-15T04:05:00.000Z');
  });

  it('resumo: tipo, título e total de cada grupo (naoVerificado junto)', async () => {
    const { svc } = montar({ moradores: [morador(1, { face_sync_status: 'error' })] }, estadoSuporte({ agente: { online: false } }));
    const r = await svc.resumo(1);
    expect(r).toEqual(expect.arrayContaining([
      { tipo: 'rosto_erro', titulo: expect.any(String), total: 1 },
      { tipo: 'agente_offline', titulo: expect.any(String), total: 1 },
    ]));
  });

  it('MAPA_ITEM: foto_a_refazer, aguardando_aceite e agente_offline não contam como voltou', () => {
    expect(MAPA_ITEM.foto_a_refazer.voltou).toBe(false);
    expect(MAPA_ITEM.aguardando_aceite.voltou).toBe(false);
    expect(MAPA_ITEM.agente_offline.voltou).toBe(false);
    expect(MAPA_ITEM.foto_ruim.voltou).toBeUndefined();
    expect(resolverCodigo(MAPA_ITEM.aparelho_offline.codigo, { tipo: 'aparelho', id: 12 })).toBe('online:12');
  });

});

describe('SaudeService: interruptor da varredura (R16)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  const sindico = { id: 9, nome: 'Marta' };
  const fotoRuim = (cond: number, id: number) =>
    ({ id_condominio: cond, pessoa_tipo: 'morador', pessoa_id: id, ref: refFoto(FOTO), estado: 'ruim', avaliada_em: AGORA });

  it('síndico desliga → coluna 0, saude_fotos do condomínio apagada, auditoria CONFIG', async () => {
    const { svc, prisma, auditoria } = montar({ saude_Fotos: [fotoRuim(1, 1), fotoRuim(2, 2)] });
    await expect(svc.definirVarredura(1, false, sindico)).resolves.toEqual({ ligada: false });
    expect(prisma.condominios.linhas.find((c: any) => c.id === 1).saude_varredura).toBe(0);
    expect(prisma.saude_Fotos.linhas.map((l: any) => l.id_condominio)).toEqual([2]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
      id_condominio: 1, acao: 'CONFIG', modulo: 'saude', usuario_nome: 'Marta',
      descricao: 'Síndico desligou a conferência noturna das fotos',
    }));
  });

  it('desligar: transação apaga achados, marca a coleção apagar = 1 e chama apagarColecao; ligar não chama', async () => {
    const rosto = (cond: number, id: number) => ({ id, id_condominio: cond, pessoa_tipo: 'morador', pessoa_id: id, face_id: `f${id}`, ref: 'r', apagar: 0 });
    const achado = (cond: number, id: number) => ({ id, id_condominio: cond, tipo: 'duplicado', par: `p${id}`, estado: 'aberto' });
    const colecao = { apagarColecao: jest.fn(async () => true) };
    const { svc, prisma } = montar(
      { rostos_Colecao: [rosto(1, 1), rosto(2, 2)], rostos_Achados: [achado(1, 1), achado(2, 2)] },
      estadoSuporte(),
      colecao,
    );
    await expect(svc.definirVarredura(1, false, sindico)).resolves.toEqual({ ligada: false });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.rostos_Achados.deleteMany).toHaveBeenCalledWith({ where: { id_condominio: 1 } });
    expect(prisma.rostos_Colecao.updateMany).toHaveBeenCalledWith({ where: { id_condominio: 1 }, data: { apagar: 1 } });
    expect(prisma.rostos_Achados.linhas.map((l: any) => l.id_condominio)).toEqual([2]);
    expect(prisma.rostos_Colecao.linhas.map((l: any) => [l.id_condominio, l.apagar])).toEqual([[1, 1], [2, 0]]);
    expect(colecao.apagarColecao).toHaveBeenCalledWith(1);
    // A transação vem antes da Amazon.
    expect(prisma.$transaction.mock.invocationCallOrder[0]).toBeLessThan(colecao.apagarColecao.mock.invocationCallOrder[0]);

    await expect(svc.definirVarredura(1, true, sindico)).resolves.toEqual({ ligada: true });
    expect(colecao.apagarColecao).toHaveBeenCalledTimes(1);
  });

  it('apagarColecao lançando não derruba o desligar (resposta { ligada: false })', async () => {
    const colecao = { apagarColecao: jest.fn(async () => { throw Object.assign(new Error('x'), { name: 'AccessDeniedException' }); }) };
    const { svc, prisma, auditoria } = montar({}, estadoSuporte(), colecao);
    await expect(svc.definirVarredura(1, false, sindico)).resolves.toEqual({ ligada: false });
    expect(prisma.condominios.linhas.find((c: any) => c.id === 1).saude_varredura).toBe(0);
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('síndico liga → coluna 1, sem apagar nada, auditoria "ligou"', async () => {
    const { svc, prisma, auditoria } = montar({ condominios: [{ id: 1, saude_varredura: 0 }], saude_Fotos: [fotoRuim(2, 2)] });
    await expect(svc.definirVarredura(1, true, sindico)).resolves.toEqual({ ligada: true });
    expect(prisma.condominios.linhas[0].saude_varredura).toBe(1);
    expect(prisma.saude_Fotos.deleteMany).not.toHaveBeenCalled();
    expect(auditoria.registrar.mock.calls[0][0].descricao).toBe('Síndico ligou a conferência noturna das fotos');
  });

  it('mesmo valor → sem update e sem auditoria', async () => {
    const { svc, prisma, auditoria } = montar();
    await expect(svc.definirVarredura(1, true, sindico)).resolves.toEqual({ ligada: true });
    expect(prisma.condominios.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('desligar limpa o cache de 60 s do painel do condomínio', async () => {
    const { svc, prisma } = montar({ saude_Fotos: [fotoRuim(1, 1)], moradores: [morador(1)], consentimentos: [aceite(1001)] });
    expect(ids(await svc.levantar(1), 'foto_ruim')).toEqual([1]);
    await svc.definirVarredura(1, false, sindico);
    const p = await svc.levantar(1);
    expect(grupo(p, 'foto_ruim')).toBeUndefined();
    expect(p.varreduraLigada).toBe(false);
    expect(prisma.condominios.findFirst).toHaveBeenCalled();
  });

  it('painel com varredura desligada: sem foto_ruim e varreduraLigada=false', async () => {
    const { svc, prisma } = montar({
      condominios: [{ id: 1, saude_varredura: 0 }],
      saude_Fotos: [fotoRuim(1, 1)],
      moradores: [morador(1), morador(2, { face_sync_status: 'error' })],
      consentimentos: [aceite(1001)],
    });
    const p = await svc.levantar(1);
    expect(p.varreduraLigada).toBe(false);
    expect(grupo(p, 'foto_ruim')).toBeUndefined();
    expect(ids(p, 'rosto_erro')).toEqual([2]);
    expect(prisma.saude_Fotos.findMany).not.toHaveBeenCalled();
  });

  it('painel com varredura ligada: varreduraLigada=true', async () => {
    const { svc } = montar();
    expect((await svc.levantar(1)).varreduraLigada).toBe(true);
  });

  it('lerVarredura: ligada e última conferência', async () => {
    const { svc } = montar({
      condominios: [{ id: 1, saude_varredura: 0 }],
      saude_Varreduras: [{ id_condominio: 1, iniciada_em: AGORA, terminada_em: new Date('2026-12-15T04:05:00Z') }],
    });
    await expect(svc.lerVarredura(1)).resolves.toEqual({ ligada: false, ultimaVarreduraEm: '2026-12-15T04:05:00.000Z' });
  });
});

describe('SaudeService.consultar (busca, tipo e paginação)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  const PADRAO = { limite: 50, desde: 0 };

  it('sem tipo e sem busca: igual ao levantar (os 50 primeiros)', async () => {
    const muitos = Array.from({ length: 70 }, (_, i) => morador(i + 1));
    const { svc } = montar({ moradores: muitos });
    const antigo = await svc.levantar(1);
    const novo = await svc.consultar(1, PADRAO);
    expect(novo).toEqual(antigo);
    expect(grupo(novo, 'aguardando_aceite')!.itens).toHaveLength(50);
  });

  it('busca por nome: sem maiúsculas nem acentos; só os grupos com item que casa; total filtrado', async () => {
    const { svc } = montar({
      moradores: [
        morador(1, { nome: 'José Antônio', face_sync_status: 'error' }),
        morador(2, { nome: 'Maria Souza' }),
        morador(3, { nome: 'Joséfina Lima' }),
      ],
    });
    const p = await svc.consultar(1, { ...PADRAO, busca: 'JOSE' });
    expect(p.grupos.map((g) => g.tipo)).toEqual(['rosto_erro', 'aguardando_aceite', 'sem_app']);
    expect(ids(p, 'rosto_erro')).toEqual([1]);
    expect(ids(p, 'aguardando_aceite')).toEqual([1, 3]);
    expect(grupo(p, 'aguardando_aceite')!.total).toBe(2);
  });

  it.each(['a106', 'A-106', 'bloco a 106', 'Bloco A-106', ' a 106 '])('busca por unidade (%p) casa com o bloco A, apto 106', async (busca) => {
    const { svc } = montar({ moradores: [morador(6), morador(7), morador(16, { bloco: 'B' })] });
    const p = await svc.consultar(1, { ...PADRAO, busca });
    expect(ids(p, 'aguardando_aceite')).toEqual([6]);
    expect(grupo(p, 'aguardando_aceite')!.total).toBe(1);
  });

  it('busca casa também pelo texto do item', async () => {
    const { svc } = montar({ moradores: [morador(1, { face_sync_status: 'error' }), morador(2)] });
    const p = await svc.consultar(1, { ...PADRAO, busca: 'não aceitou o rosto' });
    expect(p.grupos.map((g) => g.tipo)).toEqual(['rosto_erro']);
  });

  it('busca com menos de 2 letras é ignorada (resposta antiga)', async () => {
    const { svc } = montar({ moradores: [morador(1), morador(2)] });
    const p = await svc.consultar(1, { ...PADRAO, busca: ' x ' });
    expect(ids(p, 'aguardando_aceite')).toEqual([1, 2]);
  });

  it('busca sem resultado: nenhum grupo (e grupo não lido não entra)', async () => {
    const { svc } = montar({ moradores: [morador(1)] });
    const p = await svc.consultar(1, { ...PADRAO, busca: 'ninguem' });
    expect(p.grupos).toEqual([]);
  });

  it('tipo: só esse grupo, com a lista completa paginada por limite e desde', async () => {
    const muitos = Array.from({ length: 70 }, (_, i) => morador(i + 1));
    const { svc } = montar({ moradores: muitos });
    const p = await svc.consultar(1, { tipo: 'aguardando_aceite', limite: 10, desde: 50 });
    expect(p.grupos.map((g) => g.tipo)).toEqual(['aguardando_aceite']);
    expect(grupo(p, 'aguardando_aceite')!.total).toBe(70);
    expect(ids(p, 'aguardando_aceite')).toEqual(Array.from({ length: 10 }, (_, i) => 51 + i));
    const fim = await svc.consultar(1, { tipo: 'aguardando_aceite', limite: 50, desde: 60 });
    expect(ids(fim, 'aguardando_aceite')).toHaveLength(10);
  });

  it('tipo + busca: filtra dentro do grupo', async () => {
    const { svc } = montar({ moradores: [morador(1, { nome: 'Ana' }), morador(2, { nome: 'Ana Paula' }), morador(3, { nome: 'Bia' })] });
    const p = await svc.consultar(1, { ...PADRAO, tipo: 'sem_app', busca: 'ana' });
    expect(p.grupos.map((g) => g.tipo)).toEqual(['sem_app']);
    expect(ids(p, 'sem_app')).toEqual([1, 2]);
  });

  it('tipo e busca usam o cache do painel (não consulta o banco de novo)', async () => {
    const { svc, prisma } = montar({ moradores: [morador(1)] });
    await svc.consultar(1, PADRAO);
    const n = prisma.moradores.findMany.mock.calls.length;
    await svc.consultar(1, { ...PADRAO, tipo: 'aguardando_aceite' });
    await svc.consultar(1, { ...PADRAO, busca: 'morador' });
    expect(prisma.moradores.findMany.mock.calls.length).toBe(n);
  });
});

describe('SaudeService: rosto duplicado e trocado (Entrega C)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  const cad = (tipo: string, id: number, nome: string, extra: any = {}) => ({
    tipo, id, nome, nascimento: null, idUser: null, bloco: null, apartamento: null,
    tipoTexto: tipo === 'morador' ? 'morador' : 'visitante', ...extra,
  });
  const ana = cad('morador', 1, 'Ana Souza', { bloco: 'A', apartamento: '106', idUser: 1001 });
  const carla = cad('pessoa', 9, 'Carla Dias');
  const bia = cad('prestador', 4, 'Bia Reis', { tipoTexto: 'prestador' });
  const dup = (id: number, a: any, b: any, criadoEm = AGORA, semelhanca = 97.31) => ({ id, tipo: 'duplicado', a, b, semelhanca, criadoEm });
  const troc = (id: number, a: any, criadoEm = AGORA, semelhanca = 41.5) => ({ id, tipo: 'trocado', a, b: null, semelhanca, criadoEm });
  const colecaoCom = (achados: any[] | Error) => ({
    achadosValidos: jest.fn(async () => {
      if (achados instanceof Error) throw achados;
      return achados;
    }),
    apagarColecao: jest.fn(async () => true),
  });

  it('achado duplicado válido vira item em rosto_duplicado com os dois nomes/unidades no título e no texto, acao "conversar"', async () => {
    const colecao = colecaoCom([dup(7, ana, carla)]);
    const { svc } = montar({}, estadoSuporte(), colecao);
    const p = await svc.levantar(1);
    expect(colecao.achadosValidos).toHaveBeenCalledWith(1);
    const g = grupo(p, 'rosto_duplicado')!;
    expect(g).toMatchObject({ titulo: 'Possível cadastro duplicado', total: 1 });
    expect(g.itens[0]).toEqual({
      chave: 'rosto_duplicado:morador:1',
      tipo: 'rosto_duplicado',
      titulo: 'Ana Souza — A-106',
      texto: 'O rosto parece o de Carla Dias (visitante). Confira se é a mesma pessoa com dois cadastros.',
      desde: AGORA.toISOString(),
      alvo: { tipo: 'morador', id: 1 },
      ficha: 'pessoa',
      acao: 'conversar',
    });
    // O "b" morador leva nome e unidade.
    const p2 = await montar({}, estadoSuporte(), colecaoCom([dup(8, carla, ana)])).svc.levantar(1);
    expect(grupo(p2, 'rosto_duplicado')!.itens[0]).toMatchObject({
      titulo: 'Carla Dias',
      texto: 'O rosto parece o de Ana Souza — A-106 (morador). Confira se é a mesma pessoa com dois cadastros.',
      alvo: { tipo: 'pessoa', id: 9 },
    });
  });

  it('dois achados do mesmo a → um item, texto termina com " E mais 1."', async () => {
    const antes = new Date(AGORA.getTime() - 3 * HORA);
    const { svc } = montar({}, estadoSuporte(), colecaoCom([dup(7, ana, carla, AGORA), dup(9, ana, bia, antes), dup(10, carla, bia)]));
    const p = await svc.levantar(1);
    const g = grupo(p, 'rosto_duplicado')!;
    expect(g.total).toBe(2);
    const it = g.itens.find((i) => i.chave === 'rosto_duplicado:morador:1')!;
    // O texto fala do mais antigo; desde = criadoEm do mais antigo.
    expect(it.texto).toBe('O rosto parece o de Bia Reis (prestador). Confira se é a mesma pessoa com dois cadastros. E mais 1.');
    expect(it.desde).toBe(antes.toISOString());
  });

  it('achado trocado vira item em rosto_trocado com o texto fixo', async () => {
    const { svc } = montar({ moradores: [morador(5)] }, estadoSuporte(), colecaoCom([troc(3, carla), dup(7, ana, carla)]));
    const p = await svc.levantar(1);
    expect(grupo(p, 'rosto_trocado')).toMatchObject({ titulo: 'Foto do cadastro pode ser de outra pessoa', total: 1 });
    expect(grupo(p, 'rosto_trocado')!.itens[0]).toMatchObject({
      chave: 'rosto_trocado:pessoa:9',
      titulo: 'Carla Dias',
      texto: 'A foto do cadastro não parece a pessoa aprovada no interfone. Confira se a foto é dela.',
      ficha: 'pessoa',
      acao: 'conversar',
    });
    // Ordem: logo depois de foto_a_refazer, antes das pendências dos moradores.
    expect(p.grupos.map((g) => g.tipo)).toEqual(['rosto_duplicado', 'rosto_trocado', 'aguardando_aceite', 'sem_app']);
    expect(MAPA_ITEM.rosto_duplicado).toEqual({ ficha: 'pessoa', codigo: 'rosto_duplicado', voltou: false });
    expect(MAPA_ITEM.rosto_trocado).toEqual({ ficha: 'pessoa', codigo: 'rosto_trocado', voltou: false });
  });

  it('varredura desligada → nenhum dos dois grupos; colecao lançando → grupos naoVerificado', async () => {
    const colecao = colecaoCom([dup(7, ana, carla), troc(3, carla)]);
    const desligada = montar({ condominios: [{ id: 1, saude_varredura: 0 }] }, estadoSuporte(), colecao);
    const p = await desligada.svc.levantar(1);
    expect(grupo(p, 'rosto_duplicado')).toBeUndefined();
    expect(grupo(p, 'rosto_trocado')).toBeUndefined();
    expect(colecao.achadosValidos).not.toHaveBeenCalled();

    const semColecao = await montar({}, estadoSuporte()).svc.levantar(1);
    expect(semColecao.grupos.filter((g) => g.tipo.startsWith('rosto_d') || g.tipo === 'rosto_trocado')).toEqual([]);

    const fora = await montar({}, estadoSuporte(), colecaoCom(new Error('banco'))).svc.levantar(1);
    expect(grupo(fora, 'rosto_duplicado')).toMatchObject({ naoVerificado: true, total: 0 });
    expect(grupo(fora, 'rosto_trocado')).toMatchObject({ naoVerificado: true, total: 0 });
  });

  it('busca "nome do b" acha o item duplicado (casaBusca no texto); consultar({ tipo: "rosto_duplicado" }) aceito pelo controller', async () => {
    const { svc } = montar({ moradores: [morador(5)] }, estadoSuporte(), colecaoCom([dup(7, ana, carla), troc(3, bia)]));
    const p = await svc.consultar(1, { busca: 'carla dias', limite: 50, desde: 0 });
    expect(p.grupos.map((g) => g.tipo)).toEqual(['rosto_duplicado']);
    expect(ids(p, 'rosto_duplicado')).toEqual([1]);

    const q = lerConsultaSaude({ tipo: 'rosto_duplicado' })!;
    expect(q).toMatchObject({ tipo: 'rosto_duplicado', limite: 50, desde: 0 });
    expect(lerConsultaSaude({ tipo: 'rosto_trocado' })!.tipo).toBe('rosto_trocado');
    const t = await svc.consultar(1, q);
    expect(t.grupos.map((g) => g.tipo)).toEqual(['rosto_duplicado']);
    expect(grupo(t, 'rosto_duplicado')!.total).toBe(1);
  });

  it('nunca vai CPF, documento nem semelhança no texto do painel', async () => {
    // Mesmo que a coleção devolvesse o documento por engano, o painel só usa nome e unidade.
    const comDoc = { ...carla, doc: '98765432100' };
    const { svc } = montar({}, estadoSuporte(), colecaoCom([dup(7, { ...ana, doc: '12345678900' }, comDoc), troc(3, comDoc)]));
    const p = await svc.levantar(1);
    const json = JSON.stringify(p);
    expect(grupo(p, 'rosto_duplicado')).toBeDefined();
    for (const proibido of ['12345678900', '98765432100', '"doc"', '97.31', '97%', '41.5', '41%']) expect(json).not.toContain(proibido);
    expect(json).not.toMatch(/\d+(?:[.,]\d+)?\s*%/);
  });
  it('T6 Minor 3: aviso tirado pelo chat (descartarAchado) limpa o cache de 60 s do painel daquele condomínio na hora', async () => {
    let achados: any[] = [dup(7, ana, carla)];
    const ouvintes: Array<(id: number) => void> = [];
    const colecao = {
      achadosValidos: jest.fn(async () => achados),
      apagarColecao: jest.fn(async () => true),
      aoDescartarAchado: jest.fn((fn: (id: number) => void) => ouvintes.push(fn)),
    };
    const { svc } = montar({}, estadoSuporte(), colecao);
    expect(colecao.aoDescartarAchado).toHaveBeenCalledTimes(1);
    expect(grupo(await svc.levantar(1), 'rosto_duplicado')!.total).toBe(1);
    achados = [];
    // Ainda no cache.
    expect(grupo(await svc.levantar(1), 'rosto_duplicado')!.total).toBe(1);
    // Descarte de outro condomínio não mexe neste.
    for (const fn of ouvintes) fn(2);
    expect(grupo(await svc.levantar(1), 'rosto_duplicado')!.total).toBe(1);
    for (const fn of ouvintes) fn(1);
    expect(grupo(await svc.levantar(1), 'rosto_duplicado')).toBeUndefined();
  });
});
