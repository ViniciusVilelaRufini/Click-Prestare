import { BadRequestException, Logger } from '@nestjs/common';
import { FichaApp } from './ficha-app';
import { ContextoFicha, QuemAge } from '../diagnostico.tipos';
import { DESCRICAO_LOGIN_FALHA_APP } from '../../auth/mobile-auth.service';

const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const porteiro: QuemAge = { tipo: 'porteiro', id: 12, nome: 'João' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const EMAIL = 'ana.souza@exemplo.com';
const anos = (n: number) => new Date(Date.now() - n * 365.25 * 86_400_000);

interface Dados {
  moradores?: any[]; funcionarios?: any[]; users?: any[]; devices?: any[]; condominios?: any[];
  falhas?: number; ultimoLogin?: Date | null; redefinicoes?: any[]; portaria?: any[]; outroCondominio?: boolean;
}

const morador = (o: any = {}) => ({
  id: 10, id_condominio: 1, nome: 'Ana Souza', bloco: 'A', apartamento: '106', id_user: 40,
  email: EMAIL, data_nascimento: anos(30), ...o,
});
const conta = (o: any = {}) => ({
  id: 40, email: EMAIL, login: EMAIL, password: 'hash', senha_alterada_em: new Date('2026-12-01T12:00:00Z'), fcm_token: 'tok-a',
  is_sindico: 0, is_funcionario: 0, _count: { devices: 1, sindicos: 0, sindicosCondominios: 0, funcionarios: 0 },
  notif_comunicados: 1, notif_encomendas: 1, notif_ocorrencias: 1, notif_visitantes: 1, interfone_receber: 1, ...o,
});
const device = (o: any = {}) => ({
  id_user: 40, fcm_token: 'tok-a', plataforma: 'android', interfone_versao: 2, voip_token: null, created_at: new Date('2026-12-10T12:00:00Z'), ...o,
});

function montar(d: Dados = {}) {
  const dados = {
    moradores: d.moradores ?? [morador()],
    funcionarios: d.funcionarios ?? [],
    users: d.users ?? [conta()],
    devices: d.devices ?? [device()],
    condominios: d.condominios ?? [{ id: 1, nome: 'Residencial Sol', ativo: 1, aprovado_em: new Date('2026-01-01') }],
  };
  const prisma: any = {
    isConnected: true,
    moradores: {
      findFirst: jest.fn(async ({ where }: any) => dados.moradores.find((m) => m.id === where.id && m.id_condominio === where.id_condominio) ?? null),
      count: jest.fn(async () => (d.outroCondominio ? 1 : 0)),
    },
    funcionarios: {
      findFirst: jest.fn(async ({ where }: any) => dados.funcionarios.find((f) => f.id === where.id && f.id_condominio === where.id_condominio) ?? null),
      count: jest.fn(async () => 0),
    },
    users: { findUnique: jest.fn(async ({ where }: any) => dados.users.find((u) => u.id === where.id) ?? null) },
    users_Devices: { findMany: jest.fn(async ({ where }: any) => dados.devices.filter((x) => x.id_user === where.id_user)) },
    condominios: { findUnique: jest.fn(async ({ where }: any) => dados.condominios.find((c) => c.id === where.id) ?? null) },
    auditLog: {
      count: jest.fn(async () => d.falhas ?? 0),
      findFirst: jest.fn(async () => (d.ultimoLogin ? { created_at: d.ultimoLogin } : null)),
    },
    redefinicoes_Senha: { findMany: jest.fn(async () => d.redefinicoes ?? []) },
    funcionarios_Portaria: {
      count: jest.fn(async () => (d.portaria ?? []).length),
      findFirst: jest.fn(async () => (d.portaria ?? [])[0] ?? null),
    },
    sindicos_Condominios: { count: jest.fn(async () => 0) },
    apartamentos_Users: { count: jest.fn(async () => 0) },
  };
  const moradores: any = { enviarLinkAcesso: jest.fn(async () => ({ ok: true, modo: 'link', message: `Enviamos para ${EMAIL} o link.` })) };
  const notifications: any = { testarAparelhosDoUsuario: jest.fn(async () => [{ plataforma: 'android', resultado: 'ok' }]) };
  const envios: any = {
    liberadoEm: jest.fn(async () => null),
    ultimoEnviado: jest.fn(async () => null),
    enviar: jest.fn(async (_t: string, _a: any, _c: any, envio: () => Promise<any>) => {
      const r = await envio();
      return { ok: r.resultado === 'enviado', texto: r.texto };
    }),
  };
  return { ficha: new FichaApp(prisma, moradores, notifications, envios), prisma, moradores, notifications, envios };
}
const codigos = (r: any) => r.correcoes.map((c: any) => c.codigo);
const v = (r: any, codigo: string) => r.verificacoes.find((x: any) => x.codigo === codigo);
const tudo = (r: any) => JSON.stringify({ ...r, correcoes: r.correcoes.map((c: any) => ({ ...c, executar: undefined })) });

describe('FichaApp', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('declara id e alvos', () => {
    const { ficha } = montar();
    expect(ficha.id).toBe('app');
    expect(ficha.alvos).toEqual(['morador', 'funcionario']);
  });

  it('tudo certo: verificações na ordem fixa e só o push de teste', async () => {
    const r = await montar().ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(r.verificacoes.map((x) => x.codigo)).toEqual(
      ['cadastro', 'idade', 'email', 'conta', 'uso', 'condominio', 'login_falhas', 'redefinicoes', 'aparelhos', 'avisos'],
    );
    expect(r.verificacoes.every((x) => x.estado === 'ok')).toBe(true);
    expect(codigos(r)).toEqual(['enviar_link_senha', 'push_teste']);
    expect(r.rotulo).toBe('Ana Souza — A 106');
    expect(v(r, 'conta').texto).toContain('O login é o e-mail do cadastro: sim');
  });

  it('menor → nada de envio e conta nao_se_aplica', async () => {
    const { ficha } = montar({ moradores: [morador({ data_nascimento: anos(12) })] });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'idade').estado).toBe('nao_se_aplica');
    expect(v(r, 'idade').texto).toContain('Cláusula 8.3');
    for (const c of ['email', 'conta', 'uso', 'condominio', 'login_falhas', 'redefinicoes', 'aparelhos', 'avisos']) {
      expect(v(r, c).estado).toBe('nao_se_aplica');
    }
    expect(codigos(r)).not.toContain('enviar_link_senha');
    expect(codigos(r)).not.toContain('push_teste');
    expect(codigos(r)).not.toContain('enviar_acesso');
  });

  it('sem data de nascimento → problema, editar_cadastro e sem envio de link', async () => {
    const r = await montar({ moradores: [morador({ data_nascimento: null })] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'idade').estado).toBe('problema');
    expect(v(r, 'idade').texto).toContain('sem data de nascimento o acesso ao app não pode ser enviado'.replace(/^s/, 'S'));
    expect(codigos(r)).toContain('editar_cadastro');
    expect(r.correcoes.find((c) => c.codigo === 'editar_cadastro')!.roteiroId).toBe('editar-morador');
    expect(codigos(r)).not.toContain('enviar_link_senha');
    expect(codigos(r)).toContain('escalar');
  });

  it('conta que nunca entrou → guia enviar-acesso e sem enviar_link_senha', async () => {
    const { ficha } = montar({
      users: [conta({ senha_alterada_em: null, fcm_token: null, _count: { devices: 0, sindicos: 0, sindicosCondominios: 0, funcionarios: 0 } })],
      devices: [],
    });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'uso').estado).toBe('alerta');
    expect(codigos(r)).not.toContain('enviar_link_senha');
    const g = r.correcoes.find((c) => c.codigo === 'enviar_acesso')!;
    expect(g.autonomia).toBe('guia');
    expect(g.roteiroId).toBe('enviar-acesso-app-morador');
  });

  it('sem login → ainda não tem acesso, guia enviar-acesso', async () => {
    const r = await montar({ users: [conta({ login: null })], devices: [] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'conta').estado).toBe('problema');
    expect(v(r, 'conta').texto).toBe('Ainda não tem acesso ao app.');
    expect(codigos(r)).toContain('enviar_acesso');
    expect(codigos(r)).not.toContain('enviar_link_senha');
  });

  it('conta que já usou → enviar_link_senha confirmar e executar chama enviarLinkAcesso', async () => {
    const { ficha, moradores, envios } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const c = r.correcoes.find((x) => x.codigo === 'enviar_link_senha')!;
    expect(c.autonomia).toBe('confirmar');
    expect(c.soSindico).toBeFalsy();
    expect(c.titulo).toBe('Enviar link de nova senha a Ana');
    const out = await c.executar!(porteiro);
    expect(moradores.enviarLinkAcesso).toHaveBeenCalledWith(10, 1, expect.objectContaining({ nome: 'João', id_condominio: 1 }));
    expect(envios.enviar.mock.calls[0][0]).toBe('link_senha');
    expect(envios.enviar.mock.calls[0][1]).toEqual({ tipo: 'morador', id: 10 });
    expect(envios.enviar.mock.calls[0][2].quem).toEqual(porteiro);
    expect(out.ok).toBe(true);
    // Nunca repassa a mensagem do serviço (traz o e-mail de login).
    expect(out.texto).not.toContain('@');
  });

  it('recusa do link vira falhou com o motivo, sem e-mail', async () => {
    const { ficha, moradores } = montar();
    moradores.enviarLinkAcesso.mockRejectedValue(new BadRequestException(`Recusado para ${EMAIL}: use Esqueci a senha.`));
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const out = await r.correcoes.find((x) => x.codigo === 'enviar_link_senha')!.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(out.texto).toContain('use Esqueci a senha');
    expect(out.texto).not.toContain('@');
  });

  it('conta sem senha (caminho da senha inicial) não oferece o link', async () => {
    const { ficha } = montar({ users: [conta({ password: null })] });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(codigos(r)).not.toContain('enviar_link_senha');
  });

  it('link dentro do teto não é oferecido e a verificação diz quando libera', async () => {
    const { ficha, envios } = montar();
    envios.liberadoEm.mockImplementation(async (tipo: string) => (tipo === 'link_senha' ? new Date('2026-12-16T12:15:00Z') : null));
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(codigos(r)).not.toContain('enviar_link_senha');
    expect(v(r, 'conta').texto).toMatch(/link de nova senha.*09:15/i);
  });

  it('sem aparelho → sem push_teste e achado de abrir o app', async () => {
    const { ficha } = montar({ devices: [], users: [conta({ fcm_token: null })] });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'aparelhos').estado).toBe('problema');
    expect(codigos(r)).not.toContain('push_teste');
    expect(r.achados.join(' ')).toContain('peça para abrir o app, entrar na conta e permitir as notificações');
  });

  it('fcm_token só em Users conta como um celular', async () => {
    const r = await montar({ devices: [], users: [conta({ fcm_token: 'tok-velho' })] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'aparelhos').estado).not.toBe('problema');
    expect(codigos(r)).toContain('push_teste');
  });

  it('push_teste dentro do teto não é oferecido', async () => {
    const { ficha, envios } = montar();
    envios.liberadoEm.mockImplementation(async (tipo: string) => (tipo === 'push_teste' ? new Date('2026-12-16T12:10:00Z') : null));
    envios.ultimoEnviado.mockImplementation(async (tipo: string) => (tipo === 'push_teste' ? new Date('2026-12-16T12:00:00Z') : null));
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(codigos(r)).not.toContain('push_teste');
    expect(v(r, 'aparelhos').texto).toMatch(/aviso de teste enviado .*09:00; libera .*09:10/i);
  });

  it('push_teste confirmar: título, corpo e resultado', async () => {
    const { ficha, notifications, envios } = montar({ devices: [device(), device({ fcm_token: 'tok-b', plataforma: 'ios', voip_token: 'v' })] });
    notifications.testarAparelhosDoUsuario.mockResolvedValue([{ plataforma: 'android', resultado: 'ok' }, { plataforma: 'ios', resultado: 'ok' }]);
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const c = r.correcoes.find((x) => x.codigo === 'push_teste')!;
    expect(c.autonomia).toBe('confirmar');
    expect(c.titulo).toBe('Mandar aviso de teste ao celular de Ana');
    const out = await c.executar!(porteiro);
    expect(envios.enviar.mock.calls[0][1]).toEqual({ tipo: 'usuario', id: 40 });
    expect(notifications.testarAparelhosDoUsuario).toHaveBeenCalledWith(
      40, 'Residencial Sol: aviso de teste',
      'Se você recebeu este aviso, seu celular está pronto para os avisos do condomínio. Não precisa responder.',
    );
    expect(out).toEqual({ ok: true, texto: expect.stringContaining('Enviado a 2 celulares; pergunte se chegou.') });
    expect(out.texto).toContain('o toque do interfone no iPhone usa outro caminho');
  });

  it('token morto no teste → texto pede para entrar de novo', async () => {
    const { ficha, notifications } = montar({ devices: [device(), device({ fcm_token: 'tok-b', plataforma: 'ios' })] });
    notifications.testarAparelhosDoUsuario.mockResolvedValue([{ plataforma: 'android', resultado: 'ok' }, { plataforma: 'ios', resultado: 'morto' }]);
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const out = await r.correcoes.find((x) => x.codigo === 'push_teste')!.executar!(porteiro);
    expect(out.texto).toContain('Enviado a 1 celular; pergunte se chegou.');
    expect(out.texto).toContain('Um celular (iPhone) não está mais registrado: peça para abrir o app e entrar de novo.');
  });

  it('push_teste resolve o usuário de novo pelo cadastro do condomínio', async () => {
    const { ficha, prisma, notifications } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const c = r.correcoes.find((x) => x.codigo === 'push_teste')!;
    prisma.moradores.findFirst.mockResolvedValue(null);
    const out = await c.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(notifications.testarAparelhosDoUsuario).not.toHaveBeenCalled();
  });

  it('falhas de login contam só a descrição do app', async () => {
    const { ficha, prisma } = montar({ falhas: 4, ultimoLogin: new Date('2026-12-15T15:30:00Z') });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const where = prisma.auditLog.count.mock.calls[0][0].where;
    expect(where).toMatchObject({
      id_condominio: 1, acao: 'LOGIN_FALHA', autor_tipo: 'user', autor_id: 40, modulo: 'auth', descricao: DESCRICAO_LOGIN_FALHA_APP,
    });
    expect(where.created_at.gte.getTime()).toBeGreaterThan(Date.now() - 24 * 3600_000 - 5000);
    expect(v(r, 'login_falhas').estado).toBe('alerta');
    expect(v(r, 'login_falhas').texto).toContain('15/12');
  });

  it('sem falhas: o texto lembra do e-mail digitado errado', async () => {
    const r = await montar().ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'login_falhas').estado).toBe('ok');
    expect(v(r, 'login_falhas').texto).toContain('e-mail digitado errado não aparece aqui');
  });

  it('redefinições: conta, uso e validade', async () => {
    const agora = Date.now();
    const r = await montar({ redefinicoes: [{ criado_em: new Date(agora - 600_000), usado_em: null, expira_em: new Date(agora + 1_200_000) }, { criado_em: new Date(agora - 7_200_000), usado_em: null, expira_em: new Date(agora - 5_400_000) }] })
      .ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'redefinicoes').texto).toMatch(/^2 pedidos de nova senha nas últimas 24 h; o último .*ainda vale/);
  });

  it('notif_encomendas=0 → alerta com o nome da tela', async () => {
    const r = await montar({ users: [conta({ notif_encomendas: 0, interfone_receber: 0 })] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'avisos').estado).toBe('alerta');
    expect(v(r, 'avisos').texto).toContain('Encomendas');
    expect(v(r, 'avisos').texto).toContain('Receber chamadas do portão');
    expect(r.achados.join(' ')).toContain('Só Ana religa: no app, em Notificações');
  });

  it('app antigo (interfone_versao 0) → atualize o app na loja', async () => {
    const r = await montar({ devices: [device({ interfone_versao: 0 })] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'aparelhos').estado).toBe('alerta');
    expect(r.achados.join(' ')).toContain('atualize o app na loja');
  });

  it('iPhone sem voip_token aparece no texto dos aparelhos', async () => {
    const r = await montar({ devices: [device({ plataforma: 'ios', voip_token: null })] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'aparelhos').texto).toContain('iPhone');
    expect(v(r, 'aparelhos').estado).toBe('alerta');
  });

  it('condomínio em análise e desativado', async () => {
    const r1 = await montar({ condominios: [{ id: 1, nome: 'X', ativo: 0, aprovado_em: null }] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r1, 'condominio').estado).toBe('problema');
    expect(v(r1, 'condominio').texto).toContain('em análise');
    expect(r1.achados[0]).toContain('em análise');
    const r2 = await montar({ condominios: [{ id: 1, nome: 'X', ativo: 0, aprovado_em: new Date() }] }).ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r2, 'condominio').texto).toContain('desativado');
  });

  it('nenhum texto contém o e-mail ou o login', async () => {
    const { ficha } = montar({ falhas: 5, users: [conta({ login: 'login.ana@outro.com', notif_visitantes: 0 })], redefinicoes: [{ criado_em: new Date(), usado_em: new Date(), expira_em: new Date() }] });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    const s = tudo(r);
    expect(s).not.toContain(EMAIL);
    expect(s).not.toContain('login.ana');
    expect(s).not.toContain('@');
    expect(v(r, 'conta').texto).toContain('O login é o e-mail do cadastro: não');
  });

  it('funcionario: sem enviar_link_senha, com orientação Esqueci a senha', async () => {
    const { ficha, prisma } = montar({
      moradores: [],
      funcionarios: [{ id: 70, id_condominio: 1, nome: 'Carla Mendes', funcao: 'Zeladora', id_user: 40, email: 'c@x.com' }],
      portaria: [{ id: 300 }],
    });
    const r = await ficha.conferir(ctx, { tipo: 'funcionario', id: 70 });
    expect(r.rotulo).toBe('Carla Mendes — funcionário (Zeladora)');
    expect(r.verificacoes.map((x) => x.codigo)).not.toContain('idade');
    expect(codigos(r)).not.toContain('enviar_link_senha');
    expect(codigos(r)).not.toContain('enviar_acesso');
    expect(codigos(r)).toContain('push_teste');
    expect(r.achados.join(' ')).toContain('Esqueci a senha');
    // Redefinições: a da conta (papel morador, Users.id) e a do login de portaria (papel funcionario, outro id).
    const or = prisma.redefinicoes_Senha.findMany.mock.calls[0][0].where.OR;
    expect(or).toEqual(expect.arrayContaining([{ papel: 'morador', id_conta: 40 }, { papel: 'funcionario', id_conta: 300 }]));
  });

  it('outro condomínio → não achei', async () => {
    const { ficha, prisma } = montar({ moradores: [morador({ id_condominio: 2 })] });
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'cadastro').estado).toBe('problema');
    expect(r.achados[0]).toBe('Não achei esse morador neste condomínio.');
    expect(codigos(r)).toEqual(['escalar']);
    expect(prisma.users.findUnique).not.toHaveBeenCalled();
    const r2 = await ficha.conferir(ctx, { tipo: 'funcionario', id: 70 });
    expect(r2.achados[0]).toBe('Não achei esse funcionário neste condomínio.');
  });

  it('banco fora no cadastro → nao_verificado e escalar; nunca lança', async () => {
    const { ficha, prisma } = montar();
    prisma.moradores.findFirst.mockRejectedValue(new Error('x'));
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'cadastro').estado).toBe('nao_verificado');
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('teto não lido → envios nao_verificado explicando por que os botões não aparecem', async () => {
    const { ficha, envios } = montar();
    envios.liberadoEm.mockRejectedValue(new Error('x'));
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(codigos(r)).not.toContain('enviar_link_senha');
    expect(codigos(r)).not.toContain('push_teste');
    expect(v(r, 'envios').estado).toBe('nao_verificado');
    expect(v(r, 'envios').texto).toContain('"Enviar link de nova senha a Ana" e "Mandar aviso de teste ao celular de Ana" não aparecem agora');
    expect(codigos(r)).toContain('escalar');
  });

  it('consulta de aparelhos falha → nao_verificado, sem push e com escalar', async () => {
    const { ficha, prisma } = montar();
    prisma.users_Devices.findMany.mockRejectedValue(new Error('x'));
    const r = await ficha.conferir(ctx, { tipo: 'morador', id: 10 });
    expect(v(r, 'aparelhos').estado).toBe('nao_verificado');
    expect(codigos(r)).not.toContain('push_teste');
    expect(codigos(r)).toContain('escalar');
  });
});
