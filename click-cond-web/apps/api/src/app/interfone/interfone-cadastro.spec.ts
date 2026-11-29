import { TenantAccessService } from '../auth/tenant-access.service';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfonePedidosService } from './interfone-pedidos.service';
import { InterfoneCadastroService, CATEGORIA_PORTARIA_VIRTUAL } from './interfone-cadastro.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Decisão do dono (28/11 noite): a portaria virtual cadastra o visitante para o morador. Autorizar o
 * pedido da IA (cadastrar = 1) abre o portão uma vez (abrirPorPedido) E cria Pessoas + Visitas na
 * unidade, pelo VisitantesService.create de sempre (o mesmo que o app e o convite usam: PIN,
 * auditoria, rosto no facial). Janela de agora até 23:59:59 de Brasília, liberado, `user` = morador
 * que autorizou, foto da câmera do facial, categoria "Portaria virtual". Negar/expirar: nada.
 *
 * Usa as instâncias REAIS de VisitantesService, VisitasService, PessoasService e TenantAccessService
 * sobre o banco falso: prova a identidade (Pessoa reaproveitada pelo documento) de ponta a ponta.
 */

// 2026-11-27 14:05:30 em Brasília (sexta).
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 30);
/** 27/11/2026 23:59:59 em Brasília. */
const FIM_DO_DIA = new Date(Date.UTC(2026, 10, 28, 2, 59, 59));
const FOTO_INTERFONE = 'https://arquivos.exemplo/interfone/1-abc.jpg';
const FOTO_VISITANTE = 'https://arquivos.exemplo/visitantes/2-def.jpg';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

