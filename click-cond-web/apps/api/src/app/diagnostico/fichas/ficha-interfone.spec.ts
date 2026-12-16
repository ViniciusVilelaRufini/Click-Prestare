import { Logger } from '@nestjs/common';
import { FichaInterfone } from './ficha-interfone';
import { ContextoFicha, QuemAge } from '../diagnostico.tipos';

const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const porteiro: QuemAge = { tipo: 'porteiro', id: 12, nome: 'João' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const dias = (n: number) => new Date(Date.now() - n * 86_400_000);

interface Dados {
  cond?: any; ids?: number[]; users?: any[]; devices?: any[]; chamadas?: any[]; pedidos?: any[]; monitores?: number;
  porteiro?: boolean; plantao?: any[]; sindicos?: any[]; moradores?: any[]; apartamentos?: any[];
}

function montar(d: Dados = {}) {
  const cond = {
    id: 1, nome: 'Residencial Sol', interfone_contratado: 1, interfone_ativo: 1, interfone_transferir: 1,
    central_contratada: 0, ia_portao_ativa: 0, ...(d.cond ?? {}),
  };
  const apartamentos = d.apartamentos ?? [{ id: 50, bloco: 'A', apto: '106', id_condominio: 1 }, { id: 60, bloco: 'A', apto: '106', id_condominio: 2 }];
  const moradores = d.moradores ?? [
    { id: 10, nome: 'Ana Souza', bloco: 'A', apartamento: '106', id_user: 40, id_condominio: 1 },
    { id: 11, nome: 'Fulano Terceiro', bloco: 'A', apartamento: '106', id_user: 41, id_condominio: 1 },
  ];
  let ids = d.ids ?? [40, 41, 42];
  const users = d.users ?? [
    { id: 40, name: 'Ana Souza', email: 'ana@x.com', fcm_token: 'a', interfone_receber: 1 },
    { id: 41, name: 'Fulano Terceiro', email: 'fulano@x.com', fcm_token: 'b', interfone_receber: 0 },
    { id: 42, name: 'Beltrano Terceiro', email: null, fcm_token: null, interfone_receber: 1 },
  ];
  const devices = d.devices ?? [
    { id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 2, voip_token: null },
    { id_user: 41, fcm_token: 'b', plataforma: 'ios', interfone_versao: 2, voip_token: 'v' },
  ];
  const podem = (lista: number[], pref: boolean, minimo: number) =>
    lista.filter((id) => {
      const u = users.find((x) => x.id === id);
      if (!u?.fcm_token || (pref && u.interfone_receber !== 1)) return false;
      return devices.some((x) => x.id_user === id && x.interfone_versao >= minimo && ['android', 'ios'].includes(x.plataforma));
    });
  const prisma: any = {
    isConnected: true,
    condominios: { findUnique: jest.fn(async () => cond) },
    apartamentos: {
      findFirst: jest.fn(async ({ where }: any) =>
        apartamentos.find((a) => (where.id == null || a.id === where.id) && a.id_condominio === where.id_condominio) ?? null),
      findMany: jest.fn(async ({ where }: any) => apartamentos.filter((a) => a.id_condominio === where.id_condominio)),
    },
    moradores: { findFirst: jest.fn(async ({ where }: any) => moradores.find((m) => m.id === where.id && m.id_condominio === where.id_condominio) ?? null) },
    users: { findMany: jest.fn(async ({ where }: any) => users.filter((u) => where.id.in.includes(u.id))) },
    users_Devices: { findMany: jest.fn(async ({ where }: any) => devices.filter((x) => where.id_user.in.includes(x.id_user))) },
    interfone_Monitores: { count: jest.fn(async () => d.monitores ?? 0) },
    interfone_Chamadas: { findMany: jest.fn(async () => d.chamadas ?? []) },
    interfone_Pedidos: { findMany: jest.fn(async () => d.pedidos ?? []) },
  };
  const interfone: any = {
    moradoresDaUnidade: jest.fn(async () => ids),
    porteirosOnline: jest.fn(async () => d.porteiro ?? true),
  };
  const push: any = {
    podemTocar: jest.fn(async (lista: number[], op?: any) => podem(lista, !op?.ignorarPreferencia, 1)),
    podemReceberPedido: jest.fn(async (lista: number[]) => podem(lista, true, 2)),
  };
  const responsaveis: any = {
    daHora: jest.fn(async () => d.plantao ?? []),
    sindicosDoCondominio: jest.fn(async () => d.sindicos ?? [{ id: 90, name: 'Síndico Sol' }]),
  };
  const notifications: any = {
    enviarParaUsuario: jest.fn(async () => ({ aparelhos: 1, entregues: 1 })),
    testarAparelhosDoUsuario: jest.fn(async () => [{ plataforma: 'android', resultado: 'ok' }]),
  };
  prisma.users.findMany.mockImplementation(async ({ where }: any) =>
    [...users, { id: 90, name: 'Síndico Sol', email: 'sindico@x.com', login: 'sindico@x.com' }].filter((u) => where.id.in.includes(u.id)));
  const mail: any = { sendAvisoSuporte: jest.fn(async () => undefined) };
  const envios: any = {
    liberadoEm: jest.fn(async () => null),
    ultimoEnviado: jest.fn(async () => null),
    enviar: jest.fn(async (_t: string, _a: any, _c: any, envio: () => Promise<any>) => {
      const r = await envio();
      return { ok: r.resultado === 'enviado', texto: r.texto };
    }),
  };
  const ficha = new FichaInterfone(prisma, interfone, push, responsaveis, notifications, mail, envios);
  return { ficha, prisma, interfone, push, responsaveis, notifications, mail, envios, setIds: (x: number[]) => { ids = x; } };
}
const codigos = (r: any) => r.correcoes.map((c: any) => c.codigo);
const v = (r: any, codigo: string) => r.verificacoes.find((x: any) => x.codigo === codigo);
const json = (r: any) => JSON.stringify({ ...r, correcoes: r.correcoes.map((c: any) => ({ ...c, executar: undefined })) });

describe('FichaInterfone', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('declara id e alvos', () => {
    const { ficha } = montar();
    expect(ficha.id).toBe('interfone');
    expect(ficha.alvos).toEqual(['unidade', 'morador']);
  });

  it('módulo desligado → só escalar', async () => {
    const r = await montar({ cond: { interfone_ativo: 0 } }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'modulo').estado).toBe('problema');
    expect(v(r, 'modulo').texto).toContain('O interfone pelo app não está ligado neste condomínio');
    expect(r.verificacoes.filter((x) => x.codigo !== 'modulo').every((x) => x.estado === 'nao_se_aplica')).toBe(true);
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('tudo certo: verificações na ordem e rótulo da unidade', async () => {
    const { ficha } = montar({
      users: [{ id: 40, fcm_token: 'a', interfone_receber: 1 }],
      ids: [40],
      devices: [{ id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 3, voip_token: null }],
    });
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(r.rotulo).toBe('Unidade A 106');
    expect(r.verificacoes.map((x) => x.codigo)).toEqual(
      ['modulo', 'moradores', 'quem_atende', 'pedido', 'iphone_voip', 'monitores', 'chamadas', 'pedidos', 'portaria', 'plantao'],
    );
    expect(v(r, 'quem_atende').texto).toBe('1 de 1 morador atende pelo app.');
    expect(codigos(r)).toEqual(['push_teste_unidade']);
  });

  it('toque desligado conta separado de sem app', async () => {
    const r = await montar().ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'quem_atende').texto).toBe('1 de 3 moradores atende pelo app; 1 desligou o toque; 1 sem celular.');
    expect(v(r, 'quem_atende').estado).toBe('alerta');
    expect(r.achados.join(' ')).toContain("peça ao morador para abrir o app e ligar 'Receber chamadas do portão'");
  });

  it('app antigo conta à parte e pede para atualizar', async () => {
    const r = await montar({
      devices: [
        { id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 2, voip_token: null },
        { id_user: 41, fcm_token: 'b', plataforma: 'android', interfone_versao: 0, voip_token: null },
      ],
      users: [{ id: 40, fcm_token: 'a', interfone_receber: 1 }, { id: 41, fcm_token: 'b', interfone_receber: 1 }],
      ids: [40, 41],
    }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'quem_atende').texto).toBe('1 de 2 moradores atende pelo app; 1 com app antigo.');
    expect(r.achados.join(' ')).toContain('atualize o app');
  });

  it('unidade sem ninguém que atende → avisar_sindico e push só para quem tem celular', async () => {
    const { ficha, notifications, mail, envios } = montar({
      users: [{ id: 40, fcm_token: 'a', interfone_receber: 0 }, { id: 42, fcm_token: null, interfone_receber: 1 }],
      ids: [40, 42],
      devices: [{ id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 2, voip_token: null }],
    });
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'quem_atende').estado).toBe('problema');
    const aviso = r.correcoes.find((c) => c.codigo === 'avisar_sindico')!;
    expect(aviso.autonomia).toBe('confirmar');
    expect(aviso.titulo).toBe('Avisar o síndico');
    const push = r.correcoes.find((c) => c.codigo === 'push_teste_unidade')!;
    expect(push.titulo).toBe('Mandar aviso de teste aos celulares da unidade');
    await push.executar!(porteiro);
    expect(notifications.testarAparelhosDoUsuario).toHaveBeenCalledTimes(1);
    expect(notifications.testarAparelhosDoUsuario.mock.calls[0][0]).toBe(40);

    const out = await aviso.executar!(porteiro);
    expect(out.ok).toBe(true);
    const chamada = envios.enviar.mock.calls.find((c: any) => c[0] === 'aviso_sindico');
    expect(chamada[1]).toEqual({ tipo: 'condominio', id: 1 });
    expect(chamada[4]).toBe('unidade_sem_app:50');
    expect(notifications.enviarParaUsuario).toHaveBeenCalledWith(90, expect.stringMatching(/^Residencial Sol: /), expect.any(String), { type: 'aviso_suporte' });
    expect(mail.sendAvisoSuporte).toHaveBeenCalledWith('sindico@x.com', 'Síndico Sol', 'Residencial Sol', expect.any(String), expect.stringContaining('A 106'), expect.any(String));
    // Nunca nome de morador no aviso.
    expect(JSON.stringify(mail.sendAvisoSuporte.mock.calls)).not.toMatch(/Ana|Fulano|Beltrano/);
    expect(JSON.stringify(notifications.enviarParaUsuario.mock.calls)).not.toMatch(/Ana|Fulano|Beltrano/);
  });

  it('avisar_sindico sem síndico → sem_aparelho e chame um atendente', async () => {
    const { ficha } = montar({ users: [{ id: 40, fcm_token: null, interfone_receber: 1 }], ids: [40], devices: [], sindicos: [] });
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    const out = await r.correcoes.find((c) => c.codigo === 'avisar_sindico')!.executar!(porteiro);
    expect(out).toEqual({ ok: false, texto: 'O condomínio não tem síndico cadastrado; chame um atendente.' });
  });

  it('ninguém com conta → problema e ninguém recebe', async () => {
    const r = await montar({ ids: [] }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'moradores').estado).toBe('problema');
    expect(v(r, 'moradores').texto).toContain('ninguém recebe as chamadas');
    expect(codigos(r)).not.toContain('push_teste_unidade');
    expect(codigos(r)).toContain('escalar');
  });

  it('iPhone sem voip_token → alerta', async () => {
    const r = await montar({
      users: [{ id: 40, fcm_token: 'a', interfone_receber: 1 }],
      ids: [40],
      devices: [{ id_user: 40, fcm_token: 'a', plataforma: 'ios', interfone_versao: 2, voip_token: null }],
    }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'iphone_voip').estado).toBe('alerta');
    expect(v(r, 'iphone_voip').texto).toContain('recebe a chamada como aviso, não como ligação');
  });

  it('JSON da execução não contém atendida_por_nome, nome_falado nem nome de outro morador', async () => {
    const r = await montar({
      chamadas: [
        { tipo: 'facial_unidade', resultado: 'atendida_morador', motivo_portaria: null, atendida_por_tipo: 'morador', atendida_por_nome: 'Fulano Terceiro', created_at: dias(1), tocou_ids: '[40,41]', recusas: '[]', ia_resumo: 'Visitante X falou', foto: 'f.jpg' },
      ],
      pedidos: [{ estado: 'autorizado', alcance_apps: 2, alcance_antigos: 0, nome_falado: 'Visitante X', motivo: 'Entrega de Visitante X', created_at: dias(1) }],
    }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const s = json(r);
    expect(s).not.toContain('Fulano');
    expect(s).not.toContain('Beltrano');
    expect(s).not.toContain('Visitante X');
    expect(s).not.toContain('f.jpg');
    expect(s).toContain('Ana');
  });

  it('chamadas resumidas por resultado', async () => {
    const r = await montar({
      chamadas: [
        { tipo: 'facial_unidade', resultado: 'nao_atendida', motivo_portaria: 'nao_atendeu', atendida_por_tipo: null, created_at: new Date('2026-12-15T15:30:00Z'), tocou_ids: '[40,41]', recusas: null },
        { tipo: 'facial_unidade', resultado: 'atendida_morador', motivo_portaria: null, atendida_por_tipo: 'morador', created_at: dias(2), tocou_ids: '[40]', recusas: null },
        { tipo: 'facial_unidade', resultado: 'nao_atendida', motivo_portaria: 'sem_app', atendida_por_tipo: null, created_at: dias(3), tocou_ids: null, recusas: null },
      ],
    }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    const t = v(r, 'chamadas').texto;
    expect(t).toContain('3 chamadas');
    expect(t).toContain('2 não atendidas');
    expect(t).toContain('1 atendida pelo morador');
    expect(t).toContain('última em 15/12 às 12:30 — não atendida');
    expect(v(r, 'chamadas').estado).toBe('alerta');
    expect(r.correcoes.find((c) => c.codigo === 'ver_chamadas')).toMatchObject({ autonomia: 'guia', roteiroId: 'ver-chamadas-interfone' });
  });

  it('pedidos por estado, com alcance do último', async () => {
    const r = await montar({
      pedidos: [
        { estado: 'expirado', alcance_apps: 0, alcance_antigos: 1, created_at: dias(1) },
        { estado: 'autorizado', alcance_apps: 2, alcance_antigos: 0, created_at: dias(2) },
      ],
    }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    const t = v(r, 'pedidos').texto;
    expect(t).toContain('2 pedidos');
    expect(t).toContain('1 expirado');
    expect(t).toContain('0 celulares com a tela do pedido e 1 com app antigo');
  });

  it('porteirosOnline false (não distingue falha) → alerta sem afirmar e sem aviso ao síndico', async () => {
    const { ficha } = montar({ porteiro: false, cond: { ia_portao_ativa: 1 }, plantao: [] });
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'portaria').estado).toBe('alerta');
    expect(v(r, 'portaria').texto).toContain('Não consegui confirmar se há porteiro no console');
    expect(v(r, 'plantao').estado).toBe('alerta');
    expect(codigos(r).filter((c: string) => c.startsWith('avisar_sindico'))).toEqual([]);
  });

  it('podemTocar com preferência falhando sozinho ([]) → nao_verificado e sem aviso ao síndico', async () => {
    const { ficha, push } = montar({ users: [{ id: 40, fcm_token: 'a', interfone_receber: 1 }], ids: [40],
      devices: [{ id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 2, voip_token: null }] });
    const real = push.podemTocar.getMockImplementation();
    push.podemTocar.mockImplementation(async (lista: number[], op?: any) => (op?.ignorarPreferencia ? real(lista, op) : []));
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'quem_atende').estado).toBe('nao_verificado');
    expect(codigos(r)).not.toContain('avisar_sindico');
    expect(codigos(r)).toContain('escalar');
  });

  it('toque desligado de verdade (interfone_receber=0) continua verificado', async () => {
    const { ficha } = montar({ users: [{ id: 40, fcm_token: 'a', interfone_receber: 0 }], ids: [40],
      devices: [{ id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 2, voip_token: null }] });
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'quem_atende').estado).toBe('problema');
    expect(codigos(r)).toContain('avisar_sindico');
  });

  it('podemReceberPedido → [] com celular apto no banco → pedido nao_verificado', async () => {
    const { ficha, push } = montar();
    push.podemReceberPedido.mockResolvedValue([]);
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'pedido').estado).toBe('nao_verificado');
    // Sem ninguém apto no banco, [] é a resposta certa.
    const r2 = await montar({ devices: [{ id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 1, voip_token: null }] }).ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r2, 'pedido').estado).toBe('ok');
    expect(v(r2, 'pedido').texto).toBe('0 de 3 moradores veem a tela Autorizar/Negar.');
  });

  it('teto do aviso ao síndico não lido → envios nao_verificado explicando o botão', async () => {
    const { ficha, envios } = montar({ users: [{ id: 40, fcm_token: null, interfone_receber: 1 }], ids: [40], devices: [] });
    envios.liberadoEm.mockRejectedValue(new Error('x'));
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(codigos(r)).not.toContain('avisar_sindico');
    expect(v(r, 'envios').estado).toBe('nao_verificado');
    expect(v(r, 'envios').texto).toContain('"Avisar o síndico"');
  });

  it('push_teste do morador-alvo relê o cadastro: conta trocada → não envia', async () => {
    const { ficha, prisma, notifications } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const c = r.correcoes.find((x) => x.codigo === 'push_teste')!;
    prisma.moradores.findFirst.mockResolvedValue({ id: 10, id_user: 77 });
    const out = await c.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(notifications.testarAparelhosDoUsuario).not.toHaveBeenCalled();
  });

  it('com plantão agora: plantão ok, sem nome', async () => {
    const r = await montar({ porteiro: false, cond: { ia_portao_ativa: 1 }, plantao: [{ idUser: 77, nome: 'X', papel: 'zelador' }] })
      .ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'plantao').estado).toBe('ok');
    expect(v(r, 'plantao').texto).not.toContain('X');
  });

  it('plantão não se aplica sem IA nem central', async () => {
    const { ficha, responsaveis } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'plantao').estado).toBe('nao_se_aplica');
    expect(responsaveis.daHora).not.toHaveBeenCalled();
  });

  it('push_teste_unidade respeita teto por usuário', async () => {
    const { ficha, envios, notifications } = montar({
      users: [{ id: 40, fcm_token: 'a', interfone_receber: 1 }, { id: 41, fcm_token: 'b', interfone_receber: 1 }],
      ids: [40, 41],
      devices: [
        { id_user: 40, fcm_token: 'a', plataforma: 'android', interfone_versao: 2, voip_token: null },
        { id_user: 41, fcm_token: 'b', plataforma: 'android', interfone_versao: 2, voip_token: null },
      ],
    });
    envios.liberadoEm.mockImplementation(async (_t: string, alvo: any) => (alvo.id === 41 ? new Date(Date.now() + 300_000) : null));
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    const out = await r.correcoes.find((c) => c.codigo === 'push_teste_unidade')!.executar!(porteiro);
    expect(notifications.testarAparelhosDoUsuario).toHaveBeenCalledTimes(1);
    expect(notifications.testarAparelhosDoUsuario.mock.calls[0][0]).toBe(40);
    expect(out.texto).toContain('1 morador recebeu');
    expect(out.texto).toContain('1 ficou de fora');
  });

  it('push_teste_unidade não é oferecido quando todos estão no teto', async () => {
    const { ficha, envios } = montar();
    envios.liberadoEm.mockResolvedValue(new Date(Date.now() + 300_000));
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(codigos(r)).not.toContain('push_teste_unidade');
  });

  it('alvo morador destaca só o nome dele', async () => {
    const { ficha, notifications } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(r.alvo).toBeUndefined();
    expect(r.rotulo).toBe('Ana Souza — A 106');
    expect(v(r, 'quem_atende').texto).toContain('Ana atende pelo app');
    expect(json(r)).not.toContain('Fulano');
    const c = r.correcoes.find((x) => x.codigo === 'push_teste')!;
    expect(c.titulo).toBe('Mandar aviso de teste ao celular de Ana');
    const out = await c.executar!(porteiro);
    expect(notifications.testarAparelhosDoUsuario).toHaveBeenCalledWith(40, 'Residencial Sol: aviso de teste', expect.any(String));
    expect(out.ok).toBe(true);
  });

  it('alvo morador sem conta ligada à unidade → devolve o alvo unidade', async () => {
    const { ficha } = montar({ moradores: [{ id: 10, nome: 'Ana Souza', bloco: 'A', apartamento: '106', id_user: 99, id_condominio: 1 }] });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(r.alvo).toEqual({ tipo: 'unidade', id: 50 });
    expect(codigos(r)).not.toContain('push_teste');
  });

  it('morador sem unidade → achado e escalar', async () => {
    const r = await montar({ moradores: [{ id: 10, nome: 'Ana Souza', bloco: 'Z', apartamento: '999', id_user: 40, id_condominio: 1 }] })
      .ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(r.achados[0]).toContain('o morador está sem unidade');
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('outro condomínio → não achei', async () => {
    const { ficha, interfone } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 60 });
    expect(v(r, 'unidade').estado).toBe('problema');
    expect(r.achados[0]).toBe('Não achei essa unidade neste condomínio.');
    expect(codigos(r)).toEqual(['escalar']);
    expect(interfone.moradoresDaUnidade).not.toHaveBeenCalled();
    const r2 = await ficha.conferir({ ...ctx, idCondominio: 2 }, { tipo: 'morador', id: 10 });
    expect(r2.achados[0]).toBe('Não achei esse morador neste condomínio.');
  });

  it('consulta de aparelhos falha → quem_atende nao_verificado, sem avisar o síndico', async () => {
    const { ficha, prisma } = montar({ users: [{ id: 40, fcm_token: null, interfone_receber: 1 }], ids: [40], devices: [] });
    prisma.users_Devices.findMany.mockRejectedValue(new Error('x'));
    const r = await ficha.conferir(ctx, { tipo: 'unidade', id: 50 });
    expect(v(r, 'quem_atende').estado).toBe('nao_verificado');
    expect(codigos(r)).not.toContain('avisar_sindico');
    expect(codigos(r)).toContain('escalar');
  });
});
