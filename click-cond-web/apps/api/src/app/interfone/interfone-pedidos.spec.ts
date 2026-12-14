import { Logger } from '@nestjs/common';
import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfonePedidosService, MENSAGENS_RAPIDAS } from './interfone-pedidos.service';
import { criarBancoFalso } from './banco-falso.spec';
import { verificarTokenVoz } from './token-voz';

/**
 * Pedido do portão (portaria autônoma): a central (ou a IA) pede, o morador da unidade autoriza ou
 * nega pelo app. Autorizar abre o portão do facial da chamada UMA vez, só dentro da janela (chamada
 * ativa ou encerrada há até 5 min), só para morador da unidade. O pedido da central não cria
 * visitante nem libera PIN; o da IA (`cadastrar = 1`) também cadastra a visita até 23:59
 * (InterfoneCadastroService — ver interfone-cadastro.spec.ts).
 */

// 2026-11-27 14:05 em Brasília.
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 0);
const MIN = 60_000;

function montar(opts: { dtmf?: string | null; central?: number } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      {
        id: 1,
        nome: 'Residencial Teste',
        ativo: 1,
        interfone_contratado: 1,
        interfone_ativo: 1,
        central_contratada: opts.central ?? 1,
        interfone_toque_apto_s: 30,
        interfone_transferir: 1,
        interfone_toque_portaria_s: 45,
      },
      { id: 2, nome: 'Outro', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, central_contratada: 1 },
    ],
    apartamentos: [
      { id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '106' },
      { id: 200, id_condominio: 1, apto: '201', bloco: 'A', interfone_ramal: '201' },
      { id: 900, id_condominio: 2, apto: '1', bloco: null, interfone_ramal: '1' },
    ],
    users: [
      { id: 7, name: 'Ana Morador', fcm_token: 'f7', interfone_receber: 1 },
      { id: 8, name: 'Bruno Morador', fcm_token: 'f8', interfone_receber: 1 },
      { id: 9, name: 'Carla Vizinha', fcm_token: 'f9', interfone_receber: 1 },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 100, id_user: 7, vencimento: null },
      { id: 2, id_apto: 100, id_user: 8, vencimento: null },
      { id: 3, id_apto: 200, id_user: 9, vencimento: null },
    ],
    facial_Devices: [
      {
        id: 12,
        id_condominio: 1,
        nome: 'Portão social',
        ativo: 1,
        fabricante: 'intelbras',
        interfone_habilitado: 1,
        interfone_dtmf: opts.dtmf ?? null,
      },
    ],
    central_Operadores: [{ id: 5, nome: 'Olga Operadora', email: 'olga@central.example', ativo: 1 }],
  });
  const push = {
    tocar: jest.fn(async () => ({ tocou: 2, semApp: 0, ids: [7, 8] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
    podemTocar: jest.fn(async (ids: number[]) => ids),
    pedido: jest.fn(async (_id: number, ids: number[]) => ({ ids, alcance: { apps: 2, antigos: 1 } })),
    pedidoFim: jest.fn(async () => undefined),
  };
  const voz = {
    portaria: jest.fn(async () => true),
    dtmf: jest.fn(async () => true),
    encerrar: jest.fn(async () => true),
    avisoIa: jest.fn(async () => true),
    assumir: jest.fn(async () => 'ok' as 'ok' | 'recusado' | 'falha' | 'erro'),
  };
  const realtime = {
    porteirosOnline: jest.fn(async () => false),
    centralOnline: jest.fn(async () => true),
    emitirPortaria: jest.fn(),
    emitirPorteiros: jest.fn(),
    emitirCentral: jest.fn(),
  };
  const facial = {
    abrirDispositivoInterno: jest.fn(async () => ({ ok: true })),
    registrarAberturaExterna: jest.fn(async () => undefined),
  };
  const storage = { assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`) };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  const relogio = { t: AGORA };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => relogio.t;
  nucleo.dormir = async () => undefined;
  // Bancada 01/12: a entrega liberada vai para o Delivery (DeliveryService tem spec própria).
  const delivery = { registrarEntregaDoInterfone: jest.fn(async () => ({ id: 1, criado: true })) };
  // Dono 01/12: o pacote (e a empresa desconhecida) vai para Encomendas (EncomendasService tem spec própria).
  const encomendas = { registrarEntregaDoInterfone: jest.fn(async () => ({ id: 1, criada: true })) };
  const acoes = new InterfoneAcoesService(
    banco.prisma,
    nucleo,
    push as any,
    voz as any,
    facial as any,
    auditoria as any,
    storage as any,
    undefined,
    undefined,
    undefined,
    undefined,
    delivery as any,
    encomendas as any,
  );
  acoes.agora = () => relogio.t;
  // O cadastro da visita (Pessoas + Visitas) tem spec própria; aqui só conta quando é pedido.
  const cadastro = {
    cadastrarDoPedido: jest.fn(async () => null),
    recusaDoPedido: jest.fn(async () => null),
    jaEntrouPeloConvite: jest.fn(async () => false),
    bloqueioDoPedido: jest.fn(async () => null),
    registrarBloqueio: jest.fn(async () => undefined),
  };
  const pedidos = new InterfonePedidosService(
    banco.prisma,
    nucleo,
    acoes,
    push as any,
    realtime as any,
    storage as any,
    voz as any,
    cadastro as any,
  );
  pedidos.agora = () => relogio.t;
  const esperar = () => nucleo.ociosos();
  comoDateTime0(banco.prisma);
  return { ...banco, push, voz, realtime, facial, storage, auditoria, cadastro, delivery, encomendas, nucleo, acoes, pedidos, relogio, esperar };
}

/**
 * Como o MySQL com DATETIME(0): a data gravada perde os milissegundos (arredonda para o segundo).
 * Sem isto o banco falso guarda o milissegundo e esconde comparação por igualdade que no banco
 * real nunca casa.
 */
function comoDateTime0(prisma: any) {
  const arred = (v: unknown) => (v instanceof Date ? new Date(Math.round(v.getTime() / 1000) * 1000) : v);
  for (const modelo of ['interfone_Chamadas', 'interfone_Pedidos']) {
    for (const op of ['create', 'update', 'updateMany']) {
      const original = prisma[modelo][op].getMockImplementation();
      prisma[modelo][op].mockImplementation(async (a: any) =>
        original({ ...a, data: Object.fromEntries(Object.entries(a?.data ?? {}).map(([k, v]) => [k, arred(v)])) }),
      );
    }
  }
}

type M = ReturnType<typeof montar>;

/** Chamada atendida pela central (operadora 5), com foto do visitante. */
async function chamada(
  m: M,
  o: {
    tipo?: string;
    estado?: string;
    apto?: number | null;
    facial?: number | null;
    encerrada_em?: Date | null;
    foto?: string | null;
    created_at?: Date;
  } = {},
): Promise<number> {
  const c = await m.prisma.interfone_Chamadas.create({
    data: {
      id_condominio: 1,
      tipo: o.tipo ?? 'facial_unidade',
      estado: o.estado ?? 'atendida',
      id_apartamento: o.apto === undefined ? 100 : o.apto,
      id_facial: o.facial === undefined ? 12 : o.facial,
      atendida_em: new Date(AGORA - 20_000),
      atendida_por_tipo: 'central',
      atendida_por_id: 5,
      id_operador_central: 5,
      destino: 'central',
      foto: o.foto === undefined ? 'interfone/fotos/1.jpg' : o.foto,
      encerrada_em: o.encerrada_em ?? null,
      created_at: o.created_at ?? new Date(AGORA - MIN),
    },
  });
  return c.id;
}

function entrada(idChamada: number, o: Record<string, any> = {}) {
  return { idChamada, idApartamento: 100, nome: 'Rodrigo', motivo: 'Entrega de móveis', tipo: 'entrega' as const, origem: 'central' as const, ...o };
}

const pedidoRow = (m: M, id: number) => m.tabelas['interfone_Pedidos'].find((p: any) => p.id === id);
const chamadaRow = (m: M, id: number) => m.tabelas['interfone_Chamadas'].find((c: any) => c.id === id);

/** Encerra a chamada agora (relógio do teste). */
function encerrar(m: M, id: number) {
  Object.assign(chamadaRow(m, id), { estado: 'encerrada', resultado: 'atendida_central', encerrada_em: new Date(m.relogio.t) });
}

describe('pedido do portão — criar', () => {
  it('criar manda push aos moradores da unidade e emite interfone:pedido', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const r = await m.pedidos.criar(entrada(idChamada));
    await m.esperar();

    expect(r).toEqual({
      id: expect.any(Number),
      estado: 'pendente',
      nome_falado: 'Rodrigo',
      motivo: 'Entrega de móveis',
      tipo: 'entrega',
      mensagem: null,
      respondido_por_nome: null,
      respondido_em: null,
      esperado_hoje: false,
      portao_aberto: false,
      alcance: null,
    });
    // Copia a foto da chamada.
    expect(pedidoRow(m, r.id)).toMatchObject({
      id_chamada: idChamada,
      id_condominio: 1,
      id_apartamento: 100,
      origem: 'central',
      estado: 'pendente',
      foto: 'interfone/fotos/1.jpg',
    });
    expect(m.push.pedido).toHaveBeenCalledTimes(1);
    expect(m.push.pedido).toHaveBeenCalledWith(r.id, [7, 8], {
      id_chamada: idChamada,
      unidade: 'Bloco A · Apto 106',
      condominio: 'Residencial Teste',
      portao: 'Portão social',
      nome: 'Rodrigo',
      motivo: 'Entrega de móveis',
      tipo: 'entrega',
      foto_url: 'interfone/fotos/1.jpg?assinada=1',
      cadastrar: false,
      documento: null,
      empresa: null,
      consentimento_rosto: null,
      esperado_hoje: false,
      // Card ao vivo: unidade, condomínio, hora e a foto como está guardada (não a assinada).
      card: {
        bloco: 'A',
        apto: '106',
        idCondominio: 1,
        solicitadoEm: expect.any(Date),
        fotoOrigem: 'interfone/fotos/1.jpg',
      },
    });
    const evento = { ...r, id_chamada: idChamada, id_condominio: 1 };
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:pedido', evento);
    expect(m.realtime.emitirCentral).toHaveBeenCalledWith('interfone:pedido', evento);
    // Depois do push: alcance gravado no pedido e repetido no evento (apps novos e antigos).
    expect(pedidoRow(m, r.id)).toMatchObject({ alcance_apps: 2, alcance_antigos: 1 });
    const comAlcance = { ...evento, alcance: { apps: 2, antigos: 1 } };
    expect(m.realtime.emitirPortaria).toHaveBeenLastCalledWith(1, 'interfone:pedido', comAlcance);
    expect(m.realtime.emitirCentral).toHaveBeenLastCalledWith('interfone:pedido', comAlcance);
    await expect(m.pedidos.ultimoDaChamada(idChamada)).resolves.toMatchObject({ alcance: { apps: 2, antigos: 1 } });
  });

  it('foto que chega depois do pedido (snapshot do facial atrasado) vai no push e fica no pedido', async () => {
    const m = montar();
    const idChamada = await chamada(m, { foto: null });
    // O snapshot fica pronto entre criar o pedido e montar o push.
    const original = m.nucleo.moradoresDaUnidade.bind(m.nucleo);
    jest.spyOn(m.nucleo, 'moradoresDaUnidade').mockImplementation(async (id: number) => {
      chamadaRow(m, idChamada).foto = 'interfone/fotos/tarde.jpg';
      return original(id);
    });
    const r = await m.pedidos.criar(entrada(idChamada));
    await m.esperar();
    expect(m.push.pedido).toHaveBeenCalledWith(r.id, [7, 8], expect.objectContaining({ foto_url: 'interfone/fotos/tarde.jpg?assinada=1' }));
    expect(pedidoRow(m, r.id).foto).toBe('interfone/fotos/tarde.jpg');
  });

  it('sem foto atual na chamada, o push usa a que o pedido guardou', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    jest.spyOn(m.nucleo, 'moradoresDaUnidade').mockImplementation(async () => {
      chamadaRow(m, idChamada).foto = null;
      return [7, 8];
    });
    const r = await m.pedidos.criar(entrada(idChamada));
    await m.esperar();
    expect(m.push.pedido).toHaveBeenCalledWith(r.id, [7, 8], expect.objectContaining({ foto_url: 'interfone/fotos/1.jpg?assinada=1' }));
  });

  it('condomínio sem central contratada: o evento vai só para a portaria do prédio', async () => {
    const m = montar({ central: 0 });
    const idChamada = await chamada(m);
    await m.pedidos.criar(entrada(idChamada));
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:pedido', expect.anything());
    expect(m.realtime.emitirCentral).not.toHaveBeenCalled();
  });

  // Auditoria 12/12 (C14): chamada do facial direcionada a porteiros escolhidos — o pedido não vaza para os outros.
  it('chamada com porteiros escolhidos: interfone:pedido só nas salas deles (criar, alcance e resposta); a central segue igual', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    chamadaRow(m, idChamada).porteiros_ids = '[11]';
    const p = await m.pedidos.criar(entrada(idChamada));
    await m.pedidos.responder(p.id, 7, 'negar');
    await m.esperar();
    expect(m.realtime.emitirPortaria).not.toHaveBeenCalled();
    const ev = expect.objectContaining({ id: p.id, id_chamada: idChamada, id_condominio: 1 });
    expect(m.realtime.emitirPorteiros).toHaveBeenCalledWith([11], 'interfone:pedido', ev);
    // criar, alcance depois do push e a resposta: as três pela lista.
    expect(m.realtime.emitirPorteiros).toHaveBeenCalledTimes(3);
    expect(m.realtime.emitirCentral).toHaveBeenCalledTimes(3);
  });

  it('entrada inválida → 400 sem gravar nada (nome vazio, tipo desconhecido, origem desconhecida)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    await expect(m.pedidos.criar(entrada(idChamada, { nome: '   ' }))).rejects.toMatchObject({ status: 400 });
    await expect(m.pedidos.criar(entrada(idChamada, { tipo: 'mudanca' }))).rejects.toMatchObject({ status: 400 });
    await expect(m.pedidos.criar(entrada(idChamada, { origem: 'morador' }))).rejects.toMatchObject({ status: 400 });
    expect(m.tabelas['interfone_Pedidos']).toHaveLength(0);
    expect(m.push.pedido).not.toHaveBeenCalled();
  });

  it('B13: motivo com CPF (pedido da central ou gravado antes da máscara) chega mascarado ao app do morador', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const r = await m.pedidos.criar(entrada(idChamada, { origem: 'central', motivo: 'visita, CPF 529.982.247-25' }));
    await m.esperar();
    await expect(m.pedidos.paraApp(r.id, 7)).resolves.toMatchObject({ motivo: 'visita, CPF ***.***.*47-25' });
    const resposta = await m.pedidos.responder(r.id, 7, 'negar');
    expect(resposta).toMatchObject({ motivo: 'visita, CPF ***.***.*47-25' });
  });

  // Lente segurança-LGPD (12/12): a prova do consentimento é JSON — nunca fatiada em 500 (ficava ilegível e o
  // vinculoDoPedido a descartava calado). Maior que a coluna ou ilegível: descartada, com log sem o conteúdo.
  it('prova do consentimento: JSON até 500 grava; maior ou ilegível → null (com log), o pedido sai', async () => {
    const m = montar();
    const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const ok = JSON.stringify({ versao: 'voz-2026-12-12', rosto: 'sim', idade: 'tenho 30' });
    const base = { origem: 'ia', tipo: 'visita', consentimentoRosto: true } as const;
    const a = await m.pedidos.criar(entrada(await chamada(m), { ...base, consentimentoProva: ok }));
    expect(pedidoRow(m, a.id).consentimento_prova).toBe(ok);
    const longa = JSON.stringify({ versao: 'v', rosto: 'x'.repeat(600), idade: 'y' });
    const b = await m.pedidos.criar(entrada(await chamada(m), { ...base, consentimentoProva: longa }));
    expect(pedidoRow(m, b.id).consentimento_prova ?? null).toBeNull();
    const c = await m.pedidos.criar(entrada(await chamada(m), { ...base, consentimentoProva: '{"versao":"v","rosto":"cort' }));
    expect(pedidoRow(m, c.id).consentimento_prova ?? null).toBeNull();
    expect(aviso.mock.calls.filter((x) => /prova do consentimento/.test(String(x[0])))).toHaveLength(2);
    expect(JSON.stringify(aviso.mock.calls)).not.toMatch(/xxxx|cort/);
    aviso.mockRestore();
  });

  // C16 (lente segurança-LGPD, 12/12): o app das lojas não lê esperado_hoje — o servidor põe o selo no motivo
  // EXIBIDO ao app (GET do pedido, resposta do autorizar, histórico); o motivo gravado e o das salas ficam limpos.
  it('C16 app antigo: com esperado_hoje, o app recebe "Convite de hoje · <motivo>" (e motivo_sem_selo); nada gravado', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const r = await m.pedidos.criar(entrada(idChamada, { origem: 'ia', motivo: 'Visita', tipo: 'visita', esperadoHoje: true }));
    await m.esperar();
    expect(pedidoRow(m, r.id)).toMatchObject({ motivo: 'Visita', esperado_hoje: 1 });
    expect(r).toMatchObject({ motivo: 'Visita', esperado_hoje: true });
    await expect(m.pedidos.paraApp(r.id, 7)).resolves.toMatchObject({ motivo: 'Convite de hoje · Visita', motivo_sem_selo: 'Visita', esperado_hoje: true });
    await expect(m.pedidos.responder(r.id, 7, 'autorizar')).resolves.toMatchObject({ motivo: 'Convite de hoje · Visita' });
    await m.esperar();
    expect((await m.acoes.historico(7, 100)).find((i: any) => i.id === idChamada)).toMatchObject({ motivo: 'Convite de hoje · Visita' });
    expect(pedidoRow(m, r.id).motivo).toBe('Visita');
    // Sem motivo: só o selo. Sem esperado_hoje: o motivo como veio, sem campo novo.
    const id2 = await chamada(m);
    const r2 = await m.pedidos.criar(entrada(id2, { origem: 'ia', motivo: null, tipo: 'visita', esperadoHoje: true }));
    await expect(m.pedidos.paraApp(r2.id, 7)).resolves.toMatchObject({ motivo: 'Convite de hoje' });
    const id3 = await chamada(m);
    const r3 = await m.pedidos.criar(entrada(id3, { origem: 'ia', motivo: 'Visita', tipo: 'visita' }));
    const app3 = await m.pedidos.paraApp(r3.id, 7);
    expect(app3.motivo).toBe('Visita');
    expect(app3).not.toHaveProperty('motivo_sem_selo');
  });

  it('pedido da IA guarda documento, empresa e cadastrar; só os moradores da unidade veem (push e GET do app), nunca as salas', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const r = await m.pedidos.criar(
      entrada(idChamada, { origem: 'ia', tipo: 'visita', nome: 'Carlos Souza', documento: '  12.345.678-9 ', empresa: '  Mercado   Livre ', cadastrar: true }),
    );
    await m.esperar();
    expect(pedidoRow(m, r.id)).toMatchObject({
      origem: 'ia',
      nome_falado: 'Carlos Souza',
      documento: '12.345.678-9',
      empresa: 'Mercado Livre',
      cadastrar: 1,
      id_visita: null,
    });
    // O cadastro (Pessoas/Visitas) só acontece ao autorizar: criar não cria nada.
    expect(m.tabelas['pessoas']).toHaveLength(0);
    expect(m.tabelas['visitas']).toHaveLength(0);
    // O morador precisa saber, antes de autorizar, que autorizar também cadastra o visitante.
    expect(m.push.pedido).toHaveBeenCalledWith(
      r.id,
      [7, 8],
      // Auditoria 01/12 B13: ao celular vai o documento mascarado; o inteiro fica só no servidor.
      expect.objectContaining({ cadastrar: true, documento: '***6789', empresa: 'Mercado Livre' }),
    );
    await expect(m.pedidos.paraApp(r.id, 7)).resolves.toMatchObject({ cadastrar: true, documento: '***6789', empresa: 'Mercado Livre' });
    // Resposta do morador (app) também traz (mascarado); a central, o console e a IA não.
    const resposta = await m.pedidos.responder(r.id, 7, 'negar');
    expect(resposta).toMatchObject({ cadastrar: true, documento: '***6789', empresa: 'Mercado Livre' });
    expect(JSON.stringify([m.push.pedido.mock.calls, resposta])).not.toContain('12.345');
    await m.esperar();
    for (const saida of [
      r,
      m.realtime.emitirPortaria.mock.calls,
      m.realtime.emitirCentral.mock.calls,
      await m.pedidos.ultimoDaChamada(idChamada),
      await m.pedidos.situacaoParaIa(idChamada),
    ]) {
      const json = JSON.stringify(saida);
      expect(json).not.toContain('12.345');
      expect(json).not.toContain('Mercado');
      expect(json).not.toContain('cadastrar');
    }
  });

  it('cadastrar só vale para visita e serviço: entrega e outro só abrem uma vez (nada vai ao app como cadastro)', async () => {
    const m = montar();
    for (const tipo of ['entrega', 'outro'] as const) {
      const r = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo, cadastrar: true }));
      expect(pedidoRow(m, r.id).cadastrar).toBe(0);
      await expect(m.pedidos.paraApp(r.id, 7)).resolves.toMatchObject({ cadastrar: false });
    }
    await m.esperar();
    for (const c of m.push.pedido.mock.calls as any[]) expect(c[2].cadastrar).toBe(false);
  });

  it('pedido da central: o app vê cadastrar false, sem documento nem empresa', async () => {
    const m = montar();
    const r = await m.pedidos.criar(entrada(await chamada(m)));
    await expect(m.pedidos.paraApp(r.id, 8)).resolves.toMatchObject({ cadastrar: false, documento: null, empresa: null });
  });

  it('sem documento, empresa e cadastrar (o pedido da central): null, null e 0; longos são cortados; lixo vira null', async () => {
    const m = montar();
    const id1 = await chamada(m);
    const r1 = await m.pedidos.criar(entrada(id1));
    expect(pedidoRow(m, r1.id)).toMatchObject({ documento: null, empresa: null, cadastrar: 0 });
    const id2 = await chamada(m);
    const r2 = await m.pedidos.criar(entrada(id2, { origem: 'ia', documento: '9'.repeat(80), empresa: 'E'.repeat(200), cadastrar: 'sim' }));
    expect(pedidoRow(m, r2.id)).toMatchObject({ documento: '9'.repeat(50), empresa: 'E'.repeat(120), cadastrar: 0 });
    const id3 = await chamada(m);
    const r3 = await m.pedidos.criar(entrada(id3, { origem: 'ia', documento: 123, empresa: '   ', cadastrar: false }));
    expect(pedidoRow(m, r3.id)).toMatchObject({ documento: null, empresa: null, cadastrar: 0 });
  });

  it('nome e motivo longos são cortados nos tamanhos das colunas', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const r = await m.pedidos.criar(entrada(idChamada, { nome: 'N'.repeat(300), motivo: 'M'.repeat(400) }));
    expect(r.nome_falado).toHaveLength(120);
    expect(r.motivo).toHaveLength(255);
  });

  it('chamada encerrada → 409; inexistente → 404; já há pedido pendente na chamada → 409 pedido_pendente', async () => {
    const m = montar();
    const fim = await chamada(m, { estado: 'encerrada', encerrada_em: new Date(AGORA - 10_000) });
    await expect(m.pedidos.criar(entrada(fim))).rejects.toMatchObject({ status: 409 });
    await expect(m.pedidos.criar(entrada(999))).rejects.toMatchObject({ status: 404 });
    const ativa = await chamada(m);
    await m.pedidos.criar(entrada(ativa));
    await expect(m.pedidos.criar(entrada(ativa, { nome: 'Outro' }))).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'pedido_pendente' },
    });
    expect(m.tabelas['interfone_Pedidos']).toHaveLength(1);
  });

  it('chamada com unidade: o pedido não vai para outra unidade (400); facial_portaria aceita unidade do condomínio e recusa a de outro (403)', async () => {
    const m = montar();
    const comUnidade = await chamada(m);
    await expect(m.pedidos.criar(entrada(comUnidade, { idApartamento: 200 }))).rejects.toMatchObject({ status: 400 });
    const portaria = await chamada(m, { tipo: 'facial_portaria', apto: null });
    await expect(m.pedidos.criar(entrada(portaria, { idApartamento: 900 }))).rejects.toMatchObject({ status: 403 });
    await expect(m.pedidos.criar(entrada(portaria, { idApartamento: 12345 }))).rejects.toMatchObject({ status: 404 });
    const r = await m.pedidos.criar(entrada(portaria, { idApartamento: 200 }));
    await m.esperar();
    expect(pedidoRow(m, r.id).id_apartamento).toBe(200);
    expect(m.push.pedido).toHaveBeenCalledWith(r.id, [9], expect.objectContaining({ unidade: 'Bloco A · Apto 201', portao: 'Portão social' }));
  });
});

describe('pedido do portão — responder', () => {
  it('autorizar abre o portão uma vez e marca autorizado', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 30_000;
    const r = await m.pedidos.responder(p.id, 7, 'autorizar');

    expect(r).toMatchObject({ id: p.id, estado: 'autorizado', respondido_por_nome: 'Ana Morador', portao_aberto: true });
    expect(r.respondido_em).toBe(new Date(AGORA + 30_000).toISOString());
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ origem: 'interfone' }));
    expect(pedidoRow(m, p.id)).toMatchObject({ estado: 'autorizado', respondido_por_id: 7, respondido_por_nome: 'Ana Morador' });
    expect(chamadaRow(m, idChamada)).toMatchObject({
      porta_aberta_em: new Date(AGORA + 30_000),
      porta_aberta_por_nome: 'Ana Morador',
      porta_aberta_como: 'agente',
    });
    expect(m.auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        modulo: 'interfone',
        id_condominio: 1,
        entidade_id: idChamada,
        autor_id: 7,
        autor_tipo: 'user',
        descricao: expect.stringContaining('aberto por autorização do morador Ana Morador (pedido do interfone)'),
      }),
    );
  });

  it('autorizar não exige que o morador tenha atendido a chamada (a central atendeu)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(p.id, 8, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: true });
    expect(chamadaRow(m, idChamada).atendida_por_tipo).toBe('central');
  });

  it('Review Focus 4: autorizar de novo → 409 pedido_respondido sem abrir', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    await m.pedidos.responder(p.id, 7, 'autorizar');
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_respondido' } });
    await expect(m.pedidos.responder(p.id, 8, 'autorizar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_respondido' } });
    await expect(m.pedidos.responder(p.id, 8, 'negar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_respondido' } });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    expect(pedidoRow(m, p.id)).toMatchObject({ estado: 'autorizado', respondido_por_id: 7 });
  });

  it('negado não autoriza depois (409 pedido_respondido sem abrir)', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    await m.pedidos.responder(p.id, 8, 'negar');
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_respondido' } });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('Review Focus 4: autorizar 6 min depois do fim da chamada → 409 pedido_expirado sem abrir', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    encerrar(m, idChamada);
    m.relogio.t = AGORA + 6 * MIN;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_expirado' } });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(m.voz.dtmf).not.toHaveBeenCalled();
    expect(pedidoRow(m, p.id).estado).toBe('expirado');
    expect(chamadaRow(m, idChamada).porta_aberta_em).toBeNull();
    // Expirado não volta: outro morador também recebe 409 pedido_expirado.
    await expect(m.pedidos.responder(p.id, 8, 'negar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_expirado' } });
  });

  it('a janela de ABRIR conta do fim da chamada: 50 s depois do fim ainda abre', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 2 * MIN;
    encerrar(m, idChamada);
    m.relogio.t = AGORA + 2 * MIN + 50_000;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('P4 (seg 11/12): 4 min depois do fim o Autorizar fica gravado, mas o portão NÃO abre (só até 60 s do fim)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 2 * MIN;
    encerrar(m, idChamada);
    m.relogio.t = AGORA + 6 * MIN;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: false });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(m.voz.dtmf).not.toHaveBeenCalled();
    expect(chamadaRow(m, idChamada).porta_aberta_em).toBeNull();
  });

  it('chamada ainda ativa: a janela é "agora" (abre mesmo com o pedido criado há mais de 5 min)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 6 * MIN;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
  });

  it('chamada encerrada sem horário de fim gravado: expira (falha fechado)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    Object.assign(chamadaRow(m, idChamada), { estado: 'encerrada', encerrada_em: null });
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_expirado' } });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('Review Focus 4: morador de outra unidade → 403 sem abrir nem mudar o pedido', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    await expect(m.pedidos.responder(p.id, 9, 'autorizar')).rejects.toMatchObject({ status: 403 });
    await expect(m.pedidos.responder(p.id, 0, 'autorizar')).rejects.toMatchObject({ status: 403 });
    await expect(m.pedidos.responder(p.id, 9, 'negar')).rejects.toMatchObject({ status: 403 });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(pedidoRow(m, p.id).estado).toBe('pendente');
  });

  it('pedido inexistente → 404', async () => {
    const m = montar();
    await expect(m.pedidos.responder(999, 7, 'autorizar')).rejects.toMatchObject({ status: 404 });
  });

  it('módulo desligado no meio do pedido → 403 sem abrir', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    m.tabelas['condominios'][0].interfone_ativo = 0;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 403, response: { motivo: 'modulo_desligado' } });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(pedidoRow(m, p.id).estado).toBe('pendente');
  });

  it('negar com mensagem rápida grava a mensagem e não abre', async () => {
    const m = montar();
    expect(MENSAGENS_RAPIDAS).toEqual(['Já desço', 'Deixe na portaria', 'Volte mais tarde']);
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    const r = await m.pedidos.responder(p.id, 8, 'negar', '  Deixe na portaria ');
    expect(r).toMatchObject({ estado: 'negado', mensagem: 'Deixe na portaria', respondido_por_nome: 'Bruno Morador', portao_aberto: false });
    expect(pedidoRow(m, p.id)).toMatchObject({ estado: 'negado', mensagem: 'Deixe na portaria', respondido_por_id: 8 });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(m.voz.dtmf).not.toHaveBeenCalled();
    expect(chamadaRow(m, idChamada).porta_aberta_em).toBeNull();
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('mensagem livre até 120 caracteres; acima disso → 400; decisão desconhecida → 400 (nada muda)', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    await expect(m.pedidos.responder(p.id, 7, 'negar', 'x'.repeat(121))).rejects.toMatchObject({ status: 400 });
    await expect(m.pedidos.responder(p.id, 7, 'talvez' as any)).rejects.toMatchObject({ status: 400 });
    expect(pedidoRow(m, p.id).estado).toBe('pendente');
    await expect(m.pedidos.responder(p.id, 7, 'autorizar', 'y'.repeat(120))).resolves.toMatchObject({ mensagem: 'y'.repeat(120) });
  });

  it('dois moradores autorizam ao mesmo tempo → exatamente um abre; o outro recebe 409 pedido_respondido', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    const rs = await Promise.allSettled([m.pedidos.responder(p.id, 7, 'autorizar'), m.pedidos.responder(p.id, 8, 'autorizar')]);
    const ok = rs.filter((r) => r.status === 'fulfilled');
    const falhas = rs.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(falhas).toHaveLength(1);
    expect(falhas[0].reason).toMatchObject({ status: 409, response: { motivo: 'pedido_respondido' } });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    expect(m.auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('autorizar e negar ao mesmo tempo → só uma decisão vale; abre no máximo uma vez', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    const rs = await Promise.allSettled([m.pedidos.responder(p.id, 8, 'negar'), m.pedidos.responder(p.id, 7, 'autorizar')]);
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const estado = pedidoRow(m, p.id).estado;
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(estado === 'autorizado' ? 1 : 0);
  });

  it('push pedido_fim aos outros moradores depois da resposta e interfone:pedido com o estado novo', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    m.realtime.emitirPortaria.mockClear();
    m.realtime.emitirCentral.mockClear();
    await m.pedidos.responder(p.id, 7, 'negar', 'Volte mais tarde');
    await m.esperar();
    expect(m.push.pedidoFim).toHaveBeenCalledTimes(1);
    expect(m.push.pedidoFim).toHaveBeenCalledWith(p.id, [8]);
    const ev = expect.objectContaining({ id: p.id, estado: 'negado', mensagem: 'Volte mais tarde', id_chamada: idChamada, id_condominio: 1 });
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:pedido', ev);
    expect(m.realtime.emitirCentral).toHaveBeenCalledWith('interfone:pedido', ev);
  });

  it('pedido que expira na resposta também fecha a tela nos outros celulares', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    encerrar(m, idChamada);
    m.relogio.t = AGORA + 10 * MIN;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409 });
    await m.esperar();
    expect(m.push.pedidoFim).toHaveBeenCalledWith(p.id, [8]);
    expect(m.realtime.emitirCentral).toHaveBeenCalledWith('interfone:pedido', expect.objectContaining({ id: p.id, estado: 'expirado' }));
  });

  it('chamada sem portão do facial (portaria_unidade, unidade_portaria): pedido é criado, autorizar não abre nada', async () => {
    for (const tipo of ['portaria_unidade', 'unidade_portaria']) {
      const m = montar();
      const idChamada = await chamada(m, { tipo, facial: null });
      const p = await m.pedidos.criar(entrada(idChamada));
      expect(p.estado).toBe('pendente');
      await m.esperar();
      expect(m.push.pedido).toHaveBeenCalledWith(p.id, [7, 8], expect.objectContaining({ portao: 'Portaria' }));
      const r = await m.pedidos.responder(p.id, 7, 'autorizar');
      expect(r).toMatchObject({ estado: 'autorizado', portao_aberto: false });
      expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
      expect(m.voz.dtmf).not.toHaveBeenCalled();
      expect(chamadaRow(m, idChamada).porta_aberta_em).toBeNull();
    }
  });

  it('agente falhou e sem DTMF: autorizado, mas portao_aberto false e nada gravado na chamada', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: false });
    expect(chamadaRow(m, idChamada).porta_aberta_em).toBeNull();
    // Não tenta de novo: o pedido já foi respondido.
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409 });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('agente falhou com DTMF configurado e a chamada ativa → abre pelo DTMF', async () => {
    const m = montar({ dtmf: '#1' });
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    expect(m.voz.dtmf).toHaveBeenCalledWith(idChamada, '#1');
    expect(chamadaRow(m, idChamada).porta_aberta_como).toBe('dtmf');
  });

  it('facial_portaria: o morador da unidade escolhida pela central autoriza e abre o portão da chamada', async () => {
    const m = montar();
    const idChamada = await chamada(m, { tipo: 'facial_portaria', apto: null });
    const p = await m.pedidos.criar(entrada(idChamada, { idApartamento: 200 }));
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 403 });
    await expect(m.pedidos.responder(p.id, 9, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.anything());
  });

  // Auditoria 12/12 (C13): a chamada sem unidade resolvida pela central entra no histórico de quem autorizou.
  it('facial_portaria: a unidade vai para a chamada só quando o morador AUTORIZA (negado deixa a central pedir a outra)', async () => {
    const m = montar();
    const idChamada = await chamada(m, { tipo: 'facial_portaria', apto: null });
    const a = await m.pedidos.criar(entrada(idChamada));
    expect(chamadaRow(m, idChamada).id_apartamento).toBeNull();
    await m.pedidos.responder(a.id, 7, 'negar');
    // Negado: a chamada segue sem unidade e a central ainda pode pedir à unidade certa.
    expect(chamadaRow(m, idChamada).id_apartamento).toBeNull();
    const b = await m.pedidos.criar(entrada(idChamada, { idApartamento: 200 }));
    await m.pedidos.responder(b.id, 9, 'autorizar');
    await m.esperar();
    expect(chamadaRow(m, idChamada).id_apartamento).toBe(200);
    // Aparece no histórico e no detalhe de quem autorizou; não no da unidade que negou.
    expect((await m.acoes.historico(9, 200)).map((i) => i.id)).toEqual([idChamada]);
    await expect(m.acoes.detalheParaApp(idChamada, 9, 200)).resolves.toMatchObject({ id: idChamada });
    await expect(m.acoes.detalheParaApp(idChamada, 7, 100)).rejects.toMatchObject({ status: 404 });
    expect(await m.acoes.historico(7, 100)).toEqual([]);
    // Lente regressão (12/12): a unidade gravada pelo autorizar da central não trava a chamada — o entregador
    // com volumes para duas unidades segue na mesma ligação; a chamada fica com a primeira que autorizou.
    const c = await m.pedidos.criar(entrada(idChamada, { idApartamento: 100 }));
    await m.pedidos.responder(c.id, 7, 'autorizar');
    await m.esperar();
    expect(pedidoRow(m, c.id)).toMatchObject({ id_apartamento: 100, estado: 'autorizado' });
    expect(chamadaRow(m, idChamada).id_apartamento).toBe(200);
  });

  // Lente regressão (12/12): só a unidade fixada pela IA (fixarUnidade) trava os outros pedidos da chamada.
  it('facial_portaria: unidade fixada pela IA (sem pedido autorizado da central) segue travando outra unidade', async () => {
    const m = montar();
    const idChamada = await chamada(m, { tipo: 'facial_portaria', apto: 200 });
    await expect(m.pedidos.criar(entrada(idChamada, { idApartamento: 100 }))).rejects.toMatchObject({ status: 400 });
    // Pedido da IA autorizado na unidade dela também não destrava.
    const a = await m.pedidos.criar(entrada(idChamada, { idApartamento: 200, origem: 'ia' }));
    await m.pedidos.responder(a.id, 9, 'autorizar');
    await m.esperar();
    await expect(m.pedidos.criar(entrada(idChamada, { idApartamento: 100 }))).rejects.toMatchObject({ status: 400 });
  });

  it('facial_unidade: autorizar nunca troca a unidade da chamada', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    await m.pedidos.responder(p.id, 7, 'autorizar');
    expect(chamadaRow(m, idChamada).id_apartamento).toBe(100);
  });

  it('pedido da central (cadastrar = 0) não cria registro em Pessoas/Visitas nem libera PIN', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const a = await m.pedidos.criar(entrada(idChamada));
    await m.pedidos.responder(a.id, 7, 'autorizar');
    const idOutra = await chamada(m);
    const b = await m.pedidos.criar(entrada(idOutra));
    await m.pedidos.responder(b.id, 8, 'negar', 'Já desço');
    await m.esperar();
    expect(m.cadastro.cadastrarDoPedido).not.toHaveBeenCalled();
    for (const modelo of ['pessoas', 'visitas', 'visitantes', 'deliveryAtendimentos', 'facial_Devices', 'apartamentos_Users', 'users', 'moradores']) {
      for (const op of ['create', 'update', 'updateMany', 'delete', 'deleteMany']) {
        expect({ modelo, op, n: m.prisma[modelo][op].mock.calls.length }).toEqual({ modelo, op, n: 0 });
      }
    }
    // Só o pedido e a chamada (porta aberta) mudam.
    const escritos = Object.keys(m.tabelas).filter((t) =>
      ['create', 'update', 'updateMany', 'delete', 'deleteMany'].some((op) => m.prisma[t][op].mock.calls.length > 0),
    );
    expect(escritos.sort()).toEqual(['interfone_Chamadas', 'interfone_Pedidos']);
    expect(m.tabelas['pessoas']).toHaveLength(0);
    expect(m.tabelas['visitas']).toHaveLength(0);
  });
});

describe('pedido do portão — cadastro da visita (decisão do dono de 28/11)', () => {
  it('pedido da IA (cadastrar = 1): autorizar pede o cadastro uma vez, depois de abrir; negar e expirar não pedem', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const a = await m.pedidos.criar(entrada(idChamada, { origem: 'ia', tipo: 'visita', cadastrar: true }));
    await m.pedidos.responder(a.id, 7, 'autorizar');
    await expect(m.pedidos.responder(a.id, 8, 'autorizar')).rejects.toMatchObject({ status: 409 });
    await m.esperar();
    expect(m.cadastro.cadastrarDoPedido).toHaveBeenCalledTimes(1);
    expect(m.cadastro.cadastrarDoPedido).toHaveBeenCalledWith(a.id);
    expect(m.facial.abrirDispositivoInterno.mock.invocationCallOrder[0]).toBeLessThan(m.cadastro.cadastrarDoPedido.mock.invocationCallOrder[0]);

    const b = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', cadastrar: true }));
    await m.pedidos.responder(b.id, 7, 'negar');
    const idVelha = await chamada(m);
    const c = await m.pedidos.criar(entrada(idVelha, { origem: 'ia', tipo: 'visita', cadastrar: true }));
    encerrar(m, idVelha);
    m.relogio.t = AGORA + 6 * MIN;
    await expect(m.pedidos.responder(c.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409 });
    await m.esperar();
    expect(m.cadastro.cadastrarDoPedido).toHaveBeenCalledTimes(1);
  });

  it('o cadastro que falha não muda a resposta do morador', async () => {
    const m = montar();
    m.cadastro.cadastrarDoPedido.mockRejectedValueOnce(new Error('banco fora'));
    const p = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', cadastrar: true }));
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: true });
    await m.esperar();
  });
});

describe('pedido do portão — o evento da abertura leva o visitante e o morador (bancada 29/11)', () => {
  it('visita: o nome dito, visitante, sem id_pessoa (a Pessoa ainda não existe) e a marca do pedido', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', nome: 'Carlos Souza', cadastrar: true }));
    await m.pedidos.responder(p.id, 7, 'autorizar');
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      idPessoa: null,
      nomePessoa: 'Carlos Souza',
      credencial: `interfone:pedido:${p.id}`,
      refs: { origem: 'portaria_virtual', id_pedido: p.id, id_chamada: expect.any(Number) },
    });
  });

  it('entrega: o entregador e a empresa, sem id_pessoa; serviço: prestador', async () => {
    const m = montar();
    const e = await m.pedidos.criar(entrada(await chamada(m), { nome: 'Rodrigo', tipo: 'entrega', empresa: 'iFood' }));
    await m.pedidos.responder(e.id, 7, 'autorizar');
    expect(m.facial.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, expect.objectContaining({ tipoPessoa: 'entregador', idPessoa: null, nomePessoa: 'Rodrigo · iFood' }));
    const s = await m.pedidos.criar(entrada(await chamada(m), { nome: 'Paulo Eletricista', tipo: 'servico' }));
    await m.pedidos.responder(s.id, 7, 'autorizar');
    expect(m.facial.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, expect.objectContaining({ tipoPessoa: 'prestador', nomePessoa: 'Paulo Eletricista' }));
  });

  it('pedido já com a visita (convite): a Pessoa da visita no evento e a entrada marcada (só se vazia)', async () => {
    const m = montar();
    m.tabelas['pessoas'].push({ id: 2000002, id_condominio: 1, nome: 'Carlos Eduardo Souza', tipo_pessoa: 'visitante' });
    m.tabelas['visitas'].push(
      { id: 1000072, id_condominio: 1, id_apartamento: 100, id_pessoa: 2000002, data_entrada: null, data_saida: null },
      { id: 1000073, id_condominio: 1, id_apartamento: 100, id_pessoa: 2000002, data_entrada: new Date(AGORA - 3_600_000), data_saida: null },
    );
    const p = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', nome: 'Carlos Souza', cadastrar: true }));
    pedidoRow(m, p.id).id_visita = 1000072;
    m.relogio.t = AGORA + 30_000;
    await m.pedidos.responder(p.id, 7, 'autorizar');
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ tipoPessoa: 'visitante', idPessoa: 2000002, nomePessoa: 'Carlos Eduardo Souza' }));
    expect(m.tabelas['visitas'].find((v: any) => v.id === 1000072).data_entrada).toEqual(new Date(AGORA + 30_000));

    // Visita que já tinha entrada: não é sobrescrita.
    const q = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', nome: 'Carlos Souza', cadastrar: true }));
    pedidoRow(m, q.id).id_visita = 1000073;
    await m.pedidos.responder(q.id, 7, 'autorizar');
    expect(m.tabelas['visitas'].find((v: any) => v.id === 1000073).data_entrada).toEqual(new Date(AGORA - 3_600_000));
  });

  it('o portão não abriu: a entrada da visita fica vazia', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    m.tabelas['visitas'].push({ id: 1000072, id_condominio: 1, id_apartamento: 100, id_pessoa: null, data_entrada: null, data_saida: null });
    const p = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', cadastrar: true }));
    pedidoRow(m, p.id).id_visita = 1000072;
    await m.pedidos.responder(p.id, 7, 'autorizar');
    expect(m.tabelas['visitas'][0].data_entrada).toBeNull();
  });

  it('pelo DTMF: a abertura externa leva o mesmo visitante e a marca do pedido', async () => {
    const m = montar({ dtmf: '#' });
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const p = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', tipo: 'visita', nome: 'Carlos Souza', cadastrar: true }));
    await m.pedidos.responder(p.id, 7, 'autorizar');
    expect(m.facial.registrarAberturaExterna).toHaveBeenCalledWith(12, expect.objectContaining({ nomePessoa: 'Carlos Souza', credencial: `interfone:pedido:${p.id}`, nota: 'DTMF' }));
  });
});

describe('pedido do portão — consultas', () => {
  it('GET do app: morador da unidade vê o resumo; outro → 403; inexistente → 404', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    const { alcance: _alcance, ...semAlcance } = p;
    // O app vê também se autorizar cadastra o visitante (pedido da central: não).
    await expect(m.pedidos.paraApp(p.id, 8)).resolves.toEqual({ ...semAlcance, cadastrar: false, documento: null, empresa: null, consentimento_rosto: null });
    await expect(m.pedidos.paraApp(p.id, 9)).rejects.toMatchObject({ status: 403 });
    await expect(m.pedidos.paraApp(999, 7)).rejects.toMatchObject({ status: 404 });
  });

  it('M5: pedido de antes do vínculo (morador novo da unidade) → 404; o morador antigo segue vendo', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m), { origem: 'ia', documento: '12.345.678-9', cadastrar: true, tipo: 'visita' }));
    pedidoRow(m, p.id).created_at = new Date(AGORA - 86_400_000);
    m.tabelas['apartamentos_Users'].find((v: any) => v.id_user === 8).created_at = new Date(AGORA - 3_600_000);
    await expect(m.pedidos.paraApp(p.id, 8)).rejects.toMatchObject({ status: 404 });
    await expect(m.pedidos.paraApp(p.id, 7)).resolves.toMatchObject({ id: p.id });
    await expect(m.pedidos.paraApp(p.id, 9)).rejects.toMatchObject({ status: 403 });
  });

  it('M5: vínculo atualizado (mudou de unidade) depois do pedido → 404; vencimento passado não corta', async () => {
    const m = montar();
    const p = await m.pedidos.criar(entrada(await chamada(m)));
    pedidoRow(m, p.id).created_at = new Date(AGORA - 5 * 86_400_000);
    const v = m.tabelas['apartamentos_Users'].find((x: any) => x.id_user === 8);
    v.created_at = new Date(AGORA - 20 * 86_400_000);
    v.updated_at = new Date(AGORA - 2 * 86_400_000);
    await expect(m.pedidos.paraApp(p.id, 8)).rejects.toMatchObject({ status: 404 });
    v.updated_at = null;
    v.vencimento = new Date(AGORA - 10 * 86_400_000);
    await expect(m.pedidos.paraApp(p.id, 8)).resolves.toMatchObject({ id: p.id });
  });

  it('GET do app: pendente com a chamada encerrada há mais de 5 min aparece expirado', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada));
    encerrar(m, idChamada);
    m.relogio.t = AGORA + 4 * MIN;
    await expect(m.pedidos.paraApp(p.id, 7)).resolves.toMatchObject({ estado: 'pendente' });
    m.relogio.t = AGORA + 6 * MIN;
    await expect(m.pedidos.paraApp(p.id, 7)).resolves.toMatchObject({ estado: 'expirado' });
  });

  it('último pedido da chamada (para o contexto da central), com o primeiro nome de quem respondeu', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    await expect(m.pedidos.ultimoDaChamada(idChamada)).resolves.toBeNull();
    const a = await m.pedidos.criar(entrada(idChamada, { nome: 'Primeiro' }));
    await m.pedidos.responder(a.id, 7, 'negar', 'Já desço');
    const b = await m.pedidos.criar(entrada(idChamada, { nome: 'Segundo' }));
    await expect(m.pedidos.ultimoDaChamada(idChamada)).resolves.toMatchObject({ id: b.id, nome_falado: 'Segundo', estado: 'pendente' });
    await m.pedidos.responder(b.id, 7, 'autorizar');
    await expect(m.pedidos.ultimoDaChamada(idChamada)).resolves.toMatchObject({
      id: b.id,
      estado: 'autorizado',
      respondido_por_nome: 'Ana',
      portao_aberto: true,
    });
  });
});

describe('pedido do portão — correções da revisão (uma abertura por chamada, limite, vencidos, teto)', () => {
  it('segundo pedido autorizado na mesma chamada não abre de novo (ja_aberto_por_pedido)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const a = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(a.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    m.relogio.t = AGORA + 30_000;
    const b = await m.pedidos.criar(entrada(idChamada, { nome: 'Acompanhante' }));
    await expect(m.pedidos.responder(b.id, 8, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: false });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    await expect(m.acoes.abrirPorPedido(idChamada, { uid: 7, nome: 'Ana' })).resolves.toEqual({ ok: false, motivo: 'ja_aberto_por_pedido' });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('duas aberturas por pedido ao mesmo tempo na mesma chamada → só uma aciona o portão', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const rs = await Promise.all([
      m.acoes.abrirPorPedido(idChamada, { uid: 7, nome: 'Ana' }),
      m.acoes.abrirPorPedido(idChamada, { uid: 8, nome: 'Bruno' }),
    ]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => !r.ok)).toEqual([{ ok: false, motivo: 'ja_aberto_por_pedido' }]);
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('pedido que não conseguiu abrir (agente fora, sem DTMF) não gasta a abertura da chamada', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const idChamada = await chamada(m);
    const a = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(a.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: false });
    const b = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(b.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(2);
  });

  it('a abertura do operador não conta como abertura por pedido (o pedido ainda abre uma vez)', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    await m.acoes.abrir(idChamada, { papel: 'central', uid: 5, nome: 'Olga' }, { codigo: 'entrega' });
    const a = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(a.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(2);
  });

  it('no máximo 3 pedidos por chamada: o 4º → 409 limite_pedidos sem push', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    for (let i = 0; i < 3; i++) {
      const p = await m.pedidos.criar(entrada(idChamada, { nome: `Visitante ${i}` }));
      await m.pedidos.responder(p.id, 7, 'negar');
    }
    await expect(m.pedidos.criar(entrada(idChamada, { nome: 'Quarto' }))).rejects.toMatchObject({
      status: 409,
      response: { motivo: 'limite_pedidos' },
    });
    await m.esperar();
    expect(m.tabelas['interfone_Pedidos']).toHaveLength(3);
    expect(m.push.pedido).toHaveBeenCalledTimes(3);
  });

  it('criar duas vezes ao mesmo tempo (clique duplo) → um pedido pendente e um push só', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const rs = await Promise.allSettled([m.pedidos.criar(entrada(idChamada)), m.pedidos.criar(entrada(idChamada))]);
    await m.esperar();
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const falha = rs.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(falha?.reason).toMatchObject({ status: 409, response: { motivo: 'pedido_pendente' } });
    expect(m.tabelas['interfone_Pedidos']).toHaveLength(1);
    expect(m.push.pedido).toHaveBeenCalledTimes(1);
  });

  it('rotina de vencidos: pendente de chamada encerrada há mais de 5 min vira expirado, fecha a tela e avisa o console', async () => {
    const m = montar();
    const idVencida = await chamada(m);
    const vencido = await m.pedidos.criar(entrada(idVencida));
    const idViva = await chamada(m);
    const vivo = await m.pedidos.criar(entrada(idViva, { nome: 'Ainda vale' }));
    encerrar(m, idVencida);
    m.realtime.emitirCentral.mockClear();
    m.relogio.t = AGORA + 5 * MIN + 1_000;
    await expect(m.pedidos.expirarVencidos()).resolves.toBe(1);
    await m.esperar();
    expect(pedidoRow(m, vencido.id).estado).toBe('expirado');
    expect(pedidoRow(m, vivo.id).estado).toBe('pendente');
    expect(m.push.pedidoFim).toHaveBeenCalledWith(vencido.id, [7, 8]);
    expect(m.realtime.emitirCentral).toHaveBeenCalledWith('interfone:pedido', expect.objectContaining({ id: vencido.id, estado: 'expirado' }));
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:pedido', expect.objectContaining({ id: vencido.id, estado: 'expirado' }));
    // Segunda passada não repete nada.
    await expect(m.pedidos.expirarVencidos()).resolves.toBe(0);
    await m.esperar();
    expect(m.push.pedidoFim).toHaveBeenCalledTimes(1);
  });

  it('rotina de vencidos: chamada ainda "ativa" criada há mais de 15 min também expira o pedido', async () => {
    const m = montar();
    const idChamada = await chamada(m, { created_at: new Date(AGORA - 14 * MIN) });
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 2 * MIN;
    await expect(m.pedidos.expirarVencidos()).resolves.toBe(1);
    expect(pedidoRow(m, p.id).estado).toBe('expirado');
  });

  it('rodada de vencidos: sem condomínio com central contratada não pega o lock nem consulta os pedidos (reconfere a cada 5 min)', async () => {
    const m = montar();
    // GET_LOCK/RELEASE_LOCK do executarComLock (o banco falso não tem $queryRaw).
    m.prisma.$queryRaw = jest.fn(async () => [{ ok: 1 }]);
    for (const c of m.tabelas['condominios']) c.central_contratada = 0;
    const expirar = jest.spyOn(m.pedidos, 'expirarVencidos');
    await m.pedidos.rodadaVencidos();
    await m.pedidos.rodadaVencidos();
    expect(expirar).not.toHaveBeenCalled();
    expect(m.prisma.interfone_Pedidos.findMany).not.toHaveBeenCalled();
    expect(m.prisma.$queryRaw).not.toHaveBeenCalled();
    // A consulta "há central?" fica em cache: uma só nas duas rodadas.
    expect(m.prisma.condominios.findFirst).toHaveBeenCalledTimes(1);

    // Contratou a central: dentro dos 5 min ainda pula; depois volta a rodar.
    m.tabelas['condominios'][0].central_contratada = 1;
    m.relogio.t = AGORA + 4 * MIN;
    await m.pedidos.rodadaVencidos();
    expect(expirar).not.toHaveBeenCalled();
    m.relogio.t = AGORA + 5 * MIN + 1_000;
    await m.pedidos.rodadaVencidos();
    expect(expirar).toHaveBeenCalledTimes(1);
  });

  it('rodada de vencidos: com central contratada roda como antes; erro ao conferir não deixa de rodar', async () => {
    const m = montar();
    m.prisma.$queryRaw = jest.fn(async () => [{ ok: 1 }]);
    const expirar = jest.spyOn(m.pedidos, 'expirarVencidos');
    await m.pedidos.rodadaVencidos();
    expect(expirar).toHaveBeenCalledTimes(1);

    const m2 = montar();
    m2.prisma.$queryRaw = jest.fn(async () => [{ ok: 1 }]);
    m2.prisma.condominios.findFirst.mockRejectedValueOnce(new Error('banco fora'));
    const expirar2 = jest.spyOn(m2.pedidos, 'expirarVencidos');
    await expect(m2.pedidos.rodadaVencidos()).resolves.toBeUndefined();
    expect(expirar2).toHaveBeenCalledTimes(1);
  });

  it('rotina de vencidos nunca lança (banco fora)', async () => {
    const m = montar();
    m.prisma.interfone_Pedidos.findMany.mockRejectedValueOnce(new Error('banco fora'));
    await expect(m.pedidos.expirarVencidos()).resolves.toBe(0);
  });

  it('teto absoluto: nunca abre depois de 15 min da criação da chamada, mesmo com ela ativa', async () => {
    const m = montar();
    const idChamada = await chamada(m, { created_at: new Date(AGORA - 10 * MIN) });
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 5 * MIN + 1_000;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).rejects.toMatchObject({ status: 409, response: { motivo: 'pedido_expirado' } });
    await expect(m.acoes.abrirPorPedido(idChamada, { uid: 7, nome: 'Ana' })).resolves.toEqual({ ok: false, motivo: 'chamada_expirada' });
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  // Grave 14/12: o relé pode ter disparado e a resposta se perdido. A marca fica: o próximo pedido da chamada
  // não manda um segundo pulso (em motor de botão único ele para ou inverte o portão).
  it('pedido cuja abertura ficou incerta (tempo esgotado depois da entrega) mantém a marca: o próximo não abre de novo', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'Tempo esgotado: o agente local não respondeu.', incerto: true } as any);
    const idChamada = await chamada(m);
    const a = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(a.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: false });
    expect(chamadaRow(m, idChamada).pedido_aberto_em).not.toBeNull();
    m.relogio.t = AGORA + 30_000;
    await expect(m.acoes.abrirPorPedido(idChamada, { uid: 7, nome: 'Ana' })).resolves.toEqual({ ok: false, motivo: 'ja_aberto_por_pedido' });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('abrirPorPedido com abertura incerta devolve abertura_nao_confirmada', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'socket hang up', incerto: true } as any);
    const idChamada = await chamada(m);
    await expect(m.acoes.abrirPorPedido(idChamada, { uid: 7, nome: 'Ana' })).resolves.toEqual({ ok: false, motivo: 'abertura_nao_confirmada' });
  });

  it('teto absoluto: chamada criada há 15 min ou menos ainda abre', async () => {
    const m = montar();
    const idChamada = await chamada(m, { created_at: new Date(AGORA - 10 * MIN) });
    const p = await m.pedidos.criar(entrada(idChamada));
    m.relogio.t = AGORA + 5 * MIN;
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
  });
});

describe('pedido do portão — datas com milissegundo (DATETIME(0))', () => {
  it('pedido que não abriu libera a marca da chamada mesmo com o relógio fora do segundo cheio', async () => {
    const m = montar();
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const idChamada = await chamada(m);
    m.relogio.t = AGORA + 30_600;
    const a = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(a.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: false });
    expect(chamadaRow(m, idChamada).pedido_aberto_em).toBeNull();
    m.relogio.t = AGORA + 41_400;
    const b = await m.pedidos.criar(entrada(idChamada));
    await expect(m.pedidos.responder(b.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(2);
  });

  it('autorizar com o relógio fora do segundo cheio: portao_aberto true e respondido_em no segundo', async () => {
    for (const ms of [100, 499, 500, 999]) {
      const m = montar();
      const idChamada = await chamada(m);
      const p = await m.pedidos.criar(entrada(idChamada));
      m.relogio.t = AGORA + 30_000 + ms;
      const r = await m.pedidos.responder(p.id, 7, 'autorizar');
      expect({ ms, aberto: r.portao_aberto }).toEqual({ ms, aberto: true });
      expect(r.respondido_em).toBe(new Date(AGORA + 30_000).toISOString());
      await expect(m.pedidos.paraApp(p.id, 7)).resolves.toMatchObject({ portao_aberto: true });
    }
  });
});

describe('pedido do portão — entrega liberada vai para o Delivery (bancada 01/12)', () => {
  const IFOOD = { origem: 'ia', tipo: 'entrega', nome: 'João Garcia', empresa: 'iFood', motivo: 'iFood' };

  it('portaria virtual: entrega do iFood autorizada e portão aberto → um atendimento no Delivery, com o morador que autorizou', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada, IFOOD));
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: true });
    await m.esperar();
    expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledTimes(1);
    expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledWith({
      idChamada,
      idCondominio: 1,
      idApartamento: 100,
      empresa: 'iFood',
      nomeEntregador: 'João Garcia',
      motivo: 'iFood',
      instrucao: null,
      canal: 'portaria_virtual',
      liberadoPor: { tipo: 'morador', idUser: 7, nome: 'Ana Morador' },
    });
    expect(m.encomendas.registrarEntregaDoInterfone).not.toHaveBeenCalled();
  });

  it('dono 01/12: pacote (Mercado Livre) vai para Encomendas, não para o Delivery; "Deixe na portaria" vira a instrução', async () => {
    const m = montar();
    const idChamada = await chamada(m);
    const p = await m.pedidos.criar(entrada(idChamada, { origem: 'ia', tipo: 'entrega', nome: 'Rodrigo', empresa: 'Mercado Livre', motivo: 'pacote' }));
    await m.pedidos.responder(p.id, 7, 'autorizar', 'Deixe na portaria');
    await m.esperar();
    expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(m.encomendas.registrarEntregaDoInterfone).toHaveBeenCalledWith(
      expect.objectContaining({ idChamada, empresa: 'Mercado Livre', nomeEntregador: 'Rodrigo', instrucao: 'portaria', canal: 'portaria_virtual' }),
    );
  });

  it('dono 01/12: comida com "Deixe na portaria" vai ao Delivery com a instrução; "Já desço" não é instrução', async () => {
    const m = montar();
    const a = await m.pedidos.criar(entrada(await chamada(m), IFOOD));
    await m.pedidos.responder(a.id, 7, 'autorizar', 'Deixe na portaria');
    const b = await m.pedidos.criar(entrada(await chamada(m), IFOOD));
    await m.pedidos.responder(b.id, 7, 'autorizar', 'Já desço');
    await m.esperar();
    expect(m.delivery.registrarEntregaDoInterfone.mock.calls.map((c: any) => c[0].instrucao)).toEqual(['portaria', null]);
  });

  it('pedido da central: canal central; facial_portaria: a unidade do pedido e o morador dela; empresa desconhecida → Encomendas', async () => {
    const m = montar();
    const idChamada = await chamada(m, { tipo: 'facial_portaria', apto: null });
    const p = await m.pedidos.criar(entrada(idChamada, { idApartamento: 200, nome: 'Rodrigo', empresa: null }));
    await m.pedidos.responder(p.id, 9, 'autorizar');
    await m.esperar();
    expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(m.encomendas.registrarEntregaDoInterfone).toHaveBeenCalledWith(
      expect.objectContaining({ idChamada, idApartamento: 200, empresa: null, nomeEntregador: 'Rodrigo', canal: 'central', liberadoPor: { tipo: 'morador', idUser: 9, nome: 'Carla Vizinha' } }),
    );
  });

  it('não vai para o Delivery: visita/serviço, negado, ou portão que não abriu', async () => {
    const m = montar();
    const v = await m.pedidos.criar(entrada(await chamada(m), { tipo: 'visita', nome: 'Carlos' }));
    await m.pedidos.responder(v.id, 7, 'autorizar');
    const s = await m.pedidos.criar(entrada(await chamada(m), { tipo: 'servico', nome: 'Paulo' }));
    await m.pedidos.responder(s.id, 7, 'autorizar');
    const n = await m.pedidos.criar(entrada(await chamada(m), IFOOD));
    await m.pedidos.responder(n.id, 7, 'negar');
    m.facial.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, erro: 'agente offline', incerto: false } as any);
    const f = await m.pedidos.criar(entrada(await chamada(m), IFOOD));
    await expect(m.pedidos.responder(f.id, 7, 'autorizar')).resolves.toMatchObject({ portao_aberto: false });
    await m.esperar();
    expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    expect(m.encomendas.registrarEntregaDoInterfone).not.toHaveBeenCalled();
  });

  it('o Delivery fora do ar não atrapalha a resposta ao morador nem a abertura', async () => {
    const m = montar();
    m.delivery.registrarEntregaDoInterfone.mockRejectedValueOnce(new Error('banco fora'));
    const p = await m.pedidos.criar(entrada(await chamada(m), IFOOD));
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: true });
    await m.esperar();
  });
});


// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): o morador assiste à portaria virtual pelo app e pode
// assumir a conversa. Quem assumiu vira o dono do pedido.
describe('pedido do portão — observar e assumir', () => {
  const SEGREDO = 'segredo-de-voz-com-32-caracteres!!';
  const antes = { t: process.env['VOZ_TOKEN_SECRET'], u: process.env['VOZ_TURN_SECRET'] };
  beforeAll(() => {
    process.env['VOZ_TOKEN_SECRET'] = SEGREDO;
    process.env['VOZ_TURN_SECRET'] = 'turn-de-teste';
  });
  afterAll(() => {
    process.env['VOZ_TOKEN_SECRET'] = antes.t;
    process.env['VOZ_TURN_SECRET'] = antes.u;
  });

  async function pedidoNaIa(m: M, estado = 'ia') {
    const idChamada = await chamada(m, { estado });
    const r = await m.pedidos.criar(entrada(idChamada, { origem: 'ia' }));
    await m.esperar();
    const card = { encerrarDeOutros: jest.fn(async () => undefined), respondido: jest.fn(async () => undefined), expirou: jest.fn(async () => undefined), encerrar: jest.fn(async () => undefined) };
    (m.pedidos as any).cardAoVivo = card;
    return { idChamada, id: r.id, card };
  }

  it('observar com a IA na linha: token de observador (morador, modo observar) e o pedido; fica na auditoria', async () => {
    const m = montar();
    const { idChamada, id } = await pedidoNaIa(m);
    const r: any = await m.pedidos.observar(id, 7);
    expect(r.ao_vivo).toBe(true);
    expect(r.pedido).toMatchObject({ id, estado: 'pendente', nome_falado: 'Rodrigo' });
    const claims = verificarTokenVoz(r.entrada.token, SEGREDO, Math.floor(m.relogio.t / 1000));
    expect(claims).toMatchObject({ cid: idChamada, papel: 'morador', uid: 7, modo: 'observar' });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'INTERFONE_OBSERVAR', entidade_id: idChamada, autor_id: 7 }));
  });

  it('observar sem a IA na linha (chamada atendida/encerrada): só o pedido, sem token', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m, 'atendida');
    const r: any = await m.pedidos.observar(id, 7);
    expect(r).toEqual({ ao_vivo: false, pedido: expect.objectContaining({ id }) });
  });

  it('observar: sem vínculo com a unidade → 403; pedido já respondido → 409', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    await expect(m.pedidos.observar(id, 9)).rejects.toMatchObject({ status: 403 });
    await m.pedidos.responder(id, 8, 'negar');
    await expect(m.pedidos.observar(id, 7)).rejects.toMatchObject({ status: 409 });
  });

  it('assumir: manda à voz, grava o dono, fecha o card dos outros e audita', async () => {
    const m = montar();
    const { idChamada, id, card } = await pedidoNaIa(m);
    const r: any = await m.pedidos.assumir(id, 7);
    expect(m.voz.assumir).toHaveBeenCalledWith(idChamada, 7);
    expect(pedidoRow(m, id)).toMatchObject({ assumido_por_id: 7, assumido_em: expect.any(Date), estado: 'pendente' });
    expect(r).toMatchObject({ id, estado: 'pendente' });
    expect(card.encerrarDeOutros).toHaveBeenCalledWith('portao', id, 7);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'INTERFONE_ASSUMIR', entidade_id: idChamada, autor_id: 7 }));
  });

  it('assumir de novo pelo mesmo morador vale; outro morador depois → 409 pedido_assumido', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    await m.pedidos.assumir(id, 7);
    await m.pedidos.assumir(id, 7);
    await expect(m.pedidos.assumir(id, 8)).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ motivo: 'pedido_assumido' }) });
  });

  it('a voz não deixou assumir (não estava assistindo): 409 nao_observando e o pedido volta a não ter dono', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    m.voz.assumir.mockResolvedValueOnce('recusado');
    await expect(m.pedidos.assumir(id, 7)).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ motivo: 'nao_observando' }) });
    expect(pedidoRow(m, id).assumido_por_id).toBeNull();
  });

  // Teste real 14/12: a voz respondeu erro (500) — não assumiu. O app não pode mostrar a conversa.
  it('a voz respondeu erro: 503 voz_falhou e o pedido volta a não ter dono', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    m.voz.assumir.mockResolvedValueOnce('erro');
    await expect(m.pedidos.assumir(id, 7)).rejects.toMatchObject({ status: 503, response: expect.objectContaining({ motivo: 'voz_falhou' }) });
    expect(pedidoRow(m, id).assumido_por_id).toBeNull();
    expect(m.auditoria.registrar).not.toHaveBeenCalledWith(expect.objectContaining({ acao: 'INTERFONE_ASSUMIR' }));
  });

  // Revisão final (14/12): sem resposta da voz (timeout/rede) ela pode ter assumido — o dono fica.
  it('a voz não respondeu (timeout): o morador segue dono do pedido', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    m.voz.assumir.mockResolvedValueOnce('falha');
    await expect(m.pedidos.assumir(id, 7)).resolves.toMatchObject({ id, estado: 'pendente' });
    expect(pedidoRow(m, id).assumido_por_id).toBe(7);
  });

  // Revisão final (14/12): o Responder de outro morador que leu o pedido antes de alguém assumir não passa.
  it('responder de outro morador em corrida com o assumir: 409 pedido_assumido e o pedido segue pendente', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    const p: any = m.pedidos;
    const nomeOriginal = p.nomeDoMorador.bind(p);
    p.nomeDoMorador = async (u: number) => {
      // Entre a leitura e a troca do Responder de B (8), A (7) assume.
      pedidoRow(m, id).assumido_por_id = 7;
      return nomeOriginal(u);
    };
    await expect(m.pedidos.responder(id, 8, 'autorizar')).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ motivo: 'pedido_assumido' }) });
    expect(pedidoRow(m, id).estado).toBe('pendente');
  });

  it('assumir com a IA fora da linha → 409 ia_saiu, sem chamar a voz', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m, 'atendida');
    await expect(m.pedidos.assumir(id, 7)).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ motivo: 'ia_saiu' }) });
    expect(m.voz.assumir).not.toHaveBeenCalled();
  });

  it('depois de assumir, só o dono responde: outro morador → 409 pedido_assumido', async () => {
    const m = montar();
    const { id } = await pedidoNaIa(m);
    await m.pedidos.assumir(id, 7);
    await expect(m.pedidos.responder(id, 8, 'autorizar')).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ motivo: 'pedido_assumido' }) });
    await m.pedidos.responder(id, 7, 'negar');
    expect(pedidoRow(m, id).estado).toBe('negado');
  });

  it('observadores da chamada pelos eventos da voz: observando entra, observador_saiu sai, encerrada limpa', async () => {
    const m = montar();
    const idChamada = await chamada(m, { estado: 'ia' });
    await m.nucleo.evento(idChamada, { evento: 'observando', uid: 7 } as any);
    await m.nucleo.evento(idChamada, { evento: 'observando', uid: 8 } as any);
    expect(await m.nucleo.observadoresDaChamada(idChamada)).toEqual([7, 8]);
    await m.nucleo.evento(idChamada, { evento: 'observador_saiu', uid: 7 } as any);
    expect(await m.nucleo.observadoresDaChamada(idChamada)).toEqual([8]);
    await expect(m.nucleo.evento(idChamada, { evento: 'observando', uid: 0 } as any)).rejects.toMatchObject({ status: 400 });
    await m.nucleo.evento(idChamada, { evento: 'encerrada', resultado: 'atendida_ia', duracao_s: 30 } as any);
    expect(await m.nucleo.observadoresDaChamada(idChamada)).toEqual([]);
  });
});

// 14/12 (spec 2026-12-14-ia-convite-pin): o pedido autorizado pelo PIN do convite.
describe('pedido do portão — autorizado pelo PIN do convite', () => {
  async function pedidoDoConvite(m: M) {
    const idChamada = await chamada(m, { estado: 'ia' });
    (m.push as any).entrouPeloConvite = jest.fn(async () => undefined);
    const r = await m.pedidos.criar(entrada(idChamada, { origem: 'ia', tipo: 'visita', nome: 'Carlos Eduardo Souza', cadastrar: true, semAviso: true }));
    return { idChamada, id: r.id };
  }

  it('criar com semAviso não manda o push do pedido', async () => {
    const m = montar();
    await pedidoDoConvite(m);
    await m.esperar();
    expect(m.push.pedido).not.toHaveBeenCalled();
  });

  it('autorizarPeloConvite: autorizado pelo "Convite (PIN)", abre, cadastra e avisa os moradores', async () => {
    const m = montar();
    const { id } = await pedidoDoConvite(m);
    (m as any).cadastro.completarPeloConvite = jest.fn(async () => 77);
    const r = await m.pedidos.autorizarPeloConvite(id, 77);
    await m.esperar();
    expect(r).toBe('aberto');
    expect(pedidoRow(m, id)).toMatchObject({ estado: 'autorizado', respondido_por_nome: 'Convite (PIN)' });
    expect(pedidoRow(m, id).respondido_por_id ?? null).toBeNull();
    expect(m.facial.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    // Revisão 14/12 (crítico 2): só a Visita do convite; nunca o cadastro que cria Visita nova.
    expect((m as any).cadastro.completarPeloConvite).toHaveBeenCalledWith(id, 77);
    expect((m as any).cadastro.cadastrarDoPedido).not.toHaveBeenCalled();
    expect((m.push as any).entrouPeloConvite).toHaveBeenCalledWith(expect.arrayContaining([7]), 'Carlos Eduardo Souza', id);
  });

  it('pessoa bloqueada com o PIN certo: não abre, o pedido fica negado e o bloqueio é registrado', async () => {
    const m = montar();
    const { id } = await pedidoDoConvite(m);
    (m as any).cadastro.bloqueioDoPedido.mockResolvedValueOnce({ id_pessoa: 9 });
    const r = await m.pedidos.autorizarPeloConvite(id);
    await m.esperar();
    expect(r).toBe('negado');
    expect(pedidoRow(m, id).estado).toBe('negado');
    expect(m.facial.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect((m as any).cadastro.registrarBloqueio).toHaveBeenCalled();
    expect((m.push as any).entrouPeloConvite).not.toHaveBeenCalled();
  });
});