function montar(o: { pessoas?: any[]; visitas?: any[] } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      {
        id: 1,
        nome: 'Residencial Boa Vista',
        ativo: 1,
        interfone_contratado: 1,
        interfone_ativo: 1,
        central_contratada: 1,
        ia_portao_ativa: 1,
        interfone_toque_apto_s: 30,
        interfone_toque_portaria_s: 45,
        interfone_transferir: 1,
      },
    ],
    apartamentos: [
      { id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '1106' },
      { id: 200, id_condominio: 1, apto: '201', bloco: 'A', interfone_ramal: '201' },
    ],
    users: [
      { id: 7, name: 'Joaquim Pereira', phone: '17991234567', email: 'joaquim@exemplo.com.br', fcm_token: 'f7', interfone_receber: 1, notif_visitantes: 1 },
      { id: 8, name: 'Bruno Lima', fcm_token: 'f8', interfone_receber: 1, notif_visitantes: 1 },
      { id: 9, name: 'Carla Vizinha', fcm_token: 'f9', interfone_receber: 1, notif_visitantes: 1 },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 100, id_user: 7, vencimento: null },
      { id: 2, id_apto: 100, id_user: 8, vencimento: null },
      { id: 3, id_apto: 200, id_user: 9, vencimento: null },
    ],
    facial_Devices: [
      { id: 12, id_condominio: 1, nome: 'Portão social', ativo: 1, fabricante: 'intelbras', interfone_habilitado: 1, interfone_dtmf: null },
    ],
    pessoas: o.pessoas ?? [],
    visitas: o.visitas ?? [],
  });
  const push = {
    tocar: jest.fn(async () => ({ tocou: 2, semApp: 0, ids: [7, 8] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
    podemTocar: jest.fn(async (ids: number[]) => ids),
    podemReceberPedido: jest.fn(async (ids: number[]) => ids),
    pedido: jest.fn(async (_id: number, ids: number[]) => ({ ids, alcance: { apps: ids.length, antigos: 0 } })),
    pedidoFim: jest.fn(async () => undefined),
  };
  const voz = { portaria: jest.fn(async () => true), ia: jest.fn(async () => true), avisoIa: jest.fn(async () => true), dtmf: jest.fn(async () => true), encerrar: jest.fn(async () => true) };
  const realtime = { porteirosOnline: jest.fn(async () => false), centralOnline: jest.fn(async () => false), emitirPortaria: jest.fn(), emitirCentral: jest.fn() };
  // Portão (o abrirPorPedido) e cadastro facial (sync da Pessoa) são caminhos separados.
  const portao = { abrirDispositivoInterno: jest.fn(async () => ({ ok: true })), registrarAberturaExterna: jest.fn(async () => undefined) };
  const facialCadastro = { syncPessoa: jest.fn(async () => ({})), syncVisitante: jest.fn(async () => ({})) };
  const storage = {
    assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`),
    isDataUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:') && v.includes('base64,'),
    uploadDataUrl: jest.fn(async () => FOTO_VISITANTE),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
    ehArquivoDoBucket: () => false,
    normalizarUrl: (v: unknown) => v,
    lerArquivoBytes: jest.fn(async (u: string) => (u === FOTO_INTERFONE ? JPEG : null)),
  };
  const auditoria = { registrar: jest.fn(async () => 1) };
  const notifications = { sendPushNotification: jest.fn(async () => undefined), sendWhatsApp: jest.fn(async () => undefined) };
  const relogio = { t: AGORA };

  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => relogio.t;
  nucleo.dormir = async () => undefined;
  const acoes = new InterfoneAcoesService(banco.prisma, nucleo, push as any, voz as any, portao as any, auditoria as any, storage as any);
  acoes.agora = () => relogio.t;
  const pessoasService = new PessoasService(banco.prisma);
  const visitasService = new VisitasService(banco.prisma, pessoasService);
  const visitantes = new VisitantesService(
    banco.prisma,
    notifications as any,
    storage as any,
    facialCadastro as any,
    auditoria as any,
    new TenantAccessService(banco.prisma),
    realtime as any,
    visitasService,
  );
  const cadastro = new InterfoneCadastroService(banco.prisma, visitantes, storage as any);
  cadastro.agora = () => relogio.t;
  const pedidos = new InterfonePedidosService(banco.prisma, nucleo, acoes, push as any, realtime as any, storage as any, voz as any, cadastro);
  pedidos.agora = () => relogio.t;
  const esperar = () => nucleo.ociosos();
  return { ...banco, push, voz, portao, facialCadastro, storage, auditoria, notifications, nucleo, acoes, visitantes, cadastro, pedidos, relogio, esperar };
}

type M = ReturnType<typeof montar>;

/** Chamada na portaria virtual (A·106) com a foto do facial e o pedido da IA (cadastrar = 1). */
async function pedidoDaIa(m: M, o: { documento?: string | null; tipo?: string; nome?: string; cadastrar?: boolean; foto?: string | null } = {}) {
  const c = await m.prisma.interfone_Chamadas.create({
    data: {
      id_condominio: 1,
      tipo: 'facial_unidade',
      estado: 'ia',
      id_facial: 12,
      id_apartamento: 100,
      motivo_portaria: 'nao_atendeu',
      destino: 'central',
      ia_iniciada_em: new Date(AGORA - 30_000),
      foto: o.foto === undefined ? FOTO_INTERFONE : o.foto,
      created_at: new Date(AGORA - 60_000),
    },
  });
  const p = await m.pedidos.criar({
    idChamada: c.id,
    idApartamento: 100,
    nome: o.nome ?? 'Carlos Eduardo Souza',
    motivo: 'Visita',
    tipo: (o.tipo ?? 'visita') as any,
    origem: 'ia',
    documento: o.documento === undefined ? 'MG-12.345.678' : o.documento,
    empresa: null,
    cadastrar: o.cadastrar ?? true,
  });
  await m.esperar();
  return { idChamada: c.id, idPedido: p.id };
}

const pedidoRow = (m: M, id: number) => m.tabelas['interfone_Pedidos'].find((p: any) => p.id === id);

const antes = process.env['PESSOAS_MIGRATION_ENABLED'];
beforeEach(() => (process.env['PESSOAS_MIGRATION_ENABLED'] = 'true'));
afterAll(() => {
  if (antes === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
  else process.env['PESSOAS_MIGRATION_ENABLED'] = antes;
});

describe('portaria virtual — autorizar cadastra o visitante', () => {
  it('cria 1 Pessoa e 1 Visita (agora → 23:59:59 de Brasília, liberada, do morador que autorizou, foto do facial, categoria) e grava id_visita', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m);
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: true });
    await m.esperar();

    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(1);
    const pessoa = m.tabelas['pessoas'][0];
    const visita = m.tabelas['visitas'][0];
    expect(pessoa).toMatchObject({
      id_condominio: 1,
      nome: 'Carlos Eduardo Souza',
      doc_identificacao: 'MG12345678',
      tipo_pessoa: 'visitante',
      foto_pessoa: FOTO_VISITANTE,
    });
    expect(visita).toMatchObject({
      id_pessoa: pessoa.id,
      id_condominio: 1,
      id_apartamento: 100,
      user: 7,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      data_hora_inicio: new Date(Math.floor(AGORA / 1000) * 1000),
      data_hora_termino: FIM_DO_DIA,
      categorias: CATEGORIA_PORTARIA_VIRTUAL,
      codigo_acesso: expect.stringMatching(/^\d{6}$/),
    });
    // Sem auth_status: 'autorizado' faria a visita valer só 10 min (ver o relatório da Task 6).
    expect(visita.auth_status).toBeNull();
    expect(pedidoRow(m, idPedido).id_visita).toBe(visita.id);

    // Foto: a do facial, copiada para a pasta dos visitantes (a do interfone some em 90 dias).
    expect(m.storage.lerArquivoBytes).toHaveBeenCalledWith(FOTO_INTERFONE, expect.any(Number));
    expect(m.storage.uploadDataUrl).toHaveBeenCalledWith(`data:image/jpeg;base64,${JPEG.toString('base64')}`, 'visitantes');
    // Rosto no facial pelo fluxo de sempre (sync da Pessoa); o portão abriu uma vez só.
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(pessoa.id);
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    // Auditoria do cadastro em nome do morador.
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CREATE', modulo: 'visitantes', usuario_nome: 'Joaquim Pereira', entidade_id: visita.id }));
  });

  it('dois aparelhos autorizam ao mesmo tempo → uma visita só e o portão abre uma vez', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m);
    const r = await Promise.allSettled([m.pedidos.responder(idPedido, 7, 'autorizar'), m.pedidos.responder(idPedido, 8, 'autorizar')]);
    await m.esperar();
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    // Cadastrar de novo o mesmo pedido não cria outra.
    await expect(m.cadastro.cadastrarDoPedido(idPedido)).resolves.toBe(m.tabelas['visitas'][0].id);
    expect(m.tabelas['visitas']).toHaveLength(1);
  });

  it('negar e expirar não criam nada', async () => {
    const m = montar();
    const a = await pedidoDaIa(m);
    await m.pedidos.responder(a.idPedido, 7, 'negar', 'Volte mais tarde');
    const b = await pedidoDaIa(m);
    m.relogio.t = AGORA + 16 * 60_000;
    await expect(m.pedidos.responder(b.idPedido, 7, 'autorizar')).rejects.toMatchObject({ status: 409 });
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(0);
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(pedidoRow(m, a.idPedido).id_visita).toBeNull();
    expect(pedidoRow(m, b.idPedido).id_visita).toBeNull();
    // Pedido negado também não cadastra se alguém chamar o cadastro direto.
    await expect(m.cadastro.cadastrarDoPedido(a.idPedido)).resolves.toBeNull();
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('documento já cadastrado no condomínio reaproveita a Pessoa (o mesmo rosto)', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos E. Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' }],
      visitas: [{ id: 60, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, liberado: 0, data_saida: new Date(AGORA - 86_400_000), data_entrada: new Date(AGORA - 90_000_000) }],
    });
    const { idPedido } = await pedidoDaIa(m, { documento: 'mg 12.345.678' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(2);
    const nova = m.tabelas['visitas'].find((v: any) => v.id !== 60);
    expect(nova).toMatchObject({ id_pessoa: 50, id_apartamento: 100, user: 7, liberado: 1 });
    expect(pedidoRow(m, idPedido).id_visita).toBe(nova.id);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
  });

  it('CPF com dígito errado (a IA ouviu mal): cadastra sem o documento', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { documento: '123.456.789-00' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['pessoas'][0].doc_identificacao).toBeNull();
  });

  it('serviço vira prestador; sem foto da câmera cadastra sem rosto', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { tipo: 'servico', foto: null, documento: null });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas'][0]).toMatchObject({ is_prestador: 1, is_visitante: 0 });
    expect(m.tabelas['pessoas'][0]).toMatchObject({ tipo_pessoa: 'prestador', foto_pessoa: null });
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  });

  it('pedido da central (cadastrar = 0) só abre o portão', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { cadastrar: false });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });

  it('autorizar às 23:59:59 ainda cria uma janela válida (início antes do fim)', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m);
    m.relogio.t = FIM_DO_DIA.getTime() + 400;
    // A chamada ainda está ativa (criada há menos de 15 min no relógio novo).
    m.tabelas['interfone_Chamadas'][0].created_at = new Date(m.relogio.t - 60_000);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    const v = m.tabelas['visitas'][0];
    expect(v.data_hora_termino).toEqual(FIM_DO_DIA);
    expect(v.data_hora_inicio.getTime()).toBeLessThan(FIM_DO_DIA.getTime());
  });

  it('cadastro que falha (visitante bloqueado) não desfaz a autorização nem o portão aberto', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', bloqueado: 1 }] });
    const { idPedido } = await pedidoDaIa(m);
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado', portao_aberto: true });
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(pedidoRow(m, idPedido)).toMatchObject({ estado: 'autorizado', id_visita: null });
  });

  it('sem a migração Pessoas/Visitas ligada, não cadastra (nunca escreve no cadastro antigo)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
    const m = montar();
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.prisma.visitantes.create).not.toHaveBeenCalled();
    expect(pedidoRow(m, idPedido).id_visita).toBeNull();
  });

  it('a situação para a IA diz que cadastrou, sem nada do morador nem do cadastro', async () => {
    const m = montar();
    const { idChamada, idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    const s = await m.pedidos.situacaoParaIa(idChamada);
    expect(s).toEqual({ estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: true });
  });
});
