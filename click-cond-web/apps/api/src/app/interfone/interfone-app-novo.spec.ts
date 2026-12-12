import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneAppController } from './interfone-app.controller';
import { verificarTokenVoz } from './token-voz';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Interfone do app — redesenho 30/11 (contrato interfone-app-contrato.md, itens 1 a 5): histórico
 * enriquecido, detalhe da chamada, painel ao vivo, "visto" das não atendidas e o morador ligando
 * para o facial do condomínio (unidade_facial).
 */
const AGORA = Date.UTC(2026, 10, 30, 17, 5, 0);
const SEGREDO = 'segredo-token-voz';
const MIN = 60_000;

const facial = (o: Record<string, any>) => ({
  id_condominio: 1,
  ativo: 1,
  fabricante: 'intelbras',
  ip: '10.0.0.5',
  porta: 80,
  interfone_habilitado: 1,
  interfone_senha: 'senha-sip',
  interfone_blocos: null,
  interfone_dtmf: null,
  interfone_registrado: 1,
  ...o,
});

function montar(opts: { cond?: Record<string, any>; online?: boolean } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      { id: 1, nome: 'Residencial Teste', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_toque_portaria_s: 45, ...opts.cond },
      { id: 2, nome: 'Outro', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_toque_portaria_s: 45 },
    ],
    apartamentos: [
      { id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '106' },
      { id: 200, id_condominio: 1, apto: '201', bloco: 'A', interfone_ramal: '201' },
    ],
    users: [
      { id: 7, name: 'Ana Morador', interfone_receber: 1 },
      { id: 8, name: 'Bruno Morador', interfone_receber: 1 },
      { id: 9, name: 'Carla Vizinha', interfone_receber: 1 },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 100, id_user: 7, vencimento: null, created_at: new Date(AGORA - 90 * 86_400_000), updated_at: null },
      { id: 2, id_apto: 100, id_user: 8, vencimento: null, created_at: new Date(AGORA - 90 * 86_400_000), updated_at: null },
      { id: 3, id_apto: 200, id_user: 9, vencimento: null, created_at: new Date(AGORA - 90 * 86_400_000), updated_at: null },
    ],
    facial_Devices: [
      facial({ id: 12, nome: 'Portão social' }),
      facial({ id: 13, nome: 'Garagem', interfone_registrado: 0 }),
      facial({ id: 14, nome: 'Catraca sem interfone', interfone_habilitado: 0, interfone_senha: null, interfone_registrado: 0 }),
      facial({ id: 20, id_condominio: 2, nome: 'Outro prédio' }),
    ],
  });
  const push = {
    tocar: jest.fn(async () => ({ tocou: 0, semApp: 0, ids: [] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
    podemTocar: jest.fn(async () => []),
  };
  const voz = {
    portaria: jest.fn(async () => true),
    ia: jest.fn(async () => true),
    avisoIa: jest.fn(async () => true),
    dtmf: jest.fn(async () => true),
    encerrar: jest.fn(async () => true),
    pararEscuta: jest.fn(async () => true),
  };
  const realtime = {
    porteirosOnline: jest.fn(async () => opts.online ?? true),
    emitirPortaria: jest.fn(),
    centralOnline: jest.fn(async () => false),
    emitirCentral: jest.fn(),
  };
  const facialSvc = {
    abrirDispositivoInterno: jest.fn(async () => ({ ok: true })),
    registrarAberturaExterna: jest.fn(async () => undefined),
  };
  const storage = { assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`) };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
  nucleo.dormir = async () => undefined;
  const acoes = new InterfoneAcoesService(banco.prisma, nucleo, push as any, voz as any, facialSvc as any, auditoria as any, storage as any);
  acoes.agora = () => AGORA;
  return { ...banco, push, voz, realtime, facial: facialSvc, auditoria, storage, nucleo, acoes };
}

const ANA = { papel: 'morador' as const, uid: 7, nome: 'Ana Morador' };
const BRUNO = { papel: 'morador' as const, uid: 8, nome: 'Bruno Morador' };
const CARLA = { papel: 'morador' as const, uid: 9, nome: 'Carla Vizinha' };

const antes = { t: process.env['VOZ_TOKEN_SECRET'], u: process.env['VOZ_TURN_SECRET'] };
beforeEach(() => {
  process.env['VOZ_TOKEN_SECRET'] = SEGREDO;
  process.env['VOZ_TURN_SECRET'] = 'turn';
});
afterAll(() => {
  for (const [k, v] of [['VOZ_TOKEN_SECRET', antes.t], ['VOZ_TURN_SECRET', antes.u]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** Chamada encerrada na unidade 100 (padrão: facial tocou, ninguém atendeu). */
function chamada(m: ReturnType<typeof montar>, c: Record<string, any>) {
  const linha = {
    id_condominio: 1,
    tipo: 'facial_unidade',
    estado: 'encerrada',
    resultado: 'nao_atendida',
    id_facial: 12,
    id_apartamento: 100,
    created_at: new Date(AGORA - 10 * MIN),
    ...c,
  };
  m.tabelas['interfone_Chamadas'].push(linha);
  return linha;
}

describe('ligarPortao (unidade_facial: o morador liga para o facial do condomínio)', () => {
  it('cria a unidade_facial tocando, com o facial, a unidade e o morador; token de origem; audita', async () => {
    const m = montar();
    const d = await m.acoes.ligarPortao(ANA, 100, 12);
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({
      id: d.id,
      id_condominio: 1,
      tipo: 'unidade_facial',
      estado: 'chamando',
      id_facial: 12,
      id_apartamento: 100,
      id_user_origem: 7,
    });
    expect(verificarTokenVoz(d.token, SEGREDO, AGORA / 1000)).toMatchObject({ cid: d.id, papel: 'origem', uid: 7 });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_LIGAR_FACIAL', entidade_id: d.id, autor_id: 7, autor_tipo: 'user', detalhes: expect.objectContaining({ id_facial: 12, id_apartamento: 100 }) }),
    );
    expect(m.push.tocar).not.toHaveBeenCalled();
    expect(m.realtime.emitirPortaria).not.toHaveBeenCalled();
  });

  it('recusas: sem vínculo 403, módulo desligado 403, facial de outro condomínio/inexistente 404, sem interfone 409, desconectado 409 facial_offline', async () => {
    await expect(montar().acoes.ligarPortao(CARLA, 100, 12)).rejects.toMatchObject({ status: 403 });
    await expect(montar({ cond: { interfone_ativo: 0 } }).acoes.ligarPortao(ANA, 100, 12)).rejects.toMatchObject({ status: 403, response: { motivo: 'modulo_desligado' } });
    await expect(montar().acoes.ligarPortao(ANA, 100, 20)).rejects.toMatchObject({ status: 404 });
    await expect(montar().acoes.ligarPortao(ANA, 100, 999)).rejects.toMatchObject({ status: 404 });
    await expect(montar().acoes.ligarPortao(ANA, 100, 14)).rejects.toMatchObject({ status: 409, response: { motivo: 'facial_sem_interfone' } });
    await expect(montar().acoes.ligarPortao(ANA, 100, 13)).rejects.toMatchObject({ status: 409, response: { motivo: 'facial_offline' } });
  });

  it('mesma trava e limite do ligar-portaria: toque duplo e ligação ao portão em andamento → 409 em_andamento', async () => {
    const m = montar();
    await m.acoes.ligarPortao(ANA, 100, 12);
    await expect(m.acoes.ligarPortao(ANA, 100, 12)).rejects.toMatchObject({ status: 409, response: { motivo: 'em_andamento' } });
    // Passada a trava de 5 s, a ligação ainda aberta segura a próxima.
    m.acoes.agora = () => AGORA + 6_000;
    await expect(m.acoes.ligarPortao(ANA, 100, 12)).rejects.toMatchObject({ status: 409, response: { motivo: 'em_andamento' } });
  });

  it('o serviço de voz recebe a conta SIP do facial; o fim não manda push aos moradores', async () => {
    const m = montar();
    const d = await m.acoes.ligarPortao(ANA, 100, 12);
    await expect(m.nucleo.dadosParaServico(d.id)).resolves.toMatchObject({ tipo: 'unidade_facial', conta_facial: 'fac12', monitores: [] });
    await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'morador', uid: 7 });
    await m.nucleo.evento(d.id, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 20 } as any);
    await m.nucleo.ociosos();
    for (const [, ids] of m.push.fim.mock.calls as any[]) expect(ids).toEqual([]);
    expect(m.push.perdida).not.toHaveBeenCalled();
  });
});

/**
 * Decisão do dono (11/12, prof-3 G3): pelo app o morador só liga para os faciais da portaria geral
 * (interfone_blocos vazio = atende todos os blocos) e para os do bloco de uma unidade dele com vínculo
 * atual. Nunca facial de área social nem de outro bloco (403 claro). O painel oferece a mesma lista.
 */
describe('ligarPortao — só portaria geral e o bloco do morador', () => {
  function comEscopo() {
    const m = montar();
    m.tabelas['apartamentos'].push({ id: 300, id_condominio: 1, apto: '301', bloco: 'Bloco B', interfone_ramal: '301' });
    m.tabelas['facial_Devices'].push(
      facial({ id: 30, nome: 'Torre A', interfone_blocos: JSON.stringify(['Bloco A']) }),
      facial({ id: 31, nome: 'Torre B', interfone_blocos: JSON.stringify(['B']) }),
      facial({ id: 32, nome: 'Piscina', id_area_social: 5 }),
      facial({ id: 33, nome: 'Torre A da churrasqueira', interfone_blocos: JSON.stringify(['A']), id_area_social: 6 }),
    );
    return m;
  }
  const FORA = { status: 403, response: { motivo: 'facial_fora_do_escopo' } };

  it('portaria geral e facial do próprio bloco: liga', async () => {
    await expect(comEscopo().acoes.ligarPortao(ANA, 100, 12)).resolves.toMatchObject({ id: expect.any(Number) });
    await expect(comEscopo().acoes.ligarPortao(ANA, 100, 30)).resolves.toMatchObject({ id: expect.any(Number) });
  });

  it('facial de outro bloco: 403 com mensagem clara e nenhuma chamada criada', async () => {
    const m = comEscopo();
    const r = m.acoes.ligarPortao(ANA, 100, 31);
    await expect(r).rejects.toMatchObject(FORA);
    await expect(r).rejects.toThrow(/portaria geral.*seu bloco/i);
    expect(m.tabelas['interfone_Chamadas']).toHaveLength(0);
  });

  it('facial de área social: 403 (mesmo com o bloco do morador)', async () => {
    await expect(comEscopo().acoes.ligarPortao(ANA, 100, 32)).rejects.toMatchObject(FORA);
    await expect(comEscopo().acoes.ligarPortao(ANA, 100, 33)).rejects.toMatchObject(FORA);
  });

  it('outra unidade do morador (vínculo atual) no bloco B libera o facial do bloco B', async () => {
    const m = comEscopo();
    m.tabelas['apartamentos_Users'].push({ id: 9, id_apto: 300, id_user: 7, vencimento: null, created_at: new Date(AGORA - 86_400_000), updated_at: null });
    await expect(m.acoes.ligarPortao(ANA, 100, 31)).resolves.toMatchObject({ id: expect.any(Number) });
  });

  it('vínculo com vencimento no passado continua valendo (o vencimento é só exibição — todo vínculo nasce +45 dias)', async () => {
    const m2 = comEscopo();
    m2.tabelas['apartamentos_Users'].find((v: any) => v.id_user === 7 && v.id_apto === 100).vencimento = new Date(Date.UTC(2020, 0, 1));
    await expect(m2.acoes.ligarPortao(ANA, 100, 12)).resolves.toBeTruthy();
  });

  it('painel oferece só os faciais que o morador pode chamar', async () => {
    const p = await comEscopo().acoes.painel(7, 100);
    expect(p.faciais.map((f) => f.id).sort((a, b) => a - b)).toEqual([12, 13, 30]);
  });
});

describe('abrir na unidade_facial', () => {
  async function atendida(m: ReturnType<typeof montar>) {
    const d = await m.acoes.ligarPortao(ANA, 100, 12);
    await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'morador', uid: 7 });
    return d.id;
  }

  it('o morador que ligou abre o portão do facial chamado, com a auditoria INTERFONE_ABRIR do morador', async () => {
    const m = montar();
    const id = await atendida(m);
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ origem: 'interfone' }));
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', autor_id: 7, autor_tipo: 'user', entidade_id: id, descricao: expect.stringContaining('pelo morador') }),
    );
    expect(m.tabelas['interfone_Chamadas'][0]).toMatchObject({ porta_aberta_por_nome: 'Ana Morador' });
  });

  it('outro morador da unidade não abre; de outra unidade 403; limites e janela do abrir do morador', async () => {
    const m = montar();
    const id = await atendida(m);
    await expect(m.acoes.abrir(id, BRUNO)).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });
    await expect(m.acoes.abrir(id, CARLA)).rejects.toMatchObject({ status: 403 });
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'aguarde' });
    m.acoes.agora = () => AGORA + 211_000;
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: false, motivo: 'chamada_expirada' });
  });

  it('antes de o facial atender não abre', async () => {
    const m = montar();
    const d = await m.acoes.ligarPortao(ANA, 100, 12);
    await expect(m.acoes.abrir(d.id, ANA)).resolves.toEqual({ ok: false, motivo: 'chamada_nao_atendida' });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });
});

describe('histórico enriquecido', () => {
  it('cada item ganha título, origem, estado, não atendida, motivo e visita da unidade (campos antigos mantidos)', async () => {
    const m = montar();
    const c = chamada(m, {
      id: 40,
      tipo: 'facial_portaria',
      resultado: 'atendida_ia',
      ia_iniciada_em: new Date(AGORA - 10 * MIN),
      ia_chamando_em: new Date(AGORA - 9 * MIN),
      porta_aberta_em: new Date(AGORA - 8 * MIN),
      foto: 'https://bucket/interfone/40.jpg',
      ia_resumo: 'resumo secreto',
    });
    m.tabelas['pessoas'].push({ id: 500, nome: 'João Pedro da Silva', id_condominio: 1 });
    m.tabelas['visitas'].push({ id: 77, id_pessoa: 500, id_condominio: 1, id_apartamento: 100 });
    m.tabelas['interfone_Pedidos'].push({
      id: 5, id_chamada: c.id, id_condominio: 1, id_apartamento: 100, nome_falado: 'joão pedro', motivo: 'Visita à Ana', tipo: 'visita', origem: 'ia',
      estado: 'autorizado', respondido_por_id: 7, respondido_por_nome: 'Ana Morador', respondido_em: new Date(AGORA - 9 * MIN), id_visita: 77, created_at: new Date(AGORA - 9 * MIN),
    });
    const [item] = await m.acoes.historico(7, 100);
    expect(item).toMatchObject({
      id: 40,
      tipo: 'facial_portaria',
      resultado: 'atendida_ia',
      porta_aberta: true,
      foto_url: 'https://bucket/interfone/40.jpg?assinada=1',
      titulo: 'João Pedro da Silva',
      origem: 'portaria_virtual',
      estado_rotulo: 'Você autorizou',
      estado_tom: 'ok',
      nao_atendida: false,
      porta_aberta_em: new Date(AGORA - 8 * MIN).toISOString(),
      motivo: 'Visita à Ana',
      empresa: null,
      id_visita: 77,
      pode_cadastrar: false,
    });
    expect(item).not.toHaveProperty('ia_resumo');
    expect(JSON.stringify(item)).not.toContain('resumo secreto');
  });

  it('visita de outra unidade não vira "Ver cadastro"', async () => {
    const m = montar();
    const c = chamada(m, { id: 41, porta_aberta_em: new Date(AGORA - 9 * MIN), atendida_por_tipo: 'morador', atendida_por_id: 7, resultado: 'atendida_morador' });
    m.tabelas['pessoas'].push({ id: 501, nome: 'Fulano', id_condominio: 1 });
    m.tabelas['visitas'].push({ id: 88, id_pessoa: 501, id_condominio: 1, id_apartamento: 200 });
    m.tabelas['acessos_Facial'].push({ id: 1, id_condominio: 1, id_device: 12, id_chamada: c.id, id_visita: 88, tipo_pessoa: 'visitante', nome_pessoa: 'Fulano', evento: 'entrada', timestamp: new Date(AGORA) });
    const [item] = await m.acoes.historico(7, 100);
    expect(item).toMatchObject({ id_visita: null, titulo: 'Portão', estado_rotulo: 'Você abriu' });
  });

  it('abertura de visita da unidade gravada no evento (cadastro do morador/porteiro) entra como id_visita e título', async () => {
    const m = montar();
    const c = chamada(m, { id: 42, porta_aberta_em: new Date(AGORA - 9 * MIN), atendida_por_tipo: 'morador', atendida_por_id: 8, atendida_por_nome: 'Bruno Morador', porta_aberta_por_nome: 'Bruno Morador', resultado: 'atendida_morador' });
    m.tabelas['pessoas'].push({ id: 502, nome: 'Maria Souza', id_condominio: 1 });
    m.tabelas['visitas'].push({ id: 90, id_pessoa: 502, id_condominio: 1, id_apartamento: 100 });
    m.tabelas['acessos_Facial'].push({ id: 2, id_condominio: 1, id_device: 12, id_chamada: c.id, id_visita: 90, tipo_pessoa: 'visitante', nome_pessoa: 'Maria Souza', evento: 'entrada', timestamp: new Date(AGORA) });
    const [item] = await m.acoes.historico(7, 100);
    expect(item).toMatchObject({ id_visita: 90, titulo: 'Maria Souza', estado_rotulo: 'Bruno abriu', origem: 'facial' });
  });
});

describe('detalhe da chamada', () => {
  it('o item enriquecido + foto grande, quem atendeu, quem abriu e o facial; sem nada da IA', async () => {
    const m = montar();
    chamada(m, {
      id: 43,
      resultado: 'atendida_morador',
      atendida_por_tipo: 'morador',
      atendida_por_id: 7,
      atendida_por_nome: 'Ana Morador',
      atendida_em: new Date(AGORA - 10 * MIN + 5_000),
      encerrada_em: new Date(AGORA - 10 * MIN + 65_000),
      porta_aberta_em: new Date(AGORA - 10 * MIN + 30_000),
      porta_aberta_por_nome: 'Ana Morador',
      foto: 'https://bucket/interfone/43.jpg',
      ia_resumo: 'nada disto',
      ia_transcricao: 'nem isto',
    });
    const d = await m.acoes.detalheParaApp(43, 7, 100);
    expect(d).toMatchObject({
      id: 43,
      titulo: 'Portão',
      estado_rotulo: 'Você abriu',
      duracao_s: 60,
      foto_url: 'https://bucket/interfone/43.jpg?assinada=1',
      atendida_por_nome: 'Ana Morador',
      porta_aberta_por_nome: 'Ana Morador',
      facial_nome: 'Portão social',
    });
    const json = JSON.stringify(d);
    expect(json).not.toContain('nada disto');
    expect(json).not.toContain('nem isto');
  });

  // Auditoria 12/12 (C15): o morador vê só o primeiro nome de quem atendeu/abriu pela portaria, central ou plantão.
  it('operador da central, porteiro e responsável de plantão: só o primeiro nome no detalhe e no histórico', async () => {
    const m = montar();
    chamada(m, {
      id: 46,
      resultado: 'atendida_central',
      atendida_por_tipo: 'central',
      atendida_por_id: 3,
      atendida_por_nome: 'Roberto Operador Silva',
      porta_aberta_em: new Date(AGORA - 9 * MIN),
      porta_aberta_por_nome: 'Roberto Operador Silva',
    });
    chamada(m, {
      id: 47,
      created_at: new Date(AGORA - 20 * MIN),
      resultado: 'atendida_portaria',
      atendida_por_tipo: 'portaria',
      atendida_por_id: 4,
      atendida_por_nome: 'Paulo Porteiro Souza',
    });
    chamada(m, {
      id: 48,
      created_at: new Date(AGORA - 30 * MIN),
      resultado: 'atendida_morador',
      atendida_por_tipo: 'morador',
      atendida_por_id: 55,
      atendida_por_nome: 'Sérgio Síndico Lima',
      porta_aberta_em: new Date(AGORA - 29 * MIN),
      porta_aberta_por_nome: 'Sérgio Síndico Lima',
    });
    const d = await m.acoes.detalheParaApp(46, 7, 100);
    expect(d).toMatchObject({ atendida_por_nome: 'Roberto', porta_aberta_por_nome: 'Roberto' });
    const plantao = await m.acoes.detalheParaApp(48, 7, 100);
    expect(plantao).toMatchObject({ atendida_por_nome: 'Sérgio', porta_aberta_por_nome: 'Sérgio' });
    const lista = await m.acoes.historico(7, 100);
    expect(lista.map((i) => i.atendida_por_nome)).toEqual(['Roberto', 'Paulo', 'Sérgio']);
    const json = JSON.stringify([d, plantao, lista]);
    for (const sobrenome of ['Silva', 'Souza', 'Lima']) expect(json).not.toContain(sobrenome);
  });

  it('404 fora da unidade pedida (ou de antes do vínculo); 403 sem vínculo', async () => {
    const m = montar();
    chamada(m, { id: 44, id_apartamento: 200 });
    chamada(m, { id: 45, created_at: new Date(AGORA - 100 * 86_400_000) });
    await expect(m.acoes.detalheParaApp(44, 7, 100)).rejects.toMatchObject({ status: 404 });
    await expect(m.acoes.detalheParaApp(999, 7, 100)).rejects.toMatchObject({ status: 404 });
    await expect(m.acoes.detalheParaApp(45, 7, 100)).rejects.toMatchObject({ status: 404 });
    await expect(m.acoes.detalheParaApp(44, 7, 200)).rejects.toMatchObject({ status: 403 });
  });
});

describe('painel (topo ao vivo) e visto', () => {
  it('faciais do condomínio com interfone (conectado), portaria online, pendentes da unidade não expirados, não atendidas novas', async () => {
    const m = montar();
    const viva = chamada(m, { id: 50, tipo: 'facial_portaria', estado: 'ia', resultado: null, created_at: new Date(AGORA - 1 * MIN), foto: 'https://bucket/interfone/50.jpg' });
    const velha = chamada(m, { id: 51, tipo: 'facial_portaria', estado: 'encerrada', resultado: 'atendida_ia', created_at: new Date(AGORA - 30 * MIN), encerrada_em: new Date(AGORA - 29 * MIN) });
    m.tabelas['interfone_Pedidos'].push(
      { id: 60, id_chamada: viva.id, id_condominio: 1, id_apartamento: 100, nome_falado: 'carlos entregador', motivo: null, tipo: 'entrega', empresa: 'iFood', origem: 'ia', estado: 'pendente', created_at: new Date(AGORA - 30_000) },
      { id: 61, id_chamada: velha.id, id_condominio: 1, id_apartamento: 100, nome_falado: 'velho', tipo: 'visita', origem: 'ia', estado: 'pendente', created_at: new Date(AGORA - 30 * MIN) },
      { id: 62, id_chamada: viva.id, id_condominio: 1, id_apartamento: 200, nome_falado: 'de outra unidade', tipo: 'visita', origem: 'ia', estado: 'pendente', created_at: new Date(AGORA - 30_000) },
    );
    chamada(m, { id: 52, created_at: new Date(AGORA - 2 * MIN) }); // não atendida
    chamada(m, { id: 53, created_at: new Date(AGORA - 3 * MIN), resultado: 'atendida_morador', atendida_por_tipo: 'morador', atendida_por_id: 8 });
    const p = await m.acoes.painel(7, 100);
    expect(p).toEqual({
      faciais: [
        { id: 13, nome: 'Garagem', conectado: false },
        { id: 12, nome: 'Portão social', conectado: true },
      ],
      portaria_online: true,
      pendentes: [
        {
          id_pedido: 60,
          id_chamada: 50,
          nome: 'Carlos Entregador',
          foto_url: 'https://bucket/interfone/50.jpg?assinada=1',
          tipo: 'entrega',
          empresa: 'iFood',
          criado_em: new Date(AGORA - 30_000).toISOString(),
        },
      ],
      // Só a 52 (tocou e ninguém atendeu); a 51 a IA atendeu sem chamar a unidade e a 50 está em andamento.
      nao_atendidas_novas: 1,
    });
  });

  it('portaria offline → portaria_online false; sem faciais com interfone → lista vazia', async () => {
    const m = montar({ online: false });
    m.tabelas['facial_Devices'] = m.tabelas['facial_Devices'].filter((f: any) => f.id_condominio !== 1);
    await expect(m.acoes.painel(7, 100)).resolves.toMatchObject({ faciais: [], portaria_online: false, pendentes: [], nao_atendidas_novas: 0 });
  });

  it('visto zera o selo deste morador nesta unidade (o outro morador segue vendo); nova não atendida volta a contar', async () => {
    const m = montar();
    chamada(m, { id: 70, created_at: new Date(AGORA - 5 * MIN) });
    chamada(m, { id: 71, created_at: new Date(AGORA - 4 * MIN) });
    expect((await m.acoes.painel(7, 100)).nao_atendidas_novas).toBe(2);
    await expect(m.acoes.marcarVisto(7, 100)).resolves.toEqual({ ok: true, visto_em: new Date(AGORA).toISOString() });
    expect((await m.acoes.painel(7, 100)).nao_atendidas_novas).toBe(0);
    expect((await m.acoes.painel(8, 100)).nao_atendidas_novas).toBe(2);
    m.acoes.agora = () => AGORA + MIN;
    chamada(m, { id: 72, created_at: new Date(AGORA + 30_000) });
    expect((await m.acoes.painel(7, 100)).nao_atendidas_novas).toBe(1);
  });

  it('painel e visto: 403 sem vínculo e com o módulo desligado', async () => {
    await expect(montar().acoes.painel(9, 100)).rejects.toMatchObject({ status: 403 });
    await expect(montar().acoes.marcarVisto(9, 100)).rejects.toMatchObject({ status: 403 });
    await expect(montar({ cond: { interfone_ativo: 0 } }).acoes.painel(7, 100)).rejects.toMatchObject({ status: 403, response: { motivo: 'modulo_desligado' } });
  });
});

describe('controller do app (rotas novas)', () => {
  const user = { sub: 7, typeAccess: 'morador', nome: 'Ana Morador' } as any;
  function ctrl() {
    const acoes = {
      historico: jest.fn(async () => []),
      detalheParaApp: jest.fn(async () => ({ id: 1 })),
      painel: jest.fn(async () => ({})),
      marcarVisto: jest.fn(async () => ({ ok: true })),
      ligarPortao: jest.fn(async () => ({ id: 1 })),
    };
    return { acoes, c: new InterfoneAppController(acoes as any, {} as any) };
  }

  it('ligar-portao valida id_apartamento e id_facial do corpo (400) e repassa ao serviço', async () => {
    const { acoes, c } = ctrl();
    expect(() => c.ligarPortao({ id_apartamento: 100 } as any, user)).toThrow(/id_facial/);
    expect(() => c.ligarPortao({ id_facial: 12 } as any, user)).toThrow(/id_apartamento/);
    await c.ligarPortao({ id_apartamento: 100, id_facial: 12 }, user);
    // Sem `interfone_versao` no corpo (app antigo): a versão vai undefined (= 0, sem a escuta do "Ver portão").
    expect(acoes.ligarPortao).toHaveBeenCalledWith(expect.objectContaining({ papel: 'morador' }), 100, 12, undefined);
  });

  it('detalhe, painel e visto repassam a unidade da query', async () => {
    const { acoes, c } = ctrl();
    await c.detalhe(5, 100, user);
    await c.painel(100, user);
    await c.visto(100, user);
    const uid = (acoes.painel.mock.calls[0] as any[])[0];
    expect(acoes.detalheParaApp).toHaveBeenCalledWith(5, uid, 100);
    expect(acoes.painel).toHaveBeenCalledWith(uid, 100);
    expect(acoes.marcarVisto).toHaveBeenCalledWith(uid, 100);
  });
});
