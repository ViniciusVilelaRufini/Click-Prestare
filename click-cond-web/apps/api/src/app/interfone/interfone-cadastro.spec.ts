jest.mock('../common/storage/fotos-sem-referencia', () => ({
  ...jest.requireActual('../common/storage/fotos-sem-referencia'),
  apagarFotosSemReferencia: jest.fn(async () => ({ apagadas: 0, mantidas: 0, falhas: 0 })),
}));
import { apagarFotosSemReferencia } from '../common/storage/fotos-sem-referencia';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { mantemLiberadoNaSaida } from '../visitantes/visitantes.service';
import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfonePedidosService } from './interfone-pedidos.service';
import { InterfoneIaService } from './interfone-ia.service';
import {
  InterfoneCadastroService,
  CATEGORIA_PORTARIA_VIRTUAL,
  CATEGORIA_PORTARIA_INTERFONE,
  CATEGORIA_MORADOR_INTERFONE,
  declarantePortaria,
  declaranteMorador,
  type EntradaCadastroPortaria,
  type EntradaCadastroMorador,
} from './interfone-cadastro.service';
import { criarBancoFalso } from './banco-falso.spec';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { POLITICA_VERSAO } from '../consentimentos/consentimentos.service';

/**
 * Decisão do dono (28/11 noite): a portaria virtual cadastra o visitante para o morador. Autorizar o
 * pedido da IA (cadastrar = 1) abre o portão uma vez (abrirPorPedido) E cria Pessoas + Visitas na
 * unidade pelo VisitasService.criarVisita (identidade pelo PessoasService) e o rosto pelo
 * FacialService.syncPessoa de sempre. Janela de agora até 23:59:59 de Brasília, liberada, `user` =
 * morador que autorizou, foto da câmera do facial, categoria "Portaria virtual", entrada gravada (o
 * portão abriu) e a liberação sobrevive à saída até 23:59. Negar/expirar: nada.
 *
 * Revisão da Task 6: o documento FALADO não é identidade forte — a Pessoa existente só é usada
 * quando o nome também bate, nunca tem nome/foto reescritos, e a visita aberta e vigente dela na
 * unidade é reaproveitada (nenhuma outra visita é revogada).
 *
 * Usa as instâncias REAIS de VisitasService e PessoasService sobre o banco falso.
 */

// 2026-11-27 14:05:30 em Brasília (sexta).
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 30);
/** 27/11/2026 23:59:59 em Brasília. */
const FIM_DO_DIA = new Date(Date.UTC(2026, 10, 28, 2, 59, 59));
/** Foto da chamada aprovada pela conferência do rosto (tirar_foto → pasta interfone/rosto). */
const FOTO_INTERFONE = 'https://arquivos.exemplo/interfone/rosto/1-abc.jpg';
/** Snapshot do começo da chamada: não passou pela conferência (bancada 29/11: rosto no canto). */
const SNAPSHOT_INICIO = 'https://arquivos.exemplo/interfone/1-inicio.jpg';
const FOTO_VISITANTE = 'https://arquivos.exemplo/visitantes/2-def.jpg';
/** Mesma pasta, mas fora do nosso bucket: nunca é foto aprovada. */
const FOTO_OUTRO_HOST = 'https://outro.exemplo/interfone/rosto/1-abc.jpg';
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
    lerArquivoBytes: jest.fn(async (u: string) =>
      u === FOTO_INTERFONE || u === SNAPSHOT_INICIO || u === FOTO_OUTRO_HOST || String(u).startsWith('https://arquivos.exemplo/visitantes/') ? JPEG : null,
    ),
    // Chave no NOSSO bucket (o host do storage); de outro host → null.
    chaveDoArquivo: (u: string) => (typeof u === 'string' && u.startsWith('https://arquivos.exemplo/') ? u.slice('https://arquivos.exemplo/'.length) : null),
  };
  const auditoria = { registrar: jest.fn(async () => 1) };
  const relogio = { t: AGORA };

  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => relogio.t;
  nucleo.dormir = async () => undefined;
  const acoes = new InterfoneAcoesService(banco.prisma, nucleo, push as any, voz as any, portao as any, auditoria as any, storage as any);
  acoes.agora = () => relogio.t;
  const pessoasService = new PessoasService(banco.prisma);
  const visitasService = new VisitasService(banco.prisma, pessoasService, auditoria as any);
  const consentimentos = new ConsentimentosTerceirosService(banco.prisma);
  const alertas = { alertar: jest.fn(async (..._a: any[]) => ({ entregue: true as const })) };
  const cadastro = new InterfoneCadastroService(banco.prisma, visitasService, facialCadastro as any, auditoria as any, storage as any, consentimentos, alertas as any);
  cadastro.agora = () => relogio.t;
  // Auditoria M1: a troca do rosto de uma Pessoa existente exige o CompareFaces (padrão: a mesma pessoa).
  const comparador = { semelhanca: jest.fn(async (_a: Buffer, _b: Buffer): Promise<number> => 99) };
  cadastro.comparador = comparador;
  const pedidos = new InterfonePedidosService(banco.prisma, nucleo, acoes, push as any, realtime as any, storage as any, voz as any, cadastro, alertas as any);
  pedidos.agora = () => relogio.t;
  const esperar = () => nucleo.ociosos();
  return { ...banco, push, voz, portao, facialCadastro, storage, auditoria, consentimentos, nucleo, acoes, cadastro, pedidos, alertas, comparador, relogio, esperar };
}

type M = ReturnType<typeof montar>;

/** Chamada na portaria virtual (A·106) com a foto do facial e o pedido da IA (cadastrar = 1). */
async function pedidoDaIa(
  m: M,
  o: {
    documento?: string | null;
    tipo?: string;
    nome?: string;
    nomeOuvido?: string | null;
    cadastrar?: boolean;
    foto?: string | null;
    consentimentoRosto?: boolean | null;
    consentimentoProva?: string | null;
  } = {},
) {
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
    nomeOuvido: o.nomeOuvido ?? null,
    motivo: 'Visita',
    tipo: (o.tipo ?? 'visita') as any,
    origem: 'ia',
    documento: o.documento === undefined ? 'MG-12.345.678' : o.documento,
    empresa: null,
    cadastrar: o.cadastrar ?? true,
    // Padrão: o visitante autorizou o rosto e disse ter 18 anos ou mais (I4).
    consentimentoRosto: o.consentimentoRosto === undefined ? true : o.consentimentoRosto,
    ...(o.consentimentoProva !== undefined ? { consentimentoProva: o.consentimentoProva } : {}),
  });
  await m.esperar();
  return { idChamada: c.id, idPedido: p.id };
}

const pedidoRow = (m: M, id: number) => m.tabelas['interfone_Pedidos'].find((p: any) => p.id === id);

const antes = process.env['PESSOAS_MIGRATION_ENABLED'];
beforeEach(() => {
  process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  (apagarFotosSemReferencia as jest.Mock).mockClear();
});
afterAll(() => {
  if (antes === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
  else process.env['PESSOAS_MIGRATION_ENABLED'] = antes;
});

describe('portaria virtual — autorizar cadastra o visitante', () => {
  // C06 (12/12): a declaração da portaria virtual não ligava a chamada nem o pedido, não tinha a fala
  // e levava a versão da política do app, não a do texto que o visitante ouviu.
  it('C06: a declaração grava o pedido, a chamada, a prova (falas mascaradas) e a versão das perguntas da voz', async () => {
    const m = montar();
    const prova = JSON.stringify({ versao: 'voz-2026-12-12', rosto: 'sim, pode', idade: 'tenho 25' });
    const { idChamada, idPedido } = await pedidoDaIa(m, { consentimentoProva: prova });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['consentimentos_Terceiros']).toEqual([
      expect.objectContaining({ aceito: 1, id_pedido: idPedido, id_chamada: idChamada, prova, versao: 'voz-2026-12-12' }),
    ]);
  });

  it('C06: pedido sem prova (voz antiga) — liga pedido e chamada e fica na versão da política', async () => {
    const m = montar();
    const { idChamada, idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    const [linha] = m.tabelas['consentimentos_Terceiros'];
    expect(linha).toMatchObject({ id_pedido: idPedido, id_chamada: idChamada, versao: POLITICA_VERSAO });
    expect(linha.prova ?? null).toBeNull();
  });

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
      // I1: o documento foi DITO, não conferido — a Pessoa nova nasce sem ele (fica só no pedido).
      doc_identificacao: null,
      tipo_pessoa: 'visitante',
      foto_pessoa: FOTO_VISITANTE,
    });
    expect(pedidoRow(m, idPedido).documento).toBe('MG-12.345.678');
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
      // A pessoa entrou pelo pedido (o portão abriu) e pode sair e voltar até 23:59 (sexta = 'sex').
      data_entrada: m.tabelas['interfone_Chamadas'][0].porta_aberta_em,
      dias_semana: 'sex',
    });
    expect(visita.data_entrada).toBeInstanceOf(Date);
    // Sem auth_status: 'autorizado' faria a visita valer só 10 min (ver o relatório da Task 6).
    expect(visita.auth_status).toBeNull();
    expect(pedidoRow(m, idPedido).id_visita).toBe(visita.id);

    // Foto: a do facial, copiada para a pasta dos visitantes (a do interfone some em 90 dias).
    expect(m.storage.lerArquivoBytes).toHaveBeenCalledWith(FOTO_INTERFONE, expect.any(Number));
    expect(m.storage.uploadDataUrl).toHaveBeenCalledWith(`data:image/jpeg;base64,${JPEG.toString('base64')}`, 'visitantes');
    // Rosto no facial pelo fluxo de sempre (sync da Pessoa); o portão abriu uma vez só.
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(pessoa.id);
    // I4: o consentimento é do próprio visitante (por voz), registrado como o de todo terceiro —
    // sem ele, o syncPessoa não enrola o rosto.
    expect(m.tabelas['consentimentos_Terceiros']).toEqual([
      expect.objectContaining({
        id_condominio: 1,
        tipo_pessoa: 'visitante',
        id_pessoa: pessoa.id,
        doc: null,
        aceito: 1,
        maior_idade: 1,
        declarado_por_id: null,
        declarado_por_nome: 'Portaria virtual (o visitante, por voz)',
      }),
    ]);
    await expect(m.consentimentos.autorizouBiometria({ idCondominio: 1, tipoPessoa: 'visitante', idPessoa: pessoa.id, doc: null })).resolves.toBe(true);
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    // Auditoria própria do cadastro pela portaria virtual, em nome do morador.
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'CREATE',
        modulo: 'visitantes',
        usuario_nome: 'Joaquim Pereira',
        autor_id: 7,
        autor_tipo: 'user',
        entidade_id: visita.id,
        descricao: 'Visitante "Carlos Eduardo Souza" cadastrado pela portaria virtual para Bloco A · Apto 106 até 23:59, autorizado pelo morador Joaquim Pereira',
      }),
    );
    // Sem o push "X foi agendado" aos outros moradores (eles já receberam o pedido).
    expect(m.push.pedido).toHaveBeenCalledTimes(1);
  });

  it('visita de hoje (não recorrente) perde a liberação na saída — decisão do dono 11/12: saiu, não entra de novo', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    const v = m.tabelas['visitas'][0];
    expect(mantemLiberadoNaSaida(v, AGORA + 3_600_000)).toBe(false);
    expect(mantemLiberadoNaSaida(v, FIM_DO_DIA.getTime() + 1000)).toBe(false);
  });

  it('o portão não abriu (agente fora, sem DTMF): cadastra, mas sem entrada gravada', async () => {
    const m = montar();
    m.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, incerto: false } as any);
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas'][0]).toMatchObject({ liberado: 1, data_entrada: null });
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

  it('documento e nome batem com uma Pessoa do condomínio: reaproveita (o mesmo rosto) sem reescrever nome nem foto', async () => {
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
    // O nome é o que já estava; a foto (consentimento + recorte aprovado + documento + nome completo) é trocada (30/11).
    expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Carlos E. Souza', foto_pessoa: FOTO_VISITANTE });
  });

  // Regressões 11/12 (ponto 7): a Pessoa cujo documento só foi DITO à IA (doc_origem='ia') não é
  // conferida por outro pedido da IA: reaproveita a Pessoa (visita e PIN), sem zerar o selo, sem trocar
  // a foto e sem levar o rosto dela ao facial (quem ligou pode não ser quem a criou).
  it('Pessoa com documento só da IA: o pedido da IA reaproveita sem zerar o selo, sem trocar nem sincronizar o rosto', async () => {
    const m = montar({
      pessoas: [{ id: 52, id_condominio: 1, nome: 'Carlos E. Souza', doc_identificacao: 'MG12345678', doc_origem: 'ia', tipo_pessoa: 'visitante', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg', face_sync_status: 'synced' }],
      visitas: [{ id: 62, id_pessoa: 52, id_condominio: 1, id_apartamento: 100, liberado: 0, data_saida: new Date(AGORA - 86_400_000), data_entrada: new Date(AGORA - 90_000_000) }],
    });
    const { idPedido } = await pedidoDaIa(m, { documento: 'mg 12.345.678' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(1);
    const nova = m.tabelas['visitas'].find((v: any) => v.id !== 62);
    expect(nova).toMatchObject({ id_pessoa: 52, liberado: 1 });
    expect(m.tabelas['pessoas'][0]).toMatchObject({ doc_origem: 'ia', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' });
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalledWith(52);
  });

  it('pedreiro com a visita da semana aberta na unidade: reaproveita essa visita (nada novo, nada revogado)', async () => {
    const pedreiro = {
      id: 80,
      id_pessoa: 70,
      id_condominio: 1,
      id_apartamento: 100,
      user: 8,
      is_visitante: 0,
      is_prestador: 1,
      liberado: 1,
      codigo_acesso: '123456',
      data_hora_inicio: new Date(Date.UTC(2026, 10, 23, 11)),
      data_hora_termino: new Date(Date.UTC(2026, 10, 28, 21)),
    };
    const m = montar({
      pessoas: [{ id: 70, id_condominio: 1, nome: 'Pedro Alves', doc_identificacao: 'RJ1234567', tipo_pessoa: 'prestador', foto_pessoa: 'https://arquivos.exemplo/visitantes/pedro.jpg' }],
      visitas: [pedreiro],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Pedro Henrique Alves', documento: 'RJ 123.4567', tipo: 'servico' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(1);
    // Bancada 29/11: a visita reaproveitada também fica como "entrou" (o portão abriu pelo pedido).
    expect(m.tabelas['visitas'][0]).toMatchObject({ ...pedreiro, data_entrada: m.tabelas['interfone_Chamadas'][0].porta_aberta_em });
    expect(m.tabelas['visitas'][0].data_entrada).toBeInstanceOf(Date);
    // A foto é trocada (30/11): documento + nome completo + consentimento + recorte aprovado.
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 70, nome: 'Pedro Alves', foto_pessoa: FOTO_VISITANTE })]);
    expect(pedidoRow(m, idPedido).id_visita).toBe(80);
  });

  // Regressões 11/12 (ponto 2): a reentrada autorizada pelo interfone (a visita aberta já tinha uma
  // entrada antiga e ninguém registrou a saída) grava a NOVA entrada — a janela da mesma passagem do
  // facial parte dela. Sem saída inventada.
  it('reentrada pelo interfone com a visita já "dentro": data_entrada vira a da nova abertura, sem saída', async () => {
    const entradaAntiga = new Date(AGORA - 2 * 3600_000);
    const pedreiro = {
      id: 81, id_pessoa: 71, id_condominio: 1, id_apartamento: 100, user: 8,
      is_visitante: 0, is_prestador: 1, liberado: 1, codigo_acesso: '223344',
      data_hora_inicio: new Date(Date.UTC(2026, 10, 23, 11)),
      data_hora_termino: new Date(Date.UTC(2026, 10, 28, 21)),
      data_entrada: entradaAntiga, data_saida: null,
    };
    const m = montar({
      pessoas: [{ id: 71, id_condominio: 1, nome: 'Pedro Alves', doc_identificacao: 'RJ1234567', tipo_pessoa: 'prestador', foto_pessoa: 'https://arquivos.exemplo/visitantes/pedro.jpg' }],
      visitas: [pedreiro],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Pedro Henrique Alves', documento: 'RJ 123.4567', tipo: 'servico' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(1);
    const aberta = m.tabelas['interfone_Chamadas'][0].porta_aberta_em;
    expect(aberta).toBeInstanceOf(Date);
    expect(m.tabelas['visitas'][0].data_entrada).toEqual(aberta);
    expect(m.tabelas['visitas'][0].data_entrada.getTime()).toBeGreaterThan(entradaAntiga.getTime());
    expect(m.tabelas['visitas'][0].data_saida ?? null).toBeNull();
    expect(pedidoRow(m, idPedido).id_visita).toBe(81);
  });

  describe('bancada 29/11: o evento da abertura ganha a Pessoa da visita', () => {
    /** O portão "abre" gravando o evento como o FacialService grava (face_id = marca do pedido). */
    function portaoGravaEvento(m: M) {
      m.portao.abrirDispositivoInterno.mockImplementation(async (idDevice: number, ctx: any) => {
        await m.prisma.acessos_Facial.create({
          data: { id_condominio: 1, id_device: idDevice, tipo_dispositivo: 'facial', face_id: ctx.credencial || ctx.origem, tipo_pessoa: ctx.tipoPessoa, id_pessoa: ctx.idPessoa ?? null, nome_pessoa: ctx.nomePessoa, evento: 'acionado_auto', timestamp: new Date(m.relogio.t) },
        });
        return { ok: true };
      });
    }

    it('visitante novo: o evento do pedido passa a ter o id da Pessoa criada', async () => {
      const m = montar();
      portaoGravaEvento(m);
      // Evento de outra abertura (sem pedido) fica como está.
      m.tabelas['acessos_Facial'].push({ id: 999, id_condominio: 1, face_id: 'interfone', tipo_pessoa: 'visitante', id_pessoa: null, nome_pessoa: 'Interfone Bloco A · Apto 106', evento: 'acionado_auto' });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      const pessoa = m.tabelas['pessoas'][0];
      const doPedido = m.tabelas['acessos_Facial'].find((a: any) => a.face_id === `interfone:pedido:${idPedido}`);
      expect(doPedido).toMatchObject({ id_pessoa: pessoa.id, tipo_pessoa: 'visitante', nome_pessoa: 'Carlos Souza' });
      expect(m.tabelas['acessos_Facial'].find((a: any) => a.id === 999)).toMatchObject({ id_pessoa: null, nome_pessoa: 'Interfone Bloco A · Apto 106' });
    });

    it('completarEvento acha o evento pelo id_pedido e grava id_pessoa_ref e id_visita sem tocar no face_id', async () => {
      const m = montar();
      portaoGravaEvento(m);
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza' });
      // Evento só com a coluna tipada (face_id diferente do marcador do pedido).
      m.tabelas['acessos_Facial'].push({ id: 888, id_condominio: 1, face_id: 'interfone', origem: 'portaria_virtual', id_pedido: idPedido, tipo_pessoa: 'visitante', id_pessoa: null, id_pessoa_ref: null, id_visita: null, nome_pessoa: 'Carlos Souza', evento: 'acionado_auto' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      const pessoa = m.tabelas['pessoas'][0];
      const visita = m.tabelas['visitas'][0];
      const porColuna = m.tabelas['acessos_Facial'].find((a: any) => a.id === 888);
      expect(porColuna).toMatchObject({ id_pessoa: pessoa.id, id_pessoa_ref: pessoa.id, id_visita: visita.id, face_id: 'interfone' });
      const porMarca = m.tabelas['acessos_Facial'].find((a: any) => a.face_id === `interfone:pedido:${idPedido}`);
      expect(porMarca).toMatchObject({ id_pessoa_ref: pessoa.id, id_visita: visita.id });
    });

    it('bancada 29/11 tarde: pedido já gravado em minúsculas → Pessoa nova, auditoria e evento com o nome próprio', async () => {
      const m = montar();
      portaoGravaEvento(m);
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio  villela ruffini', documento: null });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ nome: 'Nisio Villela Ruffini', doc_identificacao: null })]);
      const doPedido = m.tabelas['acessos_Facial'].find((a: any) => a.face_id === `interfone:pedido:${idPedido}`);
      expect(doPedido).toMatchObject({ id_pessoa: m.tabelas['pessoas'][0].id, nome_pessoa: 'Nisio Villela Ruffini' });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ descricao: expect.stringContaining('Visitante "Nisio Villela Ruffini" cadastrado') }));
    });

    it('convite de hoje reaproveitado: entrada marcada e o evento com a Pessoa do convite (nome do cadastro)', async () => {
      const convite = {
        id: 1000072,
        id_pessoa: 2000002,
        id_condominio: 1,
        id_apartamento: 100,
        user: 7,
        is_visitante: 1,
        is_prestador: 0,
        liberado: 1,
        codigo_acesso: '654321',
        data_hora_inicio: new Date(Date.UTC(2026, 10, 27, 11)),
        data_hora_termino: new Date(Date.UTC(2026, 10, 28, 2, 59, 59)),
        data_entrada: null,
        data_saida: null,
      };
      const m = montar({
        pessoas: [{ id: 2000002, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: null }],
        visitas: [convite],
      });
      portaoGravaEvento(m);
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(pedidoRow(m, idPedido).id_visita).toBe(1000072);
      expect(m.tabelas['visitas']).toHaveLength(1);
      expect(m.tabelas['visitas'][0].data_entrada).toEqual(m.tabelas['interfone_Chamadas'][0].porta_aberta_em);
      expect(m.tabelas['acessos_Facial'][0]).toMatchObject({ id_pessoa: 2000002, nome_pessoa: 'Carlos Eduardo Souza' });
    });
  });

  describe('rodada 2 (revisão I1): o convidado entrou pelo PIN/rosto do convite enquanto o pedido esperava', () => {
    const conviteVigente = (o: Record<string, any> = {}) => ({
      id: 1000072,
      id_pessoa: 2000002,
      id_condominio: 1,
      id_apartamento: 100,
      user: 7,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: '654321',
      dias_semana: null,
      data_hora_inicio: new Date(Date.UTC(2026, 10, 27, 11)),
      data_hora_termino: new Date(Date.UTC(2026, 10, 28, 2, 59, 59)),
      data_entrada: null,
      data_saida: null,
      ...o,
    });
    const pessoa = { id: 2000002, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: null };

    it('entrada no convite depois do pedido: Autorizar não abre o portão, o pedido fica resolvido (ja_entrou) e liga ao convite sem mexer na entrada', async () => {
      const m = montar({ pessoas: [pessoa], visitas: [conviteVigente()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
      m.relogio.t = AGORA + 20_000;
      const entrouPeloPin = new Date(Math.floor((AGORA + 10_000) / 1000) * 1000);
      m.tabelas['visitas'][0].data_entrada = entrouPeloPin;
      const r = await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
      expect(m.tabelas['interfone_Chamadas'][0].pedido_aberto_em ?? null).toBeNull();
      expect(r).toMatchObject({ estado: 'autorizado', portao_aberto: false, ja_entrou: true });
      expect(pedidoRow(m, idPedido).id_visita).toBe(1000072);
      expect(m.tabelas['visitas']).toHaveLength(1);
      expect(m.tabelas['visitas'][0].data_entrada).toEqual(entrouPeloPin);
      // A IA fica sabendo que a pessoa já entrou (sem "o portão não abriu, tente o leitor").
      expect(JSON.stringify(m.voz.avisoIa.mock.calls)).toMatch(/já entrou pelo convite/);
      expect(JSON.stringify(m.voz.avisoIa.mock.calls)).not.toMatch(/portão não abriu/);
    });

    it('entrada no convite ANTES do pedido (entrou mais cedo e voltou ao portão): abre como sempre', async () => {
      const m = montar({ pessoas: [pessoa], visitas: [conviteVigente({ data_entrada: new Date(AGORA - 3_600_000) })] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
      const r = await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.portao.abrirDispositivoInterno).toHaveBeenCalled();
      expect(r.ja_entrou ?? false).toBe(false);
    });

    it('sem entrada no convite: abre como sempre', async () => {
      const m = montar({ pessoas: [pessoa], visitas: [conviteVigente()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.portao.abrirDispositivoInterno).toHaveBeenCalled();
    });
  });

  describe('rodada 1 (bancada 29/11, chamada 52): convite de hoje fora do horário e o morador autoriza', () => {
    // AGORA = 14:05:30 BRT; o convite começa às 17:00 BRT de hoje e vai até um mês depois.
    const conviteDaTarde = (o: Record<string, any> = {}) => ({
      id: 1000077,
      id_pessoa: 2000002,
      id_condominio: 1,
      id_apartamento: 100,
      user: 7,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: '654321',
      dias_semana: null,
      data_hora_inicio: new Date(Date.UTC(2026, 10, 27, 20)),
      data_hora_termino: new Date(Date.UTC(2026, 11, 27, 20)),
      data_entrada: null,
      data_saida: null,
      ...o,
    });
    const pessoaDoConvite = (o: Record<string, any> = {}) => ({ id: 2000002, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: null, ...o });

    it('reaproveita o convite (mesma Visita, mesmo PIN, mesmo término), antecipa o início para a autorização e marca a entrada', async () => {
      const m = montar({ pessoas: [pessoaDoConvite()], visitas: [conviteDaTarde()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(pedidoRow(m, idPedido).id_visita).toBe(1000077);
      expect(m.tabelas['visitas']).toHaveLength(1);
      const v = m.tabelas['visitas'][0];
      expect(v.codigo_acesso).toBe('654321');
      expect(v.data_hora_termino).toEqual(new Date(Date.UTC(2026, 11, 27, 20)));
      const aberta = m.tabelas['interfone_Chamadas'][0].porta_aberta_em;
      expect(v.data_entrada).toEqual(aberta);
      // O início não fica no futuro: o leitor e o facial (ValidFrom = início) deixam a pessoa sair.
      expect(new Date(v.data_hora_inicio).getTime()).toBeLessThanOrEqual(new Date(aberta).getTime());
      expect(new Date(v.data_hora_inicio).getTime()).toBeGreaterThanOrEqual(AGORA - 60_000);
    });

    it('Pessoa do convite com rosto: o facial é ressincronizado (o ValidFrom no aparelho era o início antigo)', async () => {
      const m = montar({ pessoas: [pessoaDoConvite({ foto_pessoa: FOTO_VISITANTE })], visitas: [conviteDaTarde()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(pedidoRow(m, idPedido).id_visita).toBe(1000077);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(2000002);
    });

    it('convite de amanhã, bloqueado, não liberado ou de outra unidade: não reaproveita (Visita nova de hoje)', async () => {
      const casos = [
        conviteDaTarde({ data_hora_inicio: new Date(Date.UTC(2026, 10, 28, 20)) }),
        conviteDaTarde({ bloqueado: 1 }),
        conviteDaTarde({ liberado: 0 }),
        conviteDaTarde({ id_apartamento: 200 }),
      ];
      for (const convite of casos) {
        const m = montar({ pessoas: [pessoaDoConvite()], visitas: [convite] });
        const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: 'MG 12.345.678' });
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        const idVisita = pedidoRow(m, idPedido).id_visita;
        expect(idVisita).not.toBe(1000077);
        expect(m.tabelas['visitas']).toHaveLength(2);
        // O convite fica como estava.
        expect(m.tabelas['visitas'].find((v: any) => v.id === 1000077)).toMatchObject({ data_hora_inicio: convite.data_hora_inicio, data_entrada: null });
      }
    });

    it('outra pessoa (só o primeiro nome dito, sem o documento do convite): não reaproveita', async () => {
      const m = montar({ pessoas: [pessoaDoConvite()], visitas: [conviteDaTarde()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Pereira', documento: null });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(pedidoRow(m, idPedido).id_visita).not.toBe(1000077);
      expect(m.tabelas['visitas'].find((v: any) => v.id === 1000077).data_entrada).toBeNull();
    });
  });

  it('CPF da diarista recorrente dito por outra pessoa: cadastra o visitante sem documento; a diarista fica intacta', async () => {
    const diarista = {
      id: 91,
      id_pessoa: 90,
      id_condominio: 1,
      id_apartamento: 100,
      liberado: 1,
      codigo_acesso: '654321',
      dias_semana: 'seg',
      data_hora_inicio: new Date(Date.UTC(2026, 10, 1, 11)),
      data_hora_termino: new Date(Date.UTC(2026, 11, 31, 20)),
    };
    const m = montar({
      pessoas: [{ id: 90, id_condominio: 1, nome: 'Maria Aparecida Silva', doc_identificacao: '52998224725', foto_pessoa: 'https://arquivos.exemplo/visitantes/maria.jpg' }],
      visitas: [diarista],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'João Pereira Lima', documento: '529.982.247-25' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(2);
    const maria = m.tabelas['pessoas'].find((x: any) => x.id === 90);
    const joao = m.tabelas['pessoas'].find((x: any) => x.id !== 90);
    expect(maria).toMatchObject({ nome: 'Maria Aparecida Silva', doc_identificacao: '52998224725', foto_pessoa: 'https://arquivos.exemplo/visitantes/maria.jpg' });
    expect(joao).toMatchObject({ nome: 'João Pereira Lima', doc_identificacao: null, foto_pessoa: FOTO_VISITANTE });
    // A autorização recorrente da diarista continua valendo (PIN e liberação).
    expect(m.tabelas['visitas'].find((v: any) => v.id === 91)).toMatchObject({ liberado: 1, codigo_acesso: '654321' });
    const nova = m.tabelas['visitas'].find((v: any) => v.id !== 91);
    expect(nova).toMatchObject({ id_pessoa: joao.id, liberado: 1 });
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalledWith(90);
  });

  it('a própria diarista (nome e CPF batem) fora do dia dela: visita nova de hoje, sem revogar a recorrente', async () => {
    const m = montar({
      pessoas: [{ id: 90, id_condominio: 1, nome: 'Maria Aparecida Silva', doc_identificacao: '52998224725', foto_pessoa: 'https://arquivos.exemplo/visitantes/maria.jpg' }],
      visitas: [{ id: 91, id_pessoa: 90, id_condominio: 1, id_apartamento: 100, liberado: 1, codigo_acesso: '654321', dias_semana: 'seg', data_hora_inicio: new Date(Date.UTC(2026, 10, 1, 11)), data_hora_termino: new Date(Date.UTC(2026, 11, 31, 20)) }],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Maria Silva', documento: '529.982.247-25' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(2);
    expect(m.tabelas['visitas'].find((v: any) => v.id === 91)).toMatchObject({ liberado: 1, codigo_acesso: '654321' });
    expect(m.tabelas['visitas'].find((v: any) => v.id !== 91)).toMatchObject({ id_pessoa: 90, dias_semana: 'sex', liberado: 1 });
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(90);
  });

  it('bancada 29/11: CPF da Pessoa + nome com grafia de fala ou sobrenome ouvido errado → reaproveita a Pessoa (sem Pessoa nova)', async () => {
    for (const nome of ['vinícius vilela ruffini', 'Vinicius Rocha']) {
      const m = montar({
        pessoas: [{ id: 2000002, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725', tipo_pessoa: 'visitante', foto_pessoa: 'https://arquivos.exemplo/visitantes/vini.jpg' }],
      });
      const { idPedido } = await pedidoDaIa(m, { nome, documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect({ nome, pessoas: m.tabelas['pessoas'].map((p: any) => p.id) }).toEqual({ nome, pessoas: [2000002] });
      expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 2000002, liberado: 1 })]);
      // A identidade continua a do cadastro.
      expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725' });
    }
  });

  describe('bancada 29/11 tarde: CPF de uma Pessoa com o primeiro nome mal ouvido ("nisio" × "Vinicius")', () => {
    const VINICIUS = { id: 2000002, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725', tipo_pessoa: 'visitante', foto_pessoa: null };
    function portaoGravaEvento(m: M) {
      m.portao.abrirDispositivoInterno.mockImplementation(async (idDevice: number, ctx: any) => {
        await m.prisma.acessos_Facial.create({
          data: { id_condominio: 1, id_device: idDevice, tipo_dispositivo: 'facial', face_id: ctx.credencial || ctx.origem, tipo_pessoa: ctx.tipoPessoa, id_pessoa: ctx.idPessoa ?? null, nome_pessoa: ctx.nomePessoa, evento: 'acionado_auto', timestamp: new Date(m.relogio.t) },
        });
        return { ok: true };
      });
    }

    it('caso real (pedido 7): mesmo CPF e sobrenomes batendo → vincula à Pessoa existente, sem Pessoa nova e sem reescrever nada', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS }] });
      portaoGravaEvento(m);
      const avisos = jest.spyOn((m.cadastro as any).logger, 'log');
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio villela ruffini', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 2000002, nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725', foto_pessoa: null })]);
      const visita = m.tabelas['visitas'][0];
      expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 2000002, liberado: 1, categorias: CATEGORIA_PORTARIA_VIRTUAL })]);
      expect(pedidoRow(m, idPedido).id_visita).toBe(visita.id);
      // Evento da abertura com o nome do cadastro.
      expect(m.tabelas['acessos_Facial'][0]).toMatchObject({ id_pessoa: 2000002, nome_pessoa: 'Vinicius Vilela Rufini' });
      // Rosto: a regra de sempre da Pessoa existente (só com o nome completo batendo) — aqui, nada.
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
      expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
      // Log e auditoria dizem que o vínculo foi por documento + sobrenomes, sem o CPF em claro.
      const log = avisos.mock.calls.map((c) => String(c[0])).find((t) => /sobrenome/.test(t));
      expect(log).toMatch(/pedido \d+.*documento.*sobrenomes.*primeiro nome/);
      const auditoria = (m.auditoria.registrar.mock.calls as any[]).map((c) => c[0]).find((a) => a.acao === 'CREATE');
      expect(auditoria).toMatchObject({
        descricao: expect.stringContaining('Visitante "Vinicius Vilela Rufini" cadastrado'),
        detalhes: expect.objectContaining({ id_pessoa: 2000002, vinculo: 'documento_e_sobrenomes', primeiro_nome_divergente: true }),
      });
      expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toMatch(/52998224725|529\.982/);
      expect(String(log)).not.toMatch(/52998224725|529\.982/);
    });

    it('com consentimento e foto aprovada, a Pessoa vinculada sem rosto continua sem foto e sem sync (regra de sempre: nome completo)', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS, face_sync_status: 'pending' }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio villela ruffini', documento: '529.982.247-25', consentimentoRosto: true });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 2000002, foto_pessoa: null })]);
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    });

    it('N7 (10/12): mesmo CPF e o primeiro nome numa grafia variante (Kaique soletrado × Caique) → a mesma Pessoa, sem duplicar', async () => {
      const CAIQUE = { ...VINICIUS, nome: 'Caique Ferreira' };
      const m = montar({ pessoas: [CAIQUE] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Kaique Ferreira', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 2000002, nome: 'Caique Ferreira', doc_identificacao: '52998224725' })]);
      expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 2000002, liberado: 1 })]);
    });

    it('sobrenomes diferentes → Pessoa nova sem documento (como antes)', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio pereira costa', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toHaveLength(2);
      const nova = m.tabelas['pessoas'].find((x: any) => x.id !== 2000002);
      expect(nova).toMatchObject({ nome: 'Nisio Pereira Costa', doc_identificacao: null });
      expect(m.tabelas['pessoas'].find((x: any) => x.id === 2000002)).toMatchObject({ nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725' });
      expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: nova.id })]);
    });

    it('revisão I1: "Pedro Silva" com o CPF de "Maria Aparecida Silva" → Pessoa nova', async () => {
      const m = montar({ pessoas: [{ id: 90, id_condominio: 1, nome: 'Maria Aparecida Silva', doc_identificacao: '52998224725', tipo_pessoa: 'visitante', foto_pessoa: null }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Pedro Silva', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toHaveLength(2);
      expect(m.tabelas['visitas'][0].id_pessoa).not.toBe(90);
    });

    it('revisão I1: nome dito com 1 sobrenome só (mesmo batendo) → Pessoa nova', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio rufini', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toHaveLength(2);
      expect(m.tabelas['visitas'][0].id_pessoa).not.toBe(2000002);
    });

    it('só o primeiro nome dito (sem sobrenome) não vincula', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toHaveLength(2);
    });

    it('duas Pessoas do condomínio com o mesmo CPF: não vincula por sobrenome (tem de ser exatamente uma)', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS }, { ...VINICIUS, id: 2000003, nome: 'Ana Vilela Rufini' }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio villela ruffini', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toHaveLength(3);
      expect(m.tabelas['visitas'][0].id_pessoa).not.toBe(2000002);
      expect(m.tabelas['visitas'][0].id_pessoa).not.toBe(2000003);
    });

    it('documento que não é CPF (RG) com os sobrenomes batendo: não vincula (só CPF válido)', async () => {
      const m = montar({ pessoas: [{ ...VINICIUS, doc_identificacao: 'MG12345678' }] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'nisio villela ruffini', documento: 'MG 12.345.678' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toHaveLength(2);
    });
  });

  it('I1: Pessoa achada pelo CPF com só o primeiro nome batendo é reaproveitada, mas sem foto e sem rosto ao facial', async () => {
    for (const foto of [null, 'https://arquivos.exemplo/visitantes/vini.jpg']) {
      const m = montar({
        pessoas: [{ id: 2000002, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725', tipo_pessoa: 'visitante', foto_pessoa: foto }],
      });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Vinicius Rocha', documento: '529.982.247-25' });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 2000002, foto_pessoa: foto })]);
      expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 2000002 })]);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
      expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
    }
  });

  it('I1: com o nome completo batendo (nomesBatem), a Pessoa do CPF ganha a foto e o rosto', async () => {
    const m = montar({
      pessoas: [{ id: 2000002, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725', tipo_pessoa: 'visitante', foto_pessoa: null }],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'vinícius vilela ruffini', documento: '529.982.247-25' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 2000002, foto_pessoa: FOTO_VISITANTE })]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(2000002);
  });

  it('A3: documento curto (menos de 5 caracteres) não acha a Pessoa', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: '1234', tipo_pessoa: 'visitante' }] });
    const { idPedido } = await pedidoDaIa(m, { documento: '1234' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(2);
  });

  it('CPF com dígito errado (a IA ouviu mal): cadastra sem o documento', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { documento: '123.456.789-00' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['pessoas'][0].doc_identificacao).toBeNull();
    expect(m.tabelas['pessoas'][0].doc_origem ?? null).toBeNull();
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

  it('visitante bloqueado (leva 2, B1): o Autorizar vira negado ANTES de abrir — nem portão, nem cadastro', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', bloqueado: 1 }] });
    const { idPedido } = await pedidoDaIa(m);
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({
      estado: 'negado',
      portao_aberto: false,
      bloqueio: 'pessoa_bloqueada',
    });
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(pedidoRow(m, idPedido)).toMatchObject({ estado: 'negado', id_visita: null });
  });

  it('documento de Pessoa bloqueada dito com outro nome: nenhum cadastro, nenhum rosto; auditoria e o morador fica sabendo', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: '52998224725', bloqueado: 1 }] });
    const { idChamada, idPedido } = await pedidoDaIa(m, { nome: 'João Lima', documento: '529.982.247-25' });
    const r = await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    // Leva 2, B1: bloqueado não abre (antes, abria e só não cadastrava).
    expect(r).toMatchObject({ estado: 'negado', portao_aberto: false, bloqueio: 'pessoa_bloqueada' });
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(pedidoRow(m, idPedido).id_visita).toBeNull();
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_PEDIDO_BLOQUEADO',
        modulo: 'visitantes',
        autor_id: 7,
        descricao: 'Pedido da portaria virtual negado sem abrir o portão: "João Lima" está bloqueado no condomínio (mesmo documento; Bloco A · Apto 106).',
        detalhes: expect.objectContaining({ semelhanca: 'exato', por: 'documento' }),
      }),
    );
    // A IA não sabe do bloqueio (só que não foi autorizado).
    await expect(m.pedidos.situacaoParaIa(idChamada)).resolves.toEqual({ estado: 'negado', mensagem: null, portao_aberto: false, cadastrado: false });
    // Nem chamando o cadastro direto.
    await expect(m.cadastro.cadastrarDoPedido(idPedido)).resolves.toBeNull();
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('grafia do cadastro pelo CPF (10/12): o bloqueio confere o nome OUVIDO, não o mostrado ao morador', async () => {
    // Revisão 10/12: irmão bloqueado diz o próprio nome com o CPF do irmão cadastrado; o card mostra o
    // nome do cadastro, mas o bloqueio pelo nome tem de ver "Pedro Vilela Rufini".
    const m = montar({
      pessoas: [
        { id: 50, id_condominio: 1, nome: 'Pedro Vilela Rufini', doc_identificacao: null, bloqueado: 1 },
        { id: 51, id_condominio: 1, nome: 'Vinícius Vilela Rufini', doc_identificacao: '52998224725', bloqueado: 0 },
      ],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Vinícius Vilela Rufini', nomeOuvido: 'Pedro Vilela Rufini', documento: '52998224725' });
    expect(m.tabelas['interfone_Pedidos'] ?? m.tabelas['Interfone_Pedidos']).toEqual(
      expect.arrayContaining([expect.objectContaining({ nome_falado: 'Vinícius Vilela Rufini', nome_ouvido: 'Pedro Vilela Rufini' })]),
    );
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'negado', bloqueio: 'pessoa_bloqueada' });
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('grafia do cadastro pelo CPF (10/12): o rosto de quem só disse os sobrenomes não vai para a Pessoa do CPF', async () => {
    const m = montar({ pessoas: [{ id: 51, id_condominio: 1, nome: 'Vinícius Vilela Rufini', doc_identificacao: '52998224725', foto_pessoa: null, bloqueado: 0 }] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Vinícius Vilela Rufini', nomeOuvido: 'Vilela Ruffini', documento: '52998224725', consentimentoRosto: true });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas'].find((p: any) => p.id === 51)).toMatchObject({ foto_pessoa: null });
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalledWith(51);
  });

  it('bloqueado pelo nome (sem documento): recusado', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'João Lima', doc_identificacao: null, bloqueado: 1 }] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'João Lima', documento: null });
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'negado', bloqueio: 'pessoa_bloqueada' });
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('sem bloqueio, o morador não recebe cadastro_recusado nem bloqueio', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m);
    const r = await m.pedidos.responder(idPedido, 7, 'autorizar');
    expect(r.cadastro_recusado ?? null).toBeNull();
    expect(r.bloqueio ?? null).toBeNull();
  });

  it('Pessoa reaproveitada sem foto recebe a da câmera (a que tem foto nunca é trocada)', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: null }] });
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, nome: 'Carlos Souza', foto_pessoa: FOTO_VISITANTE })]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
  });

  it('documento legado fora do padrão (CPF com dígito inválido) de Pessoa bloqueada, dito com outro nome: recusado', async () => {
    // O cadastro antigo aceitou um CPF com dígito errado; a IA ouve o mesmo número.
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: '12345678900', bloqueado: 1 }] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'João Lima', documento: '123.456.789-00' });
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'negado', bloqueio: 'pessoa_bloqueada' });
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  });

  it('documento de Pessoa bloqueada gravado com pontuação (legado, sem normalizar): recusado', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: '123.456.789-00', bloqueado: 1 }] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'João Lima', documento: '123.456.789-00' });
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'negado', bloqueio: 'pessoa_bloqueada' });
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('Pessoa sem foto com visita aberta em OUTRA unidade: cadastra sem a foto da câmera e sem rosto novo', async () => {
    // Se a foto de quem está no portão fosse gravada, o rosto passaria a valer na visita da outra unidade.
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: null }],
      visitas: [
        { id: 60, id_pessoa: 50, id_condominio: 1, id_apartamento: 200, liberado: 1, codigo_acesso: '111222', data_hora_inicio: new Date(Date.UTC(2026, 10, 27, 11)), data_hora_termino: new Date(Date.UTC(2026, 10, 28, 2)) },
      ],
    });
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: null })]);
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    // O cadastro sai mesmo assim (visita nova na A·106 para a mesma Pessoa).
    expect(m.tabelas['visitas'].find((v: any) => v.id !== 60)).toMatchObject({ id_pessoa: 50, id_apartamento: 100, liberado: 1 });
    expect(pedidoRow(m, idPedido).id_visita).not.toBeNull();
  });

  it('Pessoa sem foto com recorrente aberta (outro dia da semana) também não ganha a foto', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: null }],
      visitas: [
        { id: 61, id_pessoa: 50, id_condominio: 1, id_apartamento: 200, liberado: 1, codigo_acesso: '333444', dias_semana: 'seg', data_hora_inicio: new Date(Date.UTC(2026, 10, 1, 11)), data_hora_termino: new Date(Date.UTC(2026, 11, 31, 20)) },
      ],
    });
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: null })]);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  });

  it('bancada 14/12 (chamada 259): Pessoa sem foto com visita aberta e vigente NESTA unidade: reaproveita a visita e ganha a foto e o rosto', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: null }],
      visitas: [
        { id: 64, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, liberado: 1, codigo_acesso: '777888', data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: new Date(AGORA + 3_600_000) },
      ],
    });
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: FOTO_VISITANTE })]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(pedidoRow(m, idPedido).id_visita).toBe(64);
  });

  it('Pessoa sem foto cuja visita antiga já acabou (ou já saiu): ganha a foto da câmera', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: null }],
      visitas: [
        { id: 62, id_pessoa: 50, id_condominio: 1, id_apartamento: 200, liberado: 1, data_hora_inicio: new Date(Date.UTC(2026, 9, 1, 11)), data_hora_termino: new Date(Date.UTC(2026, 9, 1, 20)) },
        { id: 63, id_pessoa: 50, id_condominio: 1, id_apartamento: 200, liberado: 1, data_saida: new Date(Date.UTC(2026, 10, 27, 12)), data_hora_inicio: new Date(Date.UTC(2026, 10, 27, 11)), data_hora_termino: new Date(Date.UTC(2026, 10, 28, 2)) },
      ],
    });
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: FOTO_VISITANTE })]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
  });

  it('X diz o CPF de Y (sem Pessoa com ele): a Pessoa nova de X nasce com o CPF e o selo ia; depois cadastrar Y pelo app tira o documento de X (o dono verdadeiro ganha)', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { nome: 'Xavier Rocha', documento: '529.982.247-25' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    // Decisão do dono (11/12): o CPF dito (válido, de ninguém do condomínio) fica na Pessoa, com o selo.
    expect(m.tabelas['pessoas']).toEqual([
      expect.objectContaining({ nome: 'Xavier Rocha', doc_identificacao: '52998224725', doc_origem: 'ia', foto_pessoa: FOTO_VISITANTE }),
    ]);
    expect(pedidoRow(m, idPedido).documento).toBe('529.982.247-25');
    const x = m.tabelas['pessoas'][0];
    // Outro morador cadastra Y pelo app, só com nome e CPF: Pessoa nova, sem o rosto de X; X perde o CPF.
    const y = await new PessoasService(m.prisma).obterOuCriar(1, { nome: 'Yara Souza', doc_identificacao: '52998224725' } as any);
    expect(y.id).not.toBe(x.id);
    expect(y).toMatchObject({ nome: 'Yara Souza', doc_identificacao: '52998224725', foto_pessoa: null });
    expect(m.tabelas['pessoas'].find((p: any) => p.id === x.id)).toMatchObject({ nome: 'Xavier Rocha', doc_identificacao: null, doc_origem: null });
  });

  it('CPF dito válido e de ninguém: a Pessoa nova grava o CPF com doc_origem ia', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { documento: '529.982.247-25' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ nome: 'Carlos Eduardo Souza', doc_identificacao: '52998224725', doc_origem: 'ia' })]);
  });

  it('outro documento (não CPF) dito: a Pessoa nova nasce sem documento e sem selo', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { documento: 'MG12345678' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas'][0]).toMatchObject({ doc_identificacao: null });
    expect(m.tabelas['pessoas'][0].doc_origem ?? null).toBeNull();
  });

  it('visitante NÃO autorizou o rosto (I4): visita com PIN e a ficha SEM foto (LGPD 14/12) — sem rosto no facial, sem consentimento', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { consentimentoRosto: false });
    expect(pedidoRow(m, idPedido).consentimento_rosto).toBe(0);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ nome: 'Carlos Eduardo Souza', foto_pessoa: null, doc_identificacao: null })]);
    expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ liberado: 1, codigo_acesso: expect.stringMatching(/^\d{6}$/), data_hora_termino: FIM_DO_DIA })]);
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
    expect(pedidoRow(m, idPedido).id_visita).toBe(m.tabelas['visitas'][0].id);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ consentimento_rosto: false }) }),
    );
  });

  it('sem consentimento, Pessoa reaproveitada sem foto continua sem foto (LGPD 14/12) e a que tem foto não vai ao facial', async () => {
    const semFoto = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: null }] });
    const a = await pedidoDaIa(semFoto, { consentimentoRosto: false });
    await semFoto.pedidos.responder(a.idPedido, 7, 'autorizar');
    await semFoto.esperar();
    expect(semFoto.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: null })]);
    expect(semFoto.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(semFoto.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);

    const comFoto = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' }] });
    const b = await pedidoDaIa(comFoto, { consentimentoRosto: false });
    await comFoto.pedidos.responder(b.idPedido, 7, 'autorizar');
    await comFoto.esperar();
    expect(comFoto.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 50, liberado: 1 })]);
    expect(comFoto.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(comFoto.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
  });

  it('pedido sem a resposta do visitante (consentimento_rosto null, ex.: de antes da coluna) também cadastra sem rosto (e sem foto, 14/12)', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { consentimentoRosto: null });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
  });

  it('com consentimento, Pessoa reaproveitada pelo documento registra o consentimento pelo documento dela', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' }] });
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['consentimentos_Terceiros']).toEqual([expect.objectContaining({ id_pessoa: 50, doc: 'MG12345678', aceito: 1, maior_idade: 1 })]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
  });

  it('consentimento que não grava: o cadastro sai, mas sem rosto no facial', async () => {
    const m = montar();
    m.prisma.consentimentos_Terceiros.create.mockRejectedValueOnce(new Error('banco fora'));
    const { idPedido } = await pedidoDaIa(m);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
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

describe('portaria virtual — rosto ao facial só com a foto aprovada pela conferência (bancada 29/11)', () => {
  it('consentiu, mas a chamada só tem o snapshot do começo: a ficha fica sem foto (14/12), sem consentimento e sem sync', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { foto: SNAPSHOT_INICIO });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ nome: 'Carlos Eduardo Souza', foto_pessoa: null })]);
    expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ liberado: 1, codigo_acesso: expect.stringMatching(/^\d{6}$/) })]);
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ consentimento_rosto: false }) }),
    );
  });

  it('foto de outro host com /interfone/rosto/ no caminho não vale: cadastra sem foto e sem rosto', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { foto: FOTO_OUTRO_HOST });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['pessoas'][0].foto_pessoa).toBeNull();
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  });

  it('consentiu sem foto nenhuma: o mesmo (só PIN)', async () => {
    const m = montar();
    const { idPedido } = await pedidoDaIa(m, { foto: null });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ foto_pessoa: null })]);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
  });

  it('Pessoa reaproveitada que já tem foto: sem foto aprovada nesta chamada, o rosto não vai ao facial', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' }] });
    const { idPedido } = await pedidoDaIa(m, { foto: SNAPSHOT_INICIO });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 50, liberado: 1 })]);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
  });

  it('auditoria M2: foto aprovada depois do pedido (a chamada tem outra, o pedido o snapshot que o morador viu): vale só a do pedido', async () => {
    const m = montar();
    const { idChamada, idPedido } = await pedidoDaIa(m, { foto: SNAPSHOT_INICIO });
    m.tabelas['interfone_Chamadas'].find((c: any) => c.id === idChamada).foto = FOTO_INTERFONE;
    expect(pedidoRow(m, idPedido).foto).toBe(SNAPSHOT_INICIO);
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.storage.lerArquivoBytes).not.toHaveBeenCalledWith(FOTO_INTERFONE, expect.any(Number));
    // O snapshot do pedido não vai para a ficha (14/12) nem ao facial.
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  });

  it('auditoria M2: o pedido com a aprovada A e a chamada com outra aprovada B: o rosto cadastrado é o A', async () => {
    const B = 'https://arquivos.exemplo/interfone/rosto/2-B.jpg';
    const m = montar();
    const { idChamada, idPedido } = await pedidoDaIa(m);
    m.tabelas['interfone_Chamadas'].find((c: any) => c.id === idChamada).foto = B;
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.storage.lerArquivoBytes).toHaveBeenCalledWith(FOTO_INTERFONE, expect.any(Number));
    expect(m.storage.lerArquivoBytes).not.toHaveBeenCalledWith(B, expect.any(Number));
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledTimes(1);
  });

  describe('30/11: a foto nova do pedido autorizado SUBSTITUI a do cadastro', () => {
    const ANTIGA = 'https://arquivos.exemplo/visitantes/antiga.jpg';
    const PESSOA = { id: 50, id_condominio: 1, nome: 'Carlos Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: ANTIGA };

    const abertaEm = (idApartamento: number) => ({
      id: 900, id_pessoa: 50, id_condominio: 1, id_apartamento: idApartamento, is_visitante: 1, is_prestador: 0,
      data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: FIM_DO_DIA, data_saida: null, liberado: 1, bloqueado: 0, codigo_acesso: '111111', dias_semana: null,
    });

    it('documento + nome completo + consentimento + recorte aprovado + CompareFaces da mesma pessoa: troca, audita a antiga e ressincroniza', async () => {
      const m = montar({ pessoas: [PESSOA], visitas: [abertaEm(100)] });
      const { idPedido } = await pedidoDaIa(m);
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.comparador.semelhanca).toHaveBeenCalledTimes(1);
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'UPDATE', entidade_id: 50, detalhes: expect.objectContaining({ foto_substituida: true, foto_antiga: ANTIGA }) }),
      );
      expect(m.alertas.alertar).not.toHaveBeenCalled();
      // C10 (12/12): o arquivo antigo sai do bucket (se nada mais o referencia).
      expect(apagarFotosSemReferencia).toHaveBeenCalledWith(
        expect.anything(),
        m.storage,
        [ANTIGA],
        expect.arrayContaining(['visitantes/', 'interfone/']),
        expect.anything(),
      );
    });

    it('auditoria M1: visita aberta em OUTRA unidade — a foto antiga fica, nada vai ao facial, recusa auditada e síndico alertado', async () => {
      const m = montar({ pessoas: [PESSOA], visitas: [abertaEm(200)] });
      const { idPedido } = await pedidoDaIa(m);
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
      expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
      // A visita desta unidade sai do mesmo jeito (entra pelo PIN), sem tocar na Pessoa.
      expect(m.tabelas['visitas']).toEqual(expect.arrayContaining([expect.objectContaining({ id_pessoa: 50, id_apartamento: 100 })]));
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'INTERFONE_FOTO_RECUSADA',
          entidade_id: 50,
          detalhes: expect.objectContaining({ motivo: 'visita_em_outra_unidade', id_pedido: idPedido, foto_recusada: FOTO_INTERFONE }),
        }),
      );
      expect(m.alertas.alertar).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(Number) }), expect.objectContaining({ tipo: 'ia_suspeita' }));
    });

    it('auditoria M1: CompareFaces diz outro rosto, falha ou não há comparador — a foto antiga fica e nada vai ao facial', async () => {
      const casos: Array<[string, (m: M) => void]> = [
        ['rosto_diferente', (m) => m.comparador.semelhanca.mockResolvedValueOnce(42)],
        ['sem_comparacao', (m) => m.comparador.semelhanca.mockRejectedValueOnce(new Error('AccessDenied'))],
        ['sem_comparacao', (m) => (m.cadastro.comparador = null)],
      ];
      for (const [motivo, preparar] of casos) {
        const m = montar({ pessoas: [PESSOA] });
        preparar(m);
        const { idPedido } = await pedidoDaIa(m);
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
        expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
        expect(m.tabelas['visitas']).toHaveLength(1);
        expect(m.auditoria.registrar).toHaveBeenCalledWith(
          expect.objectContaining({ acao: 'INTERFONE_FOTO_RECUSADA', detalhes: expect.objectContaining({ motivo }) }),
        );
        expect(m.alertas.alertar).toHaveBeenCalledTimes(1);
      }
    });

    it('sem consentimento, só com o snapshot ou achada só por sobrenomes: a antiga fica', async () => {
      const casos: Array<[Record<string, unknown>, any]> = [
        [{ consentimentoRosto: false }, PESSOA],
        [{ foto: SNAPSHOT_INICIO }, PESSOA],
        [{ nome: 'Carlos Pereira Souza', documento: '529.982.247-25' }, { ...PESSOA, nome: 'Marcos Pereira Souza', doc_identificacao: '52998224725' }],
      ];
      for (const [o, pessoa] of casos) {
        const m = montar({ pessoas: [pessoa] });
        const { idPedido } = await pedidoDaIa(m, o);
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
        expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      }
    });
  });
});

describe('portaria virtual — bloqueio conferido ANTES de abrir, em todo tipo (leva 2, B1/B2)', () => {
  const AVISO = 'Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico.';
  const bloqueado = (o: Record<string, any> = {}) => ({ id: 50, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: null, bloqueado: 1, ...o });

  async function autorizarBloqueado(m: M, o: Parameters<typeof pedidoDaIa>[1]) {
    const { idChamada, idPedido } = await pedidoDaIa(m, o);
    const r = await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    return { r, idChamada, idPedido };
  }

  function semAbrirNemCadastrar(m: M, idPedido: number) {
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(pedidoRow(m, idPedido)).toMatchObject({ estado: 'negado', mensagem: null, respondido_por_id: 7, id_visita: null });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  }

  it('"Carlos Souza" e "Karlos Eduardo Souza" × bloqueado "Carlos Eduardo Souza": não abre, negado, aviso ao morador, alerta ao síndico, auditoria "parecido"', async () => {
    for (const nome of ['Carlos Souza', 'Karlos Eduardo Souza']) {
      const m = montar({ pessoas: [bloqueado()] });
      const { r, idPedido } = await autorizarBloqueado(m, { nome, documento: null });
      expect(r).toMatchObject({ estado: 'negado', portao_aberto: false, bloqueio: 'pessoa_bloqueada', aviso: AVISO });
      semAbrirNemCadastrar(m, idPedido);
      expect(m.alertas.alertar).toHaveBeenCalledTimes(1);
      expect(m.alertas.alertar).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(Number) }), expect.objectContaining({ tipo: 'ia_suspeita' }));
      // O nome bloqueado nunca vai no alerta.
      expect(JSON.stringify((m.alertas.alertar.mock.calls[0] as any[])[1])).not.toMatch(/Eduardo/);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'INTERFONE_PEDIDO_BLOQUEADO', detalhes: expect.objectContaining({ semelhanca: 'parecido', por: 'nome', id_pedido: idPedido }) }),
      );
    }
  });

  it('bloqueado cadastrado com tratamento ("Seu João Batista Lima", "Dona Cida"): o nome dito com ou sem ele é exato (revisão 12/12)', async () => {
    // O pedido grava o nome sem "Seu"/"Dona" (semTratamento); o cadastro do bloqueado pode ter (inclusive os
    // criados pela IA antes): os dois lados são comparados sem o tratamento, no pedido e no chamar_responsavel.
    for (const [cadastrado, dito] of [
      ['Seu João Batista Lima', 'João Batista Lima'],
      ['Seu João Batista Lima', 'Seu João Batista Lima'],
      ['Dona Cida', 'Cida'],
      ['Pastor Marcos Silva', 'Marcos Silva'],
      ['Dr. Paulo Mendes', 'Paulo Mendes'],
      ['Meu Nome É Vinicius Vilela', 'Vinicius Vilela'],
    ]) {
      const m = montar({ pessoas: [bloqueado({ nome: cadastrado })] });
      const { r, idPedido } = await autorizarBloqueado(m, { nome: dito, documento: null });
      expect({ cadastrado, dito, estado: r.estado }).toEqual({ cadastrado, dito, estado: 'negado' });
      semAbrirNemCadastrar(m, idPedido);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ detalhes: expect.objectContaining({ semelhanca: 'exato', por: 'nome' }) }));
      await expect(m.cadastro.bloqueioDoNome(1, dito, null)).resolves.toEqual({ semelhanca: 'exato', por: 'nome' });
    }
    // Continua: o tratamento sozinho não bloqueia outra pessoa com o mesmo tratamento.
    const m = montar({ pessoas: [bloqueado({ nome: 'Seu João Batista Lima' })] });
    await expect(m.cadastro.bloqueioDoNome(1, 'Seu Antônio Ferreira', null)).resolves.toBeNull();
  });

  it('nome exato → auditoria "exato"; a IA só sabe que não foi autorizado', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const { r, idChamada, idPedido } = await autorizarBloqueado(m, { nome: 'carlos eduardo souza', documento: null });
    expect(r).toMatchObject({ estado: 'negado', aviso: AVISO });
    semAbrirNemCadastrar(m, idPedido);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ detalhes: expect.objectContaining({ semelhanca: 'exato', por: 'nome' }) }));
    await expect(m.pedidos.situacaoParaIa(idChamada)).resolves.toEqual({ estado: 'negado', mensagem: null, portao_aberto: false, cadastrado: false });
    expect(m.voz.avisoIa).toHaveBeenCalledWith(idChamada, 'O morador não autorizou.');
  });

  it('CPF a 1 dígito do de uma pessoa bloqueada, com outro nome: não abre (parecido, documento)', async () => {
    const m = montar({ pessoas: [bloqueado({ nome: 'Fulano de Tal', doc_identificacao: '52998224725' })] });
    const { r, idPedido } = await autorizarBloqueado(m, { nome: 'João Lima', documento: '529.982.247-26' });
    expect(r).toMatchObject({ estado: 'negado', aviso: AVISO });
    semAbrirNemCadastrar(m, idPedido);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ detalhes: expect.objectContaining({ semelhanca: 'parecido', por: 'documento' }) }));
  });

  it('entrega (e "outro") de uma pessoa bloqueada: não abre, mesmo sem cadastro', async () => {
    for (const tipo of ['entrega', 'outro']) {
      const m = montar({ pessoas: [bloqueado()] });
      const { r, idPedido } = await autorizarBloqueado(m, { nome: 'Carlos Souza', documento: null, tipo, cadastrar: false });
      expect({ tipo, r: r.estado, aviso: (r as any).aviso }).toEqual({ tipo, r: 'negado', aviso: AVISO });
      semAbrirNemCadastrar(m, idPedido);
    }
  });

  it('sem semelhança com o bloqueado: abre e cadastra como sempre (sem aviso)', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const { r } = await autorizarBloqueado(m, { nome: 'Carlos Silva', documento: '529.982.247-00' });
    expect(r).toMatchObject({ estado: 'autorizado', portao_aberto: true });
    expect((r as any).aviso ?? null).toBeNull();
    expect(m.alertas.alertar).not.toHaveBeenCalled();
    expect(m.tabelas['visitas']).toHaveLength(1);
  });

  it('I7: "José Ferreira" × bloqueado "José Pereira" e "Daniela" × "Daniel" abrem; "Karlos Souza" × "Carlos Eduardo Souza" não', async () => {
    for (const [dito, nomeBloqueado] of [['José Ferreira', 'José Pereira'], ['Daniela', 'Daniel']]) {
      const m = montar({ pessoas: [bloqueado({ nome: nomeBloqueado })] });
      const { r } = await autorizarBloqueado(m, { nome: dito, documento: null });
      expect({ dito, estado: r.estado }).toEqual({ dito, estado: 'autorizado' });
      expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
    }
    const m = montar({ pessoas: [bloqueado()] });
    const { r, idPedido } = await autorizarBloqueado(m, { nome: 'Karlos Souza', documento: null });
    expect(r).toMatchObject({ estado: 'negado', aviso: AVISO });
    semAbrirNemCadastrar(m, idPedido);
  });

  it('pedido da central não passa pela conferência (só a IA)', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const c = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_unidade', estado: 'atendida', id_facial: 12, id_apartamento: 100, destino: 'central', created_at: new Date(AGORA - 60_000) },
    });
    const p = await m.pedidos.criar({ idChamada: c.id, idApartamento: 100, nome: 'Carlos Eduardo Souza', tipo: 'entrega', origem: 'central' });
    await expect(m.pedidos.responder(p.id, 7, 'autorizar')).resolves.toMatchObject({ estado: 'autorizado' });
  });

  it('a conferência do bloqueio falha (banco fora): 503, o portão não abre e o pedido continua pendente (revisão final I1)', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: null });
    m.prisma.pessoas.findMany.mockRejectedValueOnce(new Error('timeout do RDS'));
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).rejects.toMatchObject({ status: 503 });
    await m.esperar();
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
    expect(pedidoRow(m, idPedido)).toMatchObject({ estado: 'pendente', respondido_por_id: null });
    expect(m.tabelas['visitas']).toHaveLength(0);
    // O morador toca de novo com o banco de volta: a conferência roda e nega.
    await expect(m.pedidos.responder(idPedido, 7, 'autorizar')).resolves.toMatchObject({ estado: 'negado', bloqueio: 'pessoa_bloqueada' });
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  const iaEnv = process.env['IA_PORTAO_CONDOMINIOS'];
  beforeEach(() => {
    process.env['IA_PORTAO_CONDOMINIOS'] = '1';
  });
  afterAll(() => {
    if (iaEnv === undefined) delete process.env['IA_PORTAO_CONDOMINIOS'];
    else process.env['IA_PORTAO_CONDOMINIOS'] = iaEnv;
  });

  it('depois do bloqueio, chamar_morador não toca: nao_permitido (revisão final I2a)', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const ia = new InterfoneIaService(m.prisma, m.nucleo, m.pedidos, m.push as any);
    const { idChamada } = await autorizarBloqueado(m, { nome: 'Carlos Souza', documento: null });
    m.push.tocar.mockClear();
    await expect(ia.chamar(idChamada)).resolves.toEqual({ ok: false, motivo: 'nao_permitido' });
    await m.esperar();
    expect(m.push.tocar).not.toHaveBeenCalled();
  });

  it('negado pelo morador (sem bloqueio) ou sem pedido: chamar_morador toca como sempre', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const ia = new InterfoneIaService(m.prisma, m.nucleo, m.pedidos, m.push as any);
    const { idChamada, idPedido } = await pedidoDaIa(m, { nome: 'Maria Lima', documento: null });
    await m.pedidos.responder(idPedido, 7, 'negar');
    await expect(ia.chamar(idChamada)).resolves.toMatchObject({ ok: true });
  });

  it('negar um bloqueado continua sendo só negar (sem alerta)', async () => {
    const m = montar({ pessoas: [bloqueado()] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Carlos Souza', documento: null });
    await expect(m.pedidos.responder(idPedido, 7, 'negar')).resolves.toMatchObject({ estado: 'negado' });
    await m.esperar();
    expect(m.alertas.alertar).not.toHaveBeenCalled();
  });
});

describe('cadastrarPelaPortaria (o porteiro cadastra durante a chamada)', () => {
  const CPF = '52998224725';

  /** Chamada atendida pelo porteiro (A·106), com a foto aprovada (ou outra). */
  async function chamadaDoPorteiro(m: M, foto: string | null = FOTO_INTERFONE) {
    const c = await m.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: 1,
        tipo: 'facial_unidade',
        estado: 'atendida',
        id_facial: 12,
        id_apartamento: 100,
        atendida_por_tipo: 'portaria',
        atendida_por_id: 5,
        atendida_por_nome: 'Carlos',
        foto,
        created_at: new Date(AGORA - 60_000),
      },
    });
    return c.id as number;
  }

  function entrada(idChamada: number, o: Partial<EntradaCadastroPortaria> = {}): EntradaCadastroPortaria {
    return {
      idChamada,
      idCondominio: 1,
      idApartamento: 100,
      nome: 'mariana costa lima',
      cpf: CPF,
      tipo: 'visita',
      consentimentoRosto: true,
      porteiro: { uid: 5, nome: 'Carlos' },
      assistido: { nome: true, cpf: false },
      ...o,
    };
  }

  it('rodada de correções 30/11: a visita da semana que já saiu (liberada, término futuro) é reaproveitada — mesmo PIN, término estendido', async () => {
    const pessoa = { id: 50, id_condominio: 1, nome: 'Mariana Costa Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
    const fimAntigo = new Date(AGORA + 3_600_000);
    const visita = {
      id: 310, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0,
      data_hora_inicio: new Date(AGORA - 2 * 86_400_000), data_hora_termino: fimAntigo,
      data_entrada: new Date(AGORA - 86_400_000), data_saida: new Date(AGORA - 80_000_000),
      liberado: 1, bloqueado: 0, codigo_acesso: '777777', dias_semana: 'dom,seg,ter,qua,qui,sex,sab',
    };
    const m = montar({ pessoas: [pessoa], visitas: [visita] });
    const idChamada = await chamadaDoPorteiro(m);
    const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { consentimentoRosto: false }));
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(r).toMatchObject({ ok: true, idVisita: 310, pin: '777777' });
    // "Só hoje" (sem validade): até 23:59 de hoje, maior que o fim que ela tinha.
    expect(m.tabelas['visitas'][0].data_hora_termino).toEqual(FIM_DO_DIA);
    expect(r.validadeAte).toEqual(FIM_DO_DIA);
  });

  it('Pessoa nova com o CPF, Visita até 23:59 sem morador, categoria Portaria (interfone), PIN', async () => {
    const m = montar();
    const criar = jest.spyOn((m.cadastro as any).visitas, 'criarVisita');
    const idChamada = await chamadaDoPorteiro(m);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada));
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(1);
    const pessoa = m.tabelas['pessoas'][0];
    const visita = m.tabelas['visitas'][0];
    expect(pessoa).toMatchObject({ id_condominio: 1, nome: 'Mariana Costa Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE });
    expect(criar).toHaveBeenCalledWith(expect.objectContaining({ user: null, categorias: 'Portaria (interfone)', liberado: 1 }), undefined, { agoraMs: AGORA });
    expect(visita).toMatchObject({
      id_pessoa: pessoa.id,
      id_apartamento: 100,
      user: null,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      data_hora_inicio: new Date(Math.floor(AGORA / 1000) * 1000),
      data_hora_termino: FIM_DO_DIA,
      categorias: CATEGORIA_PORTARIA_INTERFONE,
      codigo_acesso: expect.stringMatching(/^\d{6}$/),
      dias_semana: 'sex',
      auth_status: null,
    });
    expect(r).toEqual({ ok: true, idVisita: visita.id, idPessoa: pessoa.id, nomePessoa: 'Mariana Costa Lima', tipoPessoa: 'visitante', pin: visita.codigo_acesso, validadeAte: visita.data_hora_termino });
  });

  it('serviço: prestador', async () => {
    const m = montar();
    const idChamada = await chamadaDoPorteiro(m);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { tipo: 'servico' }));
    expect(r).toMatchObject({ ok: true, tipoPessoa: 'prestador' });
    expect(m.tabelas['visitas'][0]).toMatchObject({ is_visitante: 0, is_prestador: 1 });
    expect(m.tabelas['pessoas'][0].tipo_pessoa).toBe('prestador');
  });

  it('CPF já de outra Pessoa com primeiro nome diferente: recusa cpf_de_outra_pessoa (nada criado, nada reaproveitado)', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Joana Silva', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null }] });
    const idChamada = await chamadaDoPorteiro(m);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada));
    expect(r).toEqual({ ok: false, motivo: 'cpf_de_outra_pessoa', dicaNome: 'J**** S.' });
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Joana Silva', doc_identificacao: CPF, foto_pessoa: null });
  });

  it('N4 (análise de 10/12): o pai com o CPF do Júnior cai no cpf_de_outra_pessoa (agnome estrito); "Jr" é o mesmo agnome', async () => {
    const JUNIOR = { id: 50, id_condominio: 1, nome: 'José Carlos Pereira Júnior', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
    const m = montar({ pessoas: [JUNIOR] });
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(await chamadaDoPorteiro(m), { nome: 'José Carlos Pereira' }));
    expect(r).toMatchObject({ ok: false, motivo: 'cpf_de_outra_pessoa' });
    expect(m.tabelas['visitas']).toHaveLength(0);
    const m2 = montar({ pessoas: [JUNIOR] });
    const r2 = await m2.cadastro.cadastrarPelaPortaria(entrada(await chamadaDoPorteiro(m2), { nome: 'José Carlos Pereira Jr' }));
    expect(r2).toMatchObject({ ok: true, idPessoa: 50 });
  });

  /**
   * Produção 01/12 16:57 (Boa Vista, chamada 185, portaria_facial): o porteiro digitou um nome NOVO com o
   * CPF de "Vinicius Vilela Rufini", que tinha uma visita vigente (criada pela tela Visitantes). O cadastro
   * reaproveitou em silêncio a visita dele e o portão abriu com "Vinicius Vilela Rufini entrou".
   */
  describe('produção 01/12 (chamada 185): CPF de outra Pessoa com o nome que não bate', () => {
    const VINICIUS = { id: 50, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
    const VIGENTE = {
      id: 1000090, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0, liberado: 1,
      codigo_acesso: '654321', data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: new Date(AGORA + 3_600_000),
    };

    it.each([
      ['nome totalmente novo', 'joão junior batista'],
      ['só o primeiro nome igual', 'vinicius souza'],
      ['só os sobrenomes iguais', 'pedro vilela rufini'],
    ])('%s: nada reaproveitado nem criado; motivo cpf_de_outra_pessoa com a dica mascarada (sem CPF)', async (_c, nome) => {
      const m = montar({ pessoas: [VINICIUS], visitas: [VIGENTE] });
      const idChamada = await chamadaDoPorteiro(m);
      const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { nome, fotoNova: true }));
      expect(r).toEqual({ ok: false, motivo: 'cpf_de_outra_pessoa', dicaNome: 'V******* V. R.' });
      expect(m.tabelas['pessoas']).toHaveLength(1);
      expect(m.tabelas['visitas']).toHaveLength(1);
      expect(m.tabelas['visitas'][0]).toMatchObject({ id: 1000090, data_hora_termino: VIGENTE.data_hora_termino });
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'INTERFONE_CADASTRO_RECUSADO',
          detalhes: { origem: 'portaria_interfone', id_chamada: idChamada, motivo: 'cpf_de_outra_pessoa', id_pessoa: 50 },
        }),
      );
      expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
    });

    it('"é a mesma pessoa" confirmado pelo porteiro: usa a Pessoa do CPF (a visita vigente), sem reescrever nome nem foto', async () => {
      const m = montar({ pessoas: [VINICIUS], visitas: [VIGENTE] });
      const idChamada = await chamadaDoPorteiro(m);
      const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { nome: 'joão junior batista', fotoNova: true, confirmouMesmaPessoa: true }));
      expect(r).toMatchObject({ ok: true, idVisita: 1000090, idPessoa: 50, nomePessoa: 'Vinicius Vilela Rufini' });
      expect(m.tabelas['pessoas']).toHaveLength(1);
      expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Vinicius Vilela Rufini', foto_pessoa: null });
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    });

    it('nome batendo (nomesBatem): reaproveita como sempre, sem pedir confirmação', async () => {
      const m = montar({ pessoas: [VINICIUS], visitas: [VIGENTE] });
      const idChamada = await chamadaDoPorteiro(m);
      const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { nome: 'vinicius rufini', consentimentoRosto: false }));
      expect(r).toMatchObject({ ok: true, idVisita: 1000090, idPessoa: 50 });
    });

    it('morador no app: o mesmo — recusa sem reaproveitar; só com a confirmação usa a Pessoa do CPF', async () => {
      const m = montar({ pessoas: [VINICIUS], visitas: [VIGENTE] });
      const c = await m.prisma.interfone_Chamadas.create({
        data: { id_condominio: 1, tipo: 'facial_unidade', estado: 'atendida', id_facial: 12, id_apartamento: 100, atendida_por_tipo: 'morador', atendida_por_id: 7, foto: FOTO_INTERFONE, created_at: new Date(AGORA - 60_000) },
      });
      const base = { idChamada: c.id as number, idCondominio: 1, idApartamento: 100, nome: 'joão junior batista', cpf: CPF, consentimentoRosto: true, morador: { uid: 7, nome: 'Joaquim' }, assistido: { nome: false, cpf: true } };
      await expect(m.cadastro.cadastrarPeloMorador(base)).resolves.toEqual({ ok: false, motivo: 'cpf_de_outra_pessoa', dicaNome: 'V******* V. R.' });
      expect(m.tabelas['pessoas']).toHaveLength(1);
      expect(m.tabelas['visitas']).toHaveLength(1);
      await expect(m.cadastro.cadastrarPeloMorador({ ...base, confirmouMesmaPessoa: true })).resolves.toMatchObject({ ok: true, idVisita: 1000090, idPessoa: 50 });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBeNull();
    });
  });

  it('CPF + primeiro nome batendo: reaproveita a Pessoa sem reescrever nome', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Mariana C. Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' }],
    });
    const idChamada = await chamadaDoPorteiro(m);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { consentimentoRosto: false }));
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Mariana C. Lima', doc_identificacao: CPF, foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' });
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['visitas'][0]).toMatchObject({ id_pessoa: 50, user: null });
    expect(r).toMatchObject({ ok: true, idPessoa: 50, nomePessoa: 'Mariana C. Lima' });
    expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
  });

  it('visita aberta e vigente na unidade: reaproveita, sem visita nova', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Mariana Costa Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null }],
      visitas: [
        {
          id: 60,
          id_pessoa: 50,
          id_condominio: 1,
          id_apartamento: 100,
          user: 7,
          is_visitante: 1,
          is_prestador: 0,
          liberado: 1,
          codigo_acesso: '654321',
          data_hora_inicio: new Date(AGORA - 3_600_000),
          data_hora_termino: new Date(AGORA + 3_600_000),
        },
      ],
    });
    const idChamada = await chamadaDoPorteiro(m);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { fotoNova: true }));
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(r).toEqual({ ok: true, idVisita: 60, idPessoa: 50, nomePessoa: 'Mariana Costa Lima', tipoPessoa: 'visitante', pin: '654321', validadeAte: new Date(AGORA + 3_600_000) });
    // Pedido do dono (30/11): o porteiro viu a pessoa e tirou a foto com o consentimento — mesmo com a
    // visita aberta, a foto entra na Pessoa e o rosto vai ao facial.
    expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
  });

  describe('pedido do dono (30/11): a foto tirada pelo porteiro substitui a antiga', () => {
    const ANTIGA = 'https://arquivos.exemplo/visitantes/antiga.jpg';
    const existente = (o: Record<string, any> = {}) => ({
      id: 50, id_condominio: 1, nome: 'Mariana Costa Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: ANTIGA, ...o,
    });
    const vigente = {
      id: 60, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0, liberado: 1,
      codigo_acesso: '654321', data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: new Date(AGORA + 3_600_000),
    };
    const TROCA = { fotoNova: true, confirmouMesmaPessoa: true };

    it('foto antiga + foto tirada neste formulário + "é a mesma pessoa" + consentimento: a nova entra no lugar e o rosto é reenviado', async () => {
      const m = montar({ pessoas: [existente()] });
      const idChamada = await chamadaDoPorteiro(m);
      const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, TROCA));
      expect(r).toMatchObject({ ok: true, idPessoa: 50 });
      expect(m.tabelas['pessoas']).toHaveLength(1);
      expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Mariana Costa Lima', foto_pessoa: FOTO_VISITANTE });
      expect(m.tabelas['consentimentos_Terceiros']).toEqual([expect.objectContaining({ id_pessoa: 50, declarado_por_nome: 'Porteiro Carlos (o visitante, de viva voz)' })]);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'CREATE',
          detalhes: expect.objectContaining({ foto_substituida: true, confirmou_mesma_pessoa: true, foto_antiga: ANTIGA }),
        }),
      );
      expect(apagarFotosSemReferencia).toHaveBeenCalledWith(
        expect.anything(),
        m.storage,
        [ANTIGA],
        expect.arrayContaining(['visitantes/', 'interfone/']),
        expect.anything(),
      );
      expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
    });

    it('com a visita vigente reaproveitada: a foto também é trocada, o rosto reenviado e a troca auditada', async () => {
      const m = montar({ pessoas: [existente()], visitas: [{ ...vigente }] });
      const idChamada = await chamadaDoPorteiro(m);
      const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, TROCA));
      expect(r).toEqual({ ok: true, idVisita: 60, idPessoa: 50, nomePessoa: 'Mariana Costa Lima', tipoPessoa: 'visitante', pin: '654321', validadeAte: new Date(AGORA + 3_600_000) });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'UPDATE',
          modulo: 'visitantes',
          autor_tipo: 'funcionario_portaria',
          entidade_id: 50,
          detalhes: expect.objectContaining({
            origem: 'portaria_interfone', id_chamada: idChamada, id_visita: 60, foto_substituida: true, confirmou_mesma_pessoa: true, foto_antiga: ANTIGA,
          }),
        }),
      );
      expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
    });

    it('sem o consentimento: a foto antiga fica, sem upload e sem sync', async () => {
      const m = montar({ pessoas: [existente()], visitas: [{ ...vigente }] });
      const idChamada = await chamadaDoPorteiro(m);
      await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { ...TROCA, consentimentoRosto: false }));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    });

    it('revisão I1: sem "é a mesma pessoa", a foto antiga fica (sem upload); o rosto vai com a foto que já tem', async () => {
      const m = montar({ pessoas: [existente()] });
      const idChamada = await chamadaDoPorteiro(m);
      await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { fotoNova: true, confirmouMesmaPessoa: false }));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ foto_substituida: false, confirmou_mesma_pessoa: false }) }),
      );
    });

    it('revisão I2: foto da chamada que não foi tirada neste formulário (foto_nova false) nunca substitui', async () => {
      const m = montar({ pessoas: [existente()] });
      const idChamada = await chamadaDoPorteiro(m);
      await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { fotoNova: false, confirmouMesmaPessoa: true }));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    });

    it('Pessoa sem foto: a foto tirada neste formulário preenche (sem confirmação); sem foto_nova, a da chamada entra só na ficha, sem rosto', async () => {
      const m = montar({ pessoas: [existente({ foto_pessoa: null })] });
      const idChamada = await chamadaDoPorteiro(m);
      await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { fotoNova: false }));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
      expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);

      const n = montar({ pessoas: [existente({ foto_pessoa: null })] });
      const outra = await chamadaDoPorteiro(n);
      await n.cadastro.cadastrarPelaPortaria(entrada(outra, { fotoNova: true }));
      expect(n.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(n.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('sem foto nova nesta chamada, com consentimento: usa a foto que já tem e envia o rosto', async () => {
      const m = montar({ pessoas: [existente()] });
      const idChamada = await chamadaDoPorteiro(m, null);
      await m.cadastro.cadastrarPelaPortaria(entrada(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ consentimento_rosto: true, foto_substituida: false }) }),
      );
    });

    it('Pessoa achada só pelo CPF + sobrenomes (primeiro nome diferente): a foto não é trocada nem o rosto enviado', async () => {
      const m = montar({ pessoas: [existente()] });
      const idChamada = await chamadaDoPorteiro(m);
      // Produção 01/12 (chamada 185): sem o "é a mesma pessoa" seria recusado (cpf_de_outra_pessoa); TROCA o traz.
      const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { ...TROCA, nome: 'nisio costa lima' }));
      expect(r).toMatchObject({ ok: true, idPessoa: 50 });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['exato', { nome: 'Mariana Costa Lima', doc_identificacao: null }],
    ['parecido', { nome: 'Outra Pessoa Qualquer', doc_identificacao: '52998224726' }],
  ])('bloqueado (%s): nada criado, auditoria INTERFONE_CADASTRO_RECUSADO, { ok: false, motivo: "pessoa_bloqueada" }', async (_s, b) => {
    const m = montar({ pessoas: [{ id: 90, id_condominio: 1, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 1, ...b }] });
    const idChamada = await chamadaDoPorteiro(m);
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada))).resolves.toEqual({ ok: false, motivo: 'pessoa_bloqueada' });
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_CADASTRO_RECUSADO',
        autor_tipo: 'funcionario_portaria',
        autor_id: 5,
        detalhes: { origem: 'portaria_interfone', id_chamada: idChamada, motivo: 'pessoa_bloqueada' },
      }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
  });

  it('bloqueio sem conferir (findMany rejeita): 503 bloqueio_indisponivel', async () => {
    const m = montar();
    const idChamada = await chamadaDoPorteiro(m);
    m.prisma.pessoas.findMany.mockRejectedValueOnce(new Error('banco fora'));
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada))).rejects.toMatchObject({ status: 503, message: 'bloqueio_indisponivel' });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.tabelas['pessoas']).toHaveLength(0);
  });

  it('rosto só com consentimento E foto aprovada (interfone/rosto/); declarante é o porteiro', async () => {
    const m = montar();
    const idChamada = await chamadaDoPorteiro(m);
    const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada));
    expect(m.tabelas['consentimentos_Terceiros']).toEqual([
      expect.objectContaining({
        id_pessoa: r.idPessoa,
        doc: CPF,
        aceito: 1,
        maior_idade: 1,
        declarado_por_id: null,
        declarado_por_nome: 'Porteiro Carlos (o visitante, de viva voz)',
      }),
    ]);
    expect(declarantePortaria('Carlos')).toBe('Porteiro Carlos (o visitante, de viva voz)');
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(r.idPessoa);
  });

  it.each([
    // LGPD 14/12: em nenhum destes a ficha ganha foto (a da chamada fica só na chamada).
    ['sem consentimento', FOTO_INTERFONE, false, null],
    ['com a foto do começo da chamada', SNAPSHOT_INICIO, true, null],
    ['sem foto', null, true, null],
  ])('%s: nem registrar nem syncPessoa (PIN; ficha sem foto)', async (_s, foto, consentimentoRosto, pasta) => {
    const m = montar();
    const registrar = jest.spyOn(m.consentimentos, 'registrar');
    const idChamada = await chamadaDoPorteiro(m, foto as string | null);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { consentimentoRosto: consentimentoRosto as boolean }));
    expect(r).toMatchObject({ ok: true, pin: expect.stringMatching(/^\d{6}$/) });
    expect(registrar).not.toHaveBeenCalled();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    if (pasta) {
      expect(m.storage.uploadDataUrl).toHaveBeenCalledWith(expect.any(String), pasta);
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
    } else {
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
    }
  });

  it('auditoria marca assistido_pela_ia e nunca leva o CPF', async () => {
    const m = montar();
    const idChamada = await chamadaDoPorteiro(m);
    const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { assistido: { nome: false, cpf: true } }));
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'CREATE',
        modulo: 'visitantes',
        autor_tipo: 'funcionario_portaria',
        autor_id: 5,
        usuario_nome: 'Carlos',
        entidade_id: r.idVisita,
        descricao: 'Visitante "Mariana Costa Lima" cadastrado pela portaria (interfone) para Bloco A · Apto 106 até 23:59 por Carlos',
        detalhes: {
          origem: 'portaria_interfone',
          id_chamada: idChamada,
          id_pessoa: r.idPessoa,
          consentimento_rosto: true,
          foto_substituida: false,
          confirmou_mesma_pessoa: false,
          assistido_pela_ia: true,
          campos_sugeridos: ['cpf'],
        },
      }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
  });

  it('digitado à mão: assistido_pela_ia false, sem campos sugeridos', async () => {
    const m = montar();
    const idChamada = await chamadaDoPorteiro(m);
    await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { assistido: { nome: false, cpf: false } }));
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ detalhes: expect.objectContaining({ assistido_pela_ia: false, campos_sugeridos: [] }) }));
  });

  describe('pessoaPeloCpf (o console mostra o cadastro que já existe)', () => {
    const P = { id: 50, id_condominio: 1, nome: 'Mariana Costa Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' };

    it('CPF válido (com ou sem pontuação) de exatamente uma Pessoa do condomínio: nome, foto e bloqueio', async () => {
      const m = montar({ pessoas: [P] });
      await expect(m.cadastro.pessoaPeloCpf(1, '529.982.247-25', 'mariana lima')).resolves.toEqual({
        nome: 'Mariana Costa Lima', foto: P.foto_pessoa, bloqueado: false, nomeBate: true, temRosto: false,
      });
      await expect(m.cadastro.pessoaPeloCpf(1, CPF, '')).resolves.toMatchObject({ nome: 'Mariana Costa Lima', nomeBate: false });
    });

    it('revisão I3: nome digitado que o cadastro não usaria para o rosto (nomesBatem) → nomeBate false', async () => {
      const m = montar({ pessoas: [P] });
      await expect(m.cadastro.pessoaPeloCpf(1, CPF, 'nisio costa lima')).resolves.toMatchObject({ nomeBate: false });
      await expect(m.cadastro.pessoaPeloCpf(1, CPF, 'Mariana Souza')).resolves.toMatchObject({ nomeBate: false });
      await expect(m.cadastro.pessoaPeloCpf(1, CPF, 'MARIANA COSTA LIMA')).resolves.toMatchObject({ nomeBate: true });
    });

    it('bloqueada: encontrada com bloqueado = true', async () => {
      const m = montar({ pessoas: [{ ...P, bloqueado: 1 }] });
      await expect(m.cadastro.pessoaPeloCpf(1, CPF, '')).resolves.toMatchObject({ bloqueado: true });
    });

    // Regressões 11/12 (ponto 13): a visita que o app/console mostra como "válida" é a que o portão
    // aceita — sem término é vencida; a de um dia já usada (sem saída registrada) segue valendo.
    it('visitaVigente pela regra do portão: sem término não vale; a de hoje já usada (sem saída) vale', async () => {
      const semTermino = { id: 300, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, liberado: 1, bloqueado: 0, data_hora_inicio: new Date(AGORA - 3600_000), data_hora_termino: null, data_entrada: null, data_saida: null };
      const m = montar({ pessoas: [P], visitas: [semTermino] });
      await expect(m.cadastro.pessoaPeloCpf(1, CPF, 'mariana lima', 100)).resolves.toMatchObject({ visitaVigente: null });
      const usada = { ...semTermino, id: 301, data_hora_termino: new Date(AGORA + 2 * 3600_000), data_entrada: new Date(AGORA - 1800_000) };
      const m2 = montar({ pessoas: [P], visitas: [usada] });
      await expect(m2.cadastro.pessoaPeloCpf(1, CPF, 'mariana lima', 100)).resolves.toMatchObject({ visitaVigente: { ate: usada.data_hora_termino } });
    });

    it('CPF inválido, de outro condomínio, sem Pessoa ou em duas Pessoas: null', async () => {
      const m = montar({ pessoas: [P, { ...P, id: 51, id_condominio: 2 }] });
      await expect(m.cadastro.pessoaPeloCpf(1, '52998224726', '')).resolves.toBeNull();
      await expect(m.cadastro.pessoaPeloCpf(1, '1234', '')).resolves.toBeNull();
      await expect(m.cadastro.pessoaPeloCpf(1, '', '')).resolves.toBeNull();
      await expect(m.cadastro.pessoaPeloCpf(3, CPF, '')).resolves.toBeNull();
      const dois = montar({ pessoas: [P, { ...P, id: 51 }] });
      await expect(dois.cadastro.pessoaPeloCpf(1, CPF, '')).resolves.toBeNull();
    });
  });

  it('pedido da portaria virtual continua igual (pessoaDoPedido delega)', async () => {
    const m = montar({ pessoas: [{ id: 50, id_condominio: 1, nome: 'Carlos E. Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: null }] });
    const { idPedido } = await pedidoDaIa(m, { documento: 'mg 12.345.678' });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas'][0]).toMatchObject({ id_pessoa: 50, user: 7, categorias: CATEGORIA_PORTARIA_VIRTUAL });
  });
});

describe('cadastrarPeloMorador (o morador que atendeu no app cadastra o visitante ouvido pela IA, 30/11)', () => {
  const CPF = '52998224725';

  /** facial_unidade (A·106) atendida pelo morador 7 no app, com a foto aprovada (ou outra). */
  async function chamadaDoMorador(m: M, foto: string | null = FOTO_INTERFONE) {
    const c = await m.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: 1,
        tipo: 'facial_unidade',
        estado: 'atendida',
        id_facial: 12,
        id_apartamento: 100,
        atendida_por_tipo: 'morador',
        atendida_por_id: 7,
        atendida_por_nome: 'Joaquim Pereira',
        foto,
        created_at: new Date(AGORA - 60_000),
      },
    });
    return c.id as number;
  }

  function entrada(idChamada: number, o: Partial<EntradaCadastroMorador> = {}): EntradaCadastroMorador {
    return {
      idChamada,
      idCondominio: 1,
      idApartamento: 100,
      nome: 'érica vilela',
      cpf: CPF,
      consentimentoRosto: true,
      morador: { uid: 7, nome: 'Joaquim Pereira' },
      assistido: { nome: true, cpf: true },
      ...o,
    };
  }

  it('Pessoa nova (nome próprio + CPF ouvido), Visita até 23:59 com user = morador, categoria "Interfone (morador)", PIN', async () => {
    const m = montar();
    const idChamada = await chamadaDoMorador(m);
    const r = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
    const pessoa = m.tabelas['pessoas'][0];
    const visita = m.tabelas['visitas'][0];
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(pessoa).toMatchObject({ nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE });
    expect(CATEGORIA_MORADOR_INTERFONE).toBe('Interfone (morador)');
    expect(visita).toMatchObject({
      id_pessoa: pessoa.id,
      id_apartamento: 100,
      user: 7,
      is_visitante: 1,
      is_prestador: 0,
      liberado: 1,
      data_hora_termino: FIM_DO_DIA,
      categorias: 'Interfone (morador)',
      codigo_acesso: expect.stringMatching(/^\d{6}$/),
    });
    expect(r).toEqual({
      ok: true,
      idVisita: visita.id,
      idPessoa: pessoa.id,
      nomePessoa: 'Érica Vilela',
      tipoPessoa: 'visitante',
      pin: visita.codigo_acesso,
      validadeAte: visita.data_hora_termino,
      reaproveitada: false,
      rosto: 'enviado',
    });
  });

  it('consentimento declarado pelo morador; rosto ao facial só com consentimento E foto aprovada', async () => {
    const m = montar();
    const idChamada = await chamadaDoMorador(m);
    const r: any = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
    expect(declaranteMorador('Joaquim Pereira')).toBe('Morador Joaquim Pereira (o visitante, de viva voz)');
    expect(m.tabelas['consentimentos_Terceiros']).toEqual([
      expect.objectContaining({ id_pessoa: r.idPessoa, declarado_por_nome: 'Morador Joaquim Pereira (o visitante, de viva voz)' }),
    ]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(r.idPessoa);

    const sem = montar();
    const outra = await chamadaDoMorador(sem);
    await sem.cadastro.cadastrarPeloMorador(entrada(outra, { consentimentoRosto: false }));
    expect(sem.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
    expect(sem.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    // LGPD 14/12 (revoga a foto de registro de 30/11): sem o rosto, a ficha fica sem foto.
    expect(sem.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
  });

  it('sem CPF (o morador não usou o ouvido): Pessoa nova sem documento', async () => {
    const m = montar();
    const idChamada = await chamadaDoMorador(m);
    await m.cadastro.cadastrarPeloMorador(entrada(idChamada, { cpf: null, assistido: { nome: true, cpf: false } }));
    expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Érica Vilela', doc_identificacao: null });
  });

  describe('30/11: a foto nova do morador SUBSTITUI a do cadastro (consentimento + recorte aprovado + documento + nome completo)', () => {
    const ANTIGA = 'https://arquivos.exemplo/visitantes/antiga.jpg';
    const COM_FOTO = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: ANTIGA };

    it('auditoria M1: CompareFaces diz outro rosto ou visita aberta em outra unidade — a antiga fica, sem rosto, recusa auditada', async () => {
      const outra = {
        id: 901, id_pessoa: 50, id_condominio: 1, id_apartamento: 200, is_visitante: 1, is_prestador: 0,
        data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: FIM_DO_DIA, data_saida: null, liberado: 1, bloqueado: 0, codigo_acesso: '515151', dias_semana: null,
      };
      const casos: Array<[string, (m: M) => void, any[]]> = [
        ['rosto_diferente', (m) => m.comparador.semelhanca.mockResolvedValueOnce(30), []],
        ['visita_em_outra_unidade', () => undefined, [outra]],
      ];
      for (const [motivo, preparar, visitas] of casos) {
        const m = montar({ pessoas: [COM_FOTO], visitas });
        preparar(m);
        const idChamada = await chamadaDoMorador(m);
        const r = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
        expect(r).toMatchObject({ ok: true, idPessoa: 50, rosto: null });
        expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
        expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
        expect(m.auditoria.registrar).toHaveBeenCalledWith(
          expect.objectContaining({ acao: 'INTERFONE_FOTO_RECUSADA', detalhes: expect.objectContaining({ motivo, id_chamada: idChamada }) }),
        );
        expect(m.alertas.alertar).toHaveBeenCalledTimes(1);
      }
    });

    it('tudo certo: troca a foto, audita a antiga e ressincroniza o rosto', async () => {
      const m = montar({ pessoas: [COM_FOTO] });
      const idChamada = await chamadaDoMorador(m);
      const r = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
      expect(m.comparador.semelhanca).toHaveBeenCalledTimes(1);
      expect(r).toMatchObject({ ok: true, idPessoa: 50, rosto: 'enviado' });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ detalhes: expect.objectContaining({ foto_substituida: true, foto_antiga: ANTIGA }) }),
      );
    });

    it('com a visita vigente reaproveitada: também troca', async () => {
      const vigente = {
        id: 300, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, is_visitante: 1, is_prestador: 0,
        data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: FIM_DO_DIA, data_saida: null, liberado: 1, bloqueado: 0, codigo_acesso: '424242', dias_semana: null,
      };
      const m = montar({ pessoas: [COM_FOTO], visitas: [vigente] });
      const idChamada = await chamadaDoMorador(m);
      await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('sem consentimento, só com o snapshot ou achada só por sobrenomes: a antiga fica', async () => {
      const casos: Array<[Partial<EntradaCadastroMorador>, string, any]> = [
        [{ consentimentoRosto: false }, FOTO_INTERFONE, COM_FOTO],
        [{}, SNAPSHOT_INICIO, COM_FOTO],
        [{ nome: 'ana costa vilela' }, FOTO_INTERFONE, { ...COM_FOTO, nome: 'Érica Costa Vilela' }],
      ];
      for (const [corpo, foto, pessoa] of casos) {
        const m = montar({ pessoas: [pessoa] });
        const idChamada = await chamadaDoMorador(m, foto);
        await m.cadastro.cadastrarPeloMorador(entrada(idChamada, corpo));
        expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
        expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      }
    });

    it('sem CPF ouvido (achada só pelo nome ou Pessoa nova): nada é trocado', async () => {
      const m = montar({ pessoas: [COM_FOTO] });
      const idChamada = await chamadaDoMorador(m);
      await m.cadastro.cadastrarPeloMorador(entrada(idChamada, { cpf: null }));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
    });
  });

  describe('revisão I1: Pessoa reaproveitada SEM foto ganha o recorte aprovado da chamada', () => {
    const SEM_FOTO = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };

    it('nome completo batendo, consentimento e recorte aprovado: a foto entra, o rosto vai ao facial e a resposta é "enviado"', async () => {
      const m = montar({ pessoas: [SEM_FOTO] });
      const idChamada = await chamadaDoMorador(m);
      const r = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
      expect(r).toMatchObject({ ok: true, idPessoa: 50, rosto: 'enviado' });
      expect(m.tabelas['pessoas']).toHaveLength(1);
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.tabelas['consentimentos_Terceiros']).toEqual([expect.objectContaining({ id_pessoa: 50 })]);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('também quando a visita vigente da Pessoa é reaproveitada', async () => {
      const vigente = {
        id: 300,
        id_pessoa: 50,
        id_condominio: 1,
        id_apartamento: 100,
        is_visitante: 1,
        is_prestador: 0,
        data_hora_inicio: new Date(AGORA - 3_600_000),
        data_hora_termino: FIM_DO_DIA,
        data_saida: null,
        liberado: 1,
        bloqueado: 0,
        codigo_acesso: '424242',
        dias_semana: null,
      };
      const m = montar({ pessoas: [SEM_FOTO], visitas: [vigente] });
      const idChamada = await chamadaDoMorador(m);
      const r = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
      expect(r).toMatchObject({ ok: true, idVisita: 300, reaproveitada: true, rosto: 'enviado' });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('sem consentimento ou sem recorte aprovado (só o snapshot): continua sem foto (LGPD 14/12), sem rosto; com outro primeiro nome, também', async () => {
      const casos: Array<[Partial<EntradaCadastroMorador>, string | null, string, boolean]> = [
        [{ consentimentoRosto: false }, FOTO_INTERFONE, SEM_FOTO.nome, false],
        [{}, SNAPSHOT_INICIO, SEM_FOTO.nome, false],
        // Produção 01/12 (chamada 185): outro nome com o CPF dela só segue com o "é a mesma pessoa".
        [{ nome: 'Ana Costa Vilela', confirmouMesmaPessoa: true }, FOTO_INTERFONE, 'Érica Costa Vilela', false],
      ];
      for (const [o, foto, nomeDaPessoa, ganhaFoto] of casos) {
        const m = montar({ pessoas: [{ ...SEM_FOTO, nome: nomeDaPessoa }] });
        const idChamada = await chamadaDoMorador(m, foto);
        const r: any = await m.cadastro.cadastrarPeloMorador(entrada(idChamada, o));
        expect(r).toMatchObject({ ok: true, idPessoa: 50 });
        expect(r.rosto).toBeNull();
        expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBe(ganhaFoto ? FOTO_VISITANTE : null);
        expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
        expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
      }
    });
  });

  it('bloqueado: nada criado, auditoria INTERFONE_CADASTRO_RECUSADO com autor morador', async () => {
    const m = montar({ pessoas: [{ id: 90, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: null, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 1 }] });
    const idChamada = await chamadaDoMorador(m);
    await expect(m.cadastro.cadastrarPeloMorador(entrada(idChamada))).resolves.toEqual({ ok: false, motivo: 'pessoa_bloqueada' });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_CADASTRO_RECUSADO',
        autor_tipo: 'user',
        autor_id: 7,
        usuario_nome: 'Joaquim Pereira',
        detalhes: { origem: 'morador_interfone', id_chamada: idChamada, motivo: 'pessoa_bloqueada' },
      }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
  });

  it('auditoria: autor morador (user), assistido_pela_ia, sem CPF', async () => {
    const m = montar();
    const idChamada = await chamadaDoMorador(m);
    const r: any = await m.cadastro.cadastrarPeloMorador(entrada(idChamada));
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'CREATE',
        modulo: 'visitantes',
        autor_tipo: 'user',
        autor_id: 7,
        usuario_nome: 'Joaquim Pereira',
        entidade_id: r.idVisita,
        descricao: 'Visitante "Érica Vilela" cadastrado pelo morador (interfone) para Bloco A · Apto 106 até 23:59 por Joaquim Pereira',
        detalhes: expect.objectContaining({
          origem: 'morador_interfone',
          id_chamada: idChamada,
          assistido_pela_ia: true,
          campos_sugeridos: ['nome', 'cpf'],
        }),
      }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
  });

  it('nome vazio: 400 nome_obrigatorio, nada criado', async () => {
    const m = montar();
    const idChamada = await chamadaDoMorador(m);
    await expect(m.cadastro.cadastrarPeloMorador(entrada(idChamada, { nome: '   ' }))).rejects.toMatchObject({ status: 400, message: 'nome_obrigatorio' });
    expect(m.tabelas['visitas']).toHaveLength(0);
  });
});

/**
 * LGPD 14/12 ("opção A", revoga a foto de REGISTRO de 30/11): sem o consentimento do rosto a ficha fica
 * SEM foto — a da chamada fica só na chamada. Com consentimento + recorte aprovado, como antes. Os
 * snapshots antigos em visitantes/registro/ continuam não servindo de rosto.
 */
describe('ficha sem foto sem o consentimento do rosto (LGPD 14/12, opção A); com consentimento, como antes', () => {
  const CPF = '52998224725';
  const NOVA_REGISTRO = 'https://arquivos.exemplo/visitantes/registro/9-snap.jpg';
  const NOVA_VISITANTE = 'https://arquivos.exemplo/visitantes/9-rosto.jpg';
  const ANTIGA = 'https://arquivos.exemplo/visitantes/antiga.jpg';

  /** Upload devolve a URL pela pasta (desde 14/12 nada novo vai para visitantes/registro). */
  function montarComPastas(o: { pessoas?: any[]; visitas?: any[] } = {}) {
    const m = montar(o);
    m.storage.uploadDataUrl.mockImplementation((async (_dataUrl: string, prefixo: string) =>
      prefixo === 'visitantes/registro' ? NOVA_REGISTRO : prefixo === 'visitantes' ? NOVA_VISITANTE : null) as any);
    return m;
  }

  async function chamada(m: M, foto: string | null, atendidaPor: 'morador' | 'portaria' = 'morador') {
    const c = await m.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: 1,
        tipo: 'facial_unidade',
        estado: 'atendida',
        id_facial: 12,
        id_apartamento: 100,
        atendida_por_tipo: atendidaPor,
        atendida_por_id: atendidaPor === 'morador' ? 7 : 5,
        atendida_por_nome: atendidaPor === 'morador' ? 'Joaquim Pereira' : 'Carlos',
        foto,
        created_at: new Date(AGORA - 60_000),
      },
    });
    return c.id as number;
  }

  const doMorador = (idChamada: number, o: Partial<EntradaCadastroMorador> = {}): EntradaCadastroMorador => ({
    idChamada,
    idCondominio: 1,
    idApartamento: 100,
    nome: 'rodrigo alves',
    cpf: CPF,
    consentimentoRosto: false,
    morador: { uid: 7, nome: 'Joaquim Pereira' },
    assistido: { nome: true, cpf: true },
    ...o,
  });

  const doPorteiro = (idChamada: number, o: Partial<EntradaCadastroPortaria> = {}): EntradaCadastroPortaria => ({
    idChamada,
    idCondominio: 1,
    idApartamento: 100,
    nome: 'rodrigo alves',
    cpf: CPF,
    tipo: 'visita',
    consentimentoRosto: false,
    porteiro: { uid: 5, nome: 'Carlos' },
    assistido: { nome: false, cpf: false },
    ...o,
  });

  const detalhesCreate = (m: M) => (m.auditoria.registrar.mock.calls as any[]).map((c) => c[0]).find((a: any) => a.acao === 'CREATE')?.detalhes;

  /** Nada foi ao facial: sem declaração de consentimento e sem sync. */
  function semRosto(m: M) {
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
  }

  /**
   * Pessoa que JÁ tinha foto ganhou visita nova: o sync de sempre leva a validade ao facial (rodada
   * de correções I1) — e é ele que confere a declaração gravada; nenhuma declaração nova é gravada.
   */
  function semDeclaracaoNova(m: M) {
    expect(m.tabelas['consentimentos_Terceiros'] ?? []).toHaveLength(0);
  }

  const RODRIGO = { id: 50, id_condominio: 1, nome: 'Rodrigo Alves', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };

  describe('morador (cadastrarPeloMorador)', () => {
    it('Pessoa nova SEM consentimento, com o recorte aprovado: nasce com foto_pessoa null (a foto fica só na chamada), sem rosto', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, FOTO_INTERFONE);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(r).toMatchObject({ ok: true, rosto: null, reaproveitada: false });
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ nome: 'Rodrigo Alves', foto_pessoa: null })]);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
      expect(detalhesCreate(m)).toMatchObject({ consentimento_rosto: false });
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
      expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
    });

    it('Pessoa nova SEM consentimento, só com o snapshot: nasce sem foto (nada vai para visitantes/registro)', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, SNAPSHOT_INICIO);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(r).toMatchObject({ ok: true, rosto: null });
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
    });

    it('COM consentimento mas só o snapshot: nasce sem foto e nada vai ao facial', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, SNAPSHOT_INICIO);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada, { consentimentoRosto: true }));
      expect(r).toMatchObject({ ok: true, rosto: null });
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
      expect(detalhesCreate(m)).toMatchObject({ consentimento_rosto: false });
    });

    it('COM consentimento e recorte aprovado: como sempre (foto + declaração + sync), sem foto_registro', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, FOTO_INTERFONE);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada, { consentimentoRosto: true }));
      expect(r).toMatchObject({ ok: true, rosto: 'enviado' });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      expect(m.tabelas['consentimentos_Terceiros']).toEqual([expect.objectContaining({ id_pessoa: r.idPessoa, aceito: 1 })]);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(r.idPessoa);
      expect(detalhesCreate(m)).toMatchObject({ consentimento_rosto: true });
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
    });

    it('chamada sem foto nenhuma: Pessoa nova sem foto (nada a guardar)', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, null);
      await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
    });

    it('foto de outro host (fora do nosso bucket) não é guardada', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, 'https://outro.exemplo/interfone/1-snap.jpg');
      await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.lerArquivoBytes).not.toHaveBeenCalled();
    });

    it.each([
      ['o snapshot', SNAPSHOT_INICIO],
      ['o recorte aprovado', FOTO_INTERFONE],
    ])('Pessoa reaproveitada SEM foto, nome completo batendo, sem consentimento (com %s): continua sem foto, sem rosto', async (_r, foto) => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO }] });
      const idChamada = await chamada(m, foto);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(r).toMatchObject({ ok: true, idPessoa: 50, rosto: null });
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: null })]);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
    });

    it('Pessoa reaproveitada SEM foto com a visita vigente, sem consentimento: continua sem foto, sem rosto', async () => {
      const vigente = {
        id: 300, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, is_visitante: 1, is_prestador: 0,
        data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: FIM_DO_DIA, data_saida: null,
        liberado: 1, bloqueado: 0, codigo_acesso: '424242', dias_semana: null,
      };
      const m = montarComPastas({ pessoas: [{ ...RODRIGO }], visitas: [vigente] });
      const idChamada = await chamada(m, FOTO_INTERFONE);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(r).toMatchObject({ ok: true, idVisita: 300, reaproveitada: true, rosto: null });
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
    });

    it('Pessoa reaproveitada COM foto, sem consentimento: a foto fica, sem upload e sem rosto', async () => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO, foto_pessoa: ANTIGA }] });
      const idChamada = await chamada(m, FOTO_INTERFONE);
      await m.cadastro.cadastrarPeloMorador(doMorador(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semDeclaracaoNova(m);
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
    });

    it('Pessoa achada só pelo CPF + sobrenomes (outro primeiro nome): fica sem foto', async () => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO, nome: 'Nísio Rocha Alves' }] });
      const idChamada = await chamada(m, FOTO_INTERFONE);
      // Produção 01/12 (chamada 185): outro nome com o CPF dela só segue com o "é a mesma pessoa".
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada, { nome: 'rodrigo rocha alves', confirmouMesmaPessoa: true }));
      expect(r).toMatchObject({ ok: true, idPessoa: 50 });
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    });

    it('chamada seguinte COM consentimento: o recorte aprovado entra no lugar do snapshot de registro e o rosto vai ao facial', async () => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO, foto_pessoa: NOVA_REGISTRO }] });
      const idChamada = await chamada(m, FOTO_INTERFONE);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada, { consentimentoRosto: true }));
      expect(r).toMatchObject({ ok: true, idPessoa: 50, rosto: 'enviado' });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('chamada seguinte COM consentimento mas sem recorte: o snapshot de registro NUNCA vai ao facial', async () => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO, foto_pessoa: NOVA_REGISTRO }] });
      const idChamada = await chamada(m, SNAPSHOT_INICIO);
      const r: any = await m.cadastro.cadastrarPeloMorador(doMorador(idChamada, { consentimentoRosto: true }));
      expect(r).toMatchObject({ ok: true, idPessoa: 50, rosto: null });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_REGISTRO);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
    });
  });

  describe('porteiro (cadastrarPelaPortaria)', () => {
    it('Pessoa nova SEM consentimento (ou com ele e só o snapshot): nasce com foto_pessoa null, sem rosto', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, FOTO_INTERFONE, 'portaria');
      await m.cadastro.cadastrarPelaPortaria(doPorteiro(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
      expect(detalhesCreate(m)).toMatchObject({ consentimento_rosto: false });
      expect(detalhesCreate(m).foto_registro).toBeUndefined();

      const s = montarComPastas();
      const outra = await chamada(s, SNAPSHOT_INICIO, 'portaria');
      await s.cadastro.cadastrarPelaPortaria(doPorteiro(outra, { consentimentoRosto: true }));
      expect(s.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      semRosto(s);
    });

    it('Pessoa nova COM consentimento e recorte aprovado: ganha a foto como antes e o rosto vai ao facial', async () => {
      const m = montarComPastas();
      const idChamada = await chamada(m, FOTO_INTERFONE, 'portaria');
      const r: any = await m.cadastro.cadastrarPelaPortaria(doPorteiro(idChamada, { consentimentoRosto: true }));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      expect(m.storage.uploadDataUrl).toHaveBeenCalledWith(expect.any(String), 'visitantes');
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(r.idPessoa);
    });

    it('Pessoa reaproveitada SEM foto (foto_nova false, com consentimento): ganha o recorte na ficha, sem rosto (como antes)', async () => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO }] });
      const idChamada = await chamada(m, FOTO_INTERFONE, 'portaria');
      const r: any = await m.cadastro.cadastrarPelaPortaria(doPorteiro(idChamada, { consentimentoRosto: true, fotoNova: false }));
      expect(r).toMatchObject({ ok: true, idPessoa: 50 });
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      semRosto(m);
    });

    it('Pessoa reaproveitada COM foto: nada muda sem a troca confirmada', async () => {
      const m = montarComPastas({ pessoas: [{ ...RODRIGO, foto_pessoa: ANTIGA }] });
      const idChamada = await chamada(m, FOTO_INTERFONE, 'portaria');
      await m.cadastro.cadastrarPelaPortaria(doPorteiro(idChamada));
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semDeclaracaoNova(m);
    });
  });

  describe('portaria virtual (pedido da IA autorizado)', () => {
    const CARLOS = { id: 50, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', tipo_pessoa: 'visitante', foto_pessoa: null };

    it('Pessoa nova SEM consentimento: nasce com foto_pessoa null (a foto fica só no pedido), sem rosto', async () => {
      const m = montarComPastas();
      const { idPedido } = await pedidoDaIa(m, { consentimentoRosto: false });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ nome: 'Carlos Eduardo Souza', foto_pessoa: null, doc_identificacao: null })]);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
      expect(detalhesCreate(m)).toMatchObject({ consentimento_rosto: false });
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
    });

    it('Pessoa nova COM consentimento e recorte aprovado: ganha a foto como antes e o rosto vai ao facial', async () => {
      const m = montarComPastas();
      const { idPedido } = await pedidoDaIa(m);
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(m.tabelas['pessoas'][0].id);
      expect(detalhesCreate(m)).toMatchObject({ consentimento_rosto: true });
    });

    it('COM consentimento mas só o snapshot: nasce sem foto, sem rosto', async () => {
      const m = montarComPastas();
      const { idPedido } = await pedidoDaIa(m, { foto: SNAPSHOT_INICIO });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
    });

    it('Pessoa reaproveitada SEM foto, nome completo batendo, sem consentimento: continua sem foto, sem rosto', async () => {
      const m = montarComPastas({ pessoas: [{ ...CARLOS }] });
      const { idPedido } = await pedidoDaIa(m, { consentimentoRosto: false });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']).toEqual([expect.objectContaining({ id: 50, foto_pessoa: null })]);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
      expect(detalhesCreate(m).foto_registro).toBeUndefined();
    });

    it('Pessoa reaproveitada SEM foto, nome completo batendo, COM consentimento e recorte: ganha a foto e o rosto (como antes)', async () => {
      const m = montarComPastas({ pessoas: [{ ...CARLOS }] });
      const { idPedido } = await pedidoDaIa(m);
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('Pessoa reaproveitada COM foto: a foto fica (sem upload), sem rosto', async () => {
      const m = montarComPastas({ pessoas: [{ ...CARLOS, foto_pessoa: ANTIGA }] });
      const { idPedido } = await pedidoDaIa(m, { consentimentoRosto: false });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(ANTIGA);
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
      semRosto(m);
    });

    it('Pessoa reaproveitada só com o primeiro nome batendo (sobrenome diferente): fica sem foto', async () => {
      const m = montarComPastas({ pessoas: [{ ...CARLOS, nome: 'Carlos Pereira' }] });
      const { idPedido } = await pedidoDaIa(m, { consentimentoRosto: false });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['visitas']).toEqual([expect.objectContaining({ id_pessoa: 50 })]);
      expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
      expect(m.storage.uploadDataUrl).not.toHaveBeenCalled();
    });

    it('COM consentimento: a Pessoa com o snapshot de registro ganha o recorte aprovado e o rosto vai ao facial', async () => {
      const m = montarComPastas({ pessoas: [{ ...CARLOS, foto_pessoa: NOVA_REGISTRO }] });
      const { idPedido } = await pedidoDaIa(m);
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_VISITANTE);
      expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    });

    it('COM consentimento, Pessoa com o snapshot de registro e visita aberta (sem recorte novo): o snapshot nunca vai ao facial', async () => {
      const aberta = {
        id: 61, id_pessoa: 50, id_condominio: 1, id_apartamento: 200, is_visitante: 1, is_prestador: 0,
        data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: FIM_DO_DIA, data_saida: null,
        liberado: 1, bloqueado: 0, codigo_acesso: '515151', dias_semana: null,
      };
      const m = montarComPastas({ pessoas: [{ ...CARLOS, foto_pessoa: NOVA_REGISTRO }], visitas: [aberta] });
      const { idPedido } = await pedidoDaIa(m);
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(NOVA_REGISTRO);
      semRosto(m);
    });
  });
});

/**
 * Produção 02/12 (Boa Vista, A·106):
 *  - Vinícius (CPF): a visita da portaria virtual de ontem (até 23:59, entrou, nunca saiu) ficou aberta
 *    e a de hoje nasceu ao lado — dois cards "No local" no app. A nova visita da mesma Pessoa na mesma
 *    unidade fecha a vencida com entrada e sem saída no fim da janela dela (auditoria "encerrada
 *    automaticamente — nova visita"); a vigente segue reaproveitada como antes; outra unidade, nunca.
 *  - Erika (sem CPF): cada cadastro sem documento criava uma Pessoa nova (2000022 e 2000032). Antes de
 *    criar, a Pessoa sem documento com visita na unidade e o mesmo nome normalizado é reaproveitada —
 *    sem trocar o rosto dela; com mais de uma candidata, cria como antes e registra o aviso.
 */
describe('visita duplicada e Pessoa sem documento duplicada (produção 02/12)', () => {
  const CPF_V = '11144477735';
  /** Ontem 23:59:59 em Brasília (26/11). */
  const FIM_ONTEM = new Date(Date.UTC(2026, 10, 27, 2, 59, 59));
  const ENTRADA_ONTEM = new Date(Date.UTC(2026, 10, 26, 23, 24, 0));
  const vinicius = { id: 29, id_condominio: 1, nome: 'Vinícius Vilela', doc_identificacao: CPF_V, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
  const ontem = (o: Record<string, any> = {}) => ({
    id: 92, id_pessoa: 29, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0,
    data_hora_inicio: new Date(Date.UTC(2026, 10, 26, 20, 1)), data_hora_termino: FIM_ONTEM,
    data_entrada: ENTRADA_ONTEM, data_saida: null, liberado: 1, bloqueado: 0, codigo_acesso: '111111', dias_semana: 'qui',
    categorias: CATEGORIA_PORTARIA_VIRTUAL,
    ...o,
  });
  const visita = (m: M, id: number): any => m.tabelas['visitas']!.find((v: any) => v.id === id);
  const encerrouAuto = (m: M, id: number) =>
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CHECK_OUT', entidade_id: id, autor_tipo: 'sistema', descricao: expect.stringContaining('encerrada automaticamente — nova visita') }),
    );

  async function chamadaAtendida(m: M, por: 'portaria' | 'morador') {
    const c = await m.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: 1, tipo: 'facial_unidade', estado: 'atendida', id_facial: 12, id_apartamento: 100,
        atendida_por_tipo: por, atendida_por_id: por === 'portaria' ? 5 : 7, atendida_por_nome: por === 'portaria' ? 'Carlos' : 'Joaquim Pereira',
        foto: FOTO_INTERFONE, created_at: new Date(AGORA - 60_000),
      },
    });
    return c.id as number;
  }

  it('portaria virtual: a visita de ontem com entrada e sem saída é fechada no fim da janela e a de hoje nasce sozinha', async () => {
    const m = montar({
      pessoas: [vinicius],
      // A mesma situação em OUTRA unidade fica como está.
      visitas: [ontem(), ontem({ id: 91, id_apartamento: 200, codigo_acesso: '222222' })],
    });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Vinicius Vilela', documento: CPF_V });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();

    const nova = pedidoRow(m, idPedido)!.id_visita;
    expect(nova).toBeGreaterThan(92);
    expect(visita(m, nova)).toMatchObject({ id_pessoa: 29, id_apartamento: 100, data_saida: null });
    expect(visita(m, 92)).toMatchObject({ data_saida: FIM_ONTEM, liberado: 0, codigo_acesso: null });
    expect(visita(m, 91).data_saida).toBeNull();
    encerrouAuto(m, 92);
    // Uma só aberta da Pessoa na unidade.
    expect(m.tabelas['visitas']!.filter((v: any) => v.id_apartamento === 100 && v.data_saida === null)).toHaveLength(1);
  });

  it('portaria virtual: a vigente com entrada (está dentro) segue reaproveitada, sem visita nova nem encerramento', async () => {
    const m = montar({ pessoas: [vinicius], visitas: [ontem({ data_hora_termino: FIM_DO_DIA, data_entrada: new Date(AGORA - 600_000), dias_semana: 'sex' })] });
    const { idPedido } = await pedidoDaIa(m, { nome: 'Vinicius Vilela', documento: CPF_V });
    await m.pedidos.responder(idPedido, 7, 'autorizar');
    await m.esperar();
    expect(m.tabelas['visitas']!).toHaveLength(1);
    expect(pedidoRow(m, idPedido)!.id_visita).toBe(92);
    expect(visita(m, 92).data_saida).toBeNull();
  });

  it('porteiro na chamada: também fecha a vencida com entrada da Pessoa na unidade', async () => {
    const m = montar({ pessoas: [vinicius], visitas: [ontem()] });
    const idChamada = await chamadaAtendida(m, 'portaria');
    const r: any = await m.cadastro.cadastrarPelaPortaria({
      idChamada, idCondominio: 1, idApartamento: 100, nome: 'vinicius vilela', cpf: CPF_V, tipo: 'visita',
      consentimentoRosto: false, porteiro: { uid: 5, nome: 'Carlos' }, assistido: { nome: false, cpf: false },
    });
    expect(r).toMatchObject({ ok: true, idPessoa: 29 });
    expect(r.idVisita).not.toBe(92);
    expect(visita(m, 92).data_saida).toEqual(FIM_ONTEM);
    encerrouAuto(m, 92);
  });

  describe('Pessoa sem documento', () => {
    const erika = { id: 22, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
    /** A visita de 29/11 que expirou sem entrada. */
    const expirada = (o: Record<string, any> = {}) => ({
      id: 89, id_pessoa: 22, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0,
      data_hora_inicio: new Date(AGORA - 3 * 86_400_000), data_hora_termino: new Date(AGORA - 2 * 86_400_000),
      data_entrada: null, data_saida: null, liberado: 1, bloqueado: 0, codigo_acesso: null,
      ...o,
    });

    it('portaria virtual sem documento: reaproveita a Erika da unidade (nome sem acento/caixa) em vez de criar outra Pessoa', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'érika  VILELA', documento: null });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']!).toHaveLength(1);
      const nova: any = visita(m, pedidoRow(m, idPedido)!.id_visita);
      expect(nova).toMatchObject({ id_pessoa: 22, id_apartamento: 100 });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'CREATE', entidade_id: nova.id, detalhes: expect.objectContaining({ id_pessoa: 22, vinculo: 'nome_na_unidade' }) }),
      );
    });

    it('a reaproveitada pelo nome que já tem rosto NÃO tem o rosto trocado (nem passa pelo CompareFaces)', async () => {
      const comRosto = { ...erika, foto_pessoa: 'https://arquivos.exemplo/visitantes/erika-antiga.jpg', face_sync_status: 'synced' };
      const m = montar({ pessoas: [comRosto], visitas: [expirada()] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Erika Vilela', documento: null });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']!).toHaveLength(1);
      expect(m.tabelas['pessoas']![0].foto_pessoa).toBe('https://arquivos.exemplo/visitantes/erika-antiga.jpg');
      expect(m.comparador.semelhanca).not.toHaveBeenCalled();
      expect(visita(m, pedidoRow(m, idPedido)!.id_visita).id_pessoa).toBe(22);
    });

    it('homônima só em OUTRA unidade ou com documento: Pessoa nova, como antes', async () => {
      const m = montar({
        pessoas: [erika, { ...erika, id: 23, doc_identificacao: '52998224725' }],
        visitas: [expirada({ id_apartamento: 200 }), expirada({ id: 90, id_pessoa: 23 })],
      });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Erika Vilela', documento: null });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']!).toHaveLength(3);
      expect(visita(m, pedidoRow(m, idPedido)!.id_visita).id_pessoa).not.toBe(22);
    });

    it('mais de uma homônima na unidade: não funde — Pessoa nova e o aviso na auditoria', async () => {
      const m = montar({ pessoas: [erika, { ...erika, id: 32 }], visitas: [expirada(), expirada({ id: 93, id_pessoa: 32 })] });
      const { idPedido } = await pedidoDaIa(m, { nome: 'Erika Vilela', documento: null });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      expect(m.tabelas['pessoas']!).toHaveLength(3);
      const nova: any = visita(m, pedidoRow(m, idPedido)!.id_visita);
      expect([22, 32]).not.toContain(nova.id_pessoa);
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'CREATE', entidade_id: nova.id, detalhes: expect.objectContaining({ homonimos_na_unidade: [22, 32] }) }),
      );
    });

    it('morador na chamada sem CPF: reaproveita a Erika da unidade', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      const idChamada = await chamadaAtendida(m, 'morador');
      const r: any = await m.cadastro.cadastrarPeloMorador({
        idChamada, idCondominio: 1, idApartamento: 100, nome: 'erika vilela', cpf: null, consentimentoRosto: false,
        morador: { uid: 7, nome: 'Joaquim Pereira' }, assistido: { nome: true, cpf: false },
      });
      expect(r).toMatchObject({ ok: true, idPessoa: 22 });
      expect(m.tabelas['pessoas']!).toHaveLength(1);
    });

    it('porteiro na chamada com CPF válido novo: Pessoa nova com o CPF (o nome sozinho não puxa a sem documento)', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      const idChamada = await chamadaAtendida(m, 'portaria');
      const r: any = await m.cadastro.cadastrarPelaPortaria({
        idChamada, idCondominio: 1, idApartamento: 100, nome: 'erika vilela', cpf: '52998224725', tipo: 'visita',
        consentimentoRosto: false, porteiro: { uid: 5, nome: 'Carlos' }, assistido: { nome: false, cpf: false },
      });
      expect(r.ok).toBe(true);
      expect(r.idPessoa).not.toBe(22);
      expect(m.tabelas['pessoas']!.find((p: any) => p.id === r.idPessoa)!.doc_identificacao).toBe('52998224725');
    });

    describe('análise de 10/12: o nome OUVIDO pela IA acha a Pessoa pela busca tolerante', () => {
      it('"Érica Vilela" (homófono) reaproveita a Erika; a auditoria leva só a regra', async () => {
        const m = montar({ pessoas: [erika], visitas: [expirada()] });
        const { idPedido } = await pedidoDaIa(m, { nome: 'érica vilela', documento: null });
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        expect(m.tabelas['pessoas']!).toHaveLength(1);
        const nova: any = visita(m, pedidoRow(m, idPedido)!.id_visita);
        expect(nova).toMatchObject({ id_pessoa: 22, id_apartamento: 100 });
        expect(m.auditoria.registrar).toHaveBeenCalledWith(
          expect.objectContaining({ acao: 'CREATE', entidade_id: nova.id, detalhes: expect.objectContaining({ id_pessoa: 22, vinculo: 'nome_tolerante:homofono' }) }),
        );
      });

      it('a ligada só pela tolerante não ganha foto nem rosto (o rosto segue preso a nomesBatem)', async () => {
        const m = montar({ pessoas: [erika], visitas: [expirada()] });
        const { idPedido } = await pedidoDaIa(m, { nome: 'érica vilela', documento: null });
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        expect(m.tabelas['pessoas']![0]).toMatchObject({ id: 22, nome: 'Erika Vilela', foto_pessoa: null });
        expect(m.comparador.semelhanca).not.toHaveBeenCalled();
        // Contraste: com o nome igual (nomesBatem), a mesma Pessoa sem foto ganha a da chamada.
        const m2 = montar({ pessoas: [erika], visitas: [expirada()] });
        const outro = await pedidoDaIa(m2, { nome: 'Erika Vilela', documento: null });
        await m2.pedidos.responder(outro.idPedido, 7, 'autorizar');
        await m2.esperar();
        expect(m2.tabelas['pessoas']![0].foto_pessoa).not.toBeNull();
      });

      it('nome composto, l/r ou falso positivo: Pessoa nova, como antes', async () => {
        for (const nome of ['Elika Vilela', 'Mica Vilela', 'Erika Clara Vilela']) {
          const m = montar({ pessoas: [erika], visitas: [expirada()] });
          const { idPedido } = await pedidoDaIa(m, { nome, documento: null });
          await m.pedidos.responder(idPedido, 7, 'autorizar');
          await m.esperar();
          expect([nome, m.tabelas['pessoas']!.length]).toEqual([nome, 2]);
        }
      });

      it('revisão de 10/12: "Marcos Silva Sobrinho" ligado ao tio "Marcos Silva" (sobrenome a mais) não leva rosto de um para o outro', async () => {
        const tio = { ...erika, nome: 'Marcos Silva' };
        // Tio sem foto: a foto do sobrinho NÃO vai para a ficha do tio.
        const m = montar({ pessoas: [tio], visitas: [expirada()] });
        const { idPedido } = await pedidoDaIa(m, { nome: 'Marcos Silva Sobrinho', documento: null });
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        const nova: any = visita(m, pedidoRow(m, idPedido)!.id_visita);
        expect(nova).toMatchObject({ id_pessoa: 22 });
        expect(m.tabelas['pessoas']![0]).toMatchObject({ id: 22, nome: 'Marcos Silva', foto_pessoa: null });
        expect((m.tabelas['consentimentos_Terceiros'] ?? []).filter((c: any) => c.id_pessoa === 22)).toHaveLength(0);
        expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
        expect(m.auditoria.registrar).toHaveBeenCalledWith(
          expect.objectContaining({ acao: 'CREATE', entidade_id: nova.id, detalhes: expect.objectContaining({ vinculo: 'nome_tolerante:sobrenome-a-mais-no-fim' }) }),
        );
        // Tio com foto de rosto: a ficha dele não ganha o consentimento do sobrinho e o rosto dele não vai ao facial.
        const comFoto = { ...tio, foto_pessoa: 'https://arquivos.exemplo/visitantes/tio.jpg' };
        const m2 = montar({ pessoas: [comFoto], visitas: [expirada()] });
        const outro = await pedidoDaIa(m2, { nome: 'Marcos Silva Sobrinho', documento: null });
        await m2.pedidos.responder(outro.idPedido, 7, 'autorizar');
        await m2.esperar();
        expect(visita(m2, pedidoRow(m2, outro.idPedido)!.id_visita)).toMatchObject({ id_pessoa: 22 });
        expect(m2.tabelas['pessoas']![0].foto_pessoa).toBe('https://arquivos.exemplo/visitantes/tio.jpg');
        expect((m2.tabelas['consentimentos_Terceiros'] ?? []).filter((c: any) => c.id_pessoa === 22)).toHaveLength(0);
        expect(m2.facialCadastro.syncPessoa).not.toHaveBeenCalled();
      });

      it('revisão de 10/12: a Pessoa BLOQUEADA nunca é achada pela tolerante — Pessoa nova', async () => {
        const bloqueada = { ...erika, nome: 'Vinícius Vilela', bloqueado: 1 };
        const m = montar({ pessoas: [bloqueada], visitas: [expirada()] });
        const { idPedido } = await pedidoDaIa(m, { nome: 'Nícius Vilela', documento: null });
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        const id = pedidoRow(m, idPedido)!.id_visita;
        expect(id).toBeTruthy();
        expect(visita(m, id).id_pessoa).not.toBe(22);
        expect(m.tabelas['pessoas']!).toHaveLength(2);
      });

      it('revisão de 10/12: várias só PARECIDAS na unidade vão à auditoria como parecidas, não como homônimas', async () => {
        const m = montar({ pessoas: [erika, { ...erika, id: 32, nome: 'Erica Vilela' }], visitas: [expirada(), expirada({ id: 93, id_pessoa: 32 })] });
        const { idPedido } = await pedidoDaIa(m, { nome: 'Herica Vilela', documento: null });
        await m.pedidos.responder(idPedido, 7, 'autorizar');
        await m.esperar();
        const nova: any = visita(m, pedidoRow(m, idPedido)!.id_visita);
        expect([22, 32]).not.toContain(nova.id_pessoa);
        const detalhes = (m.auditoria.registrar as jest.Mock).mock.calls.map((c: any[]) => c[0]).find((a: any) => a.acao === 'CREATE' && a.entidade_id === nova.id)?.detalhes;
        expect(detalhes).toMatchObject({ parecidos_na_unidade: [22, 32], regra: 'nome_tolerante:homofono' });
        expect(detalhes).not.toHaveProperty('homonimos_na_unidade');
      });

      it('o nome DIGITADO (morador na chamada) continua exato: "érica vilela" não puxa a Erika', async () => {
        const m = montar({ pessoas: [erika], visitas: [expirada()] });
        const idChamada = await chamadaAtendida(m, 'morador');
        const r: any = await m.cadastro.cadastrarPeloMorador({
          idChamada, idCondominio: 1, idApartamento: 100, nome: 'érica vilela', cpf: null, consentimentoRosto: false,
          morador: { uid: 7, nome: 'Joaquim Pereira' }, assistido: { nome: true, cpf: false },
        });
        expect(r.ok).toBe(true);
        expect(r.idPessoa).not.toBe(22);
        expect(m.tabelas['pessoas']!).toHaveLength(2);
      });
    });
  });
});

/**
 * Pedido do dono (02/12): ao digitar o nome no cadastro da chamada, o console lista as Pessoas JÁ cadastradas no
 * condomínio (visitantes e prestadores) e o porteiro escolhe uma — o cadastro reaproveita AQUELA Pessoa (id_pessoa),
 * sem criar outra e sem trocar o rosto fora das regras de sempre.
 */
describe('pessoa escolhida na lista do cadastro da chamada (pedido do dono, 02/12)', () => {
  const CPF = '52998224725';
  const ERIKA = { id: 2000022, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 0 };
  const JOAO = { id: 2000030, id_condominio: 1, nome: 'João Prestes', doc_identificacao: null, tipo_pessoa: 'prestador', foto_pessoa: null, bloqueado: 0 };
  const DE_OUTRO = { id: 2000040, id_condominio: 2, nome: 'Erika Vilela', doc_identificacao: '11144477735', tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };

  async function chamadaDoPorteiro(m: M, foto: string | null = FOTO_INTERFONE) {
    const c = await m.prisma.interfone_Chamadas.create({
      data: {
        id_condominio: 1, tipo: 'facial_portaria', estado: 'atendida', id_facial: 12, id_apartamento: null,
        atendida_por_tipo: 'portaria', atendida_por_id: 5, atendida_por_nome: 'Carlos', foto, created_at: new Date(AGORA - 60_000),
      },
    });
    return c.id as number;
  }

  function entrada(idChamada: number, o: Partial<EntradaCadastroPortaria> = {}): EntradaCadastroPortaria {
    return {
      idChamada, idCondominio: 1, idApartamento: 200, nome: 'Erika Vilela', cpf: null, tipo: 'visita',
      consentimentoRosto: false, porteiro: { uid: 5, nome: 'Carlos' }, assistido: { nome: false, cpf: false }, ...o,
    };
  }

  describe('buscarPessoasParaCadastro', () => {
    const VISITAS = [
      { id: 900, id_pessoa: ERIKA.id, id_condominio: 1, id_apartamento: 200, is_visitante: 1, is_prestador: 0, created_at: new Date(AGORA - 5 * 86_400_000) },
      { id: 901, id_pessoa: ERIKA.id, id_condominio: 1, id_apartamento: 100, is_visitante: 1, is_prestador: 0, created_at: new Date(AGORA - 86_400_000) },
    ];

    it('nome com 2+ letras: visitantes e prestadores do condomínio, CPF mascarado, tipo e a última unidade visitada', async () => {
      const m = montar({ pessoas: [ERIKA, JOAO, DE_OUTRO], visitas: VISITAS });
      const r = await m.cadastro.buscarPessoasParaCadastro(1, 'Eri');
      expect(r).toEqual([
        { id: ERIKA.id, nome: 'Erika Vilela', tipo: 'visitante', foto: FOTO_VISITANTE, cpf_mascarado: '***.***.*47-25', bloqueado: false, ultima_unidade: { id: 100, rotulo: 'Bloco A · Apto 106' } },
      ]);
      const p = await m.cadastro.buscarPessoasParaCadastro(1, 'Jo');
      expect(p).toEqual([{ id: JOAO.id, nome: 'João Prestes', tipo: 'prestador', foto: null, cpf_mascarado: null, bloqueado: false, ultima_unidade: null }]);
      // O CPF cheio nunca sai.
      expect(JSON.stringify(r)).not.toContain(CPF);
    });

    it('menos de 2 letras (ou só espaços/sinais): lista vazia sem consultar', async () => {
      const m = montar({ pessoas: [ERIKA] });
      const achar = jest.spyOn(m.prisma.pessoas, 'findMany');
      expect(await m.cadastro.buscarPessoasParaCadastro(1, 'E')).toEqual([]);
      expect(await m.cadastro.buscarPessoasParaCadastro(1, '  .  ')).toEqual([]);
      expect(achar).not.toHaveBeenCalled();
    });

    it('várias palavras: cada uma começa uma palavra do nome; no máximo 6, quem começa com o termo primeiro', async () => {
      const muitas = Array.from({ length: 9 }, (_, i) => ({ id: 3000 + i, id_condominio: 1, nome: `Maria Erika ${i}`, doc_identificacao: null, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 }));
      const m = montar({ pessoas: [...muitas, ERIKA] });
      const r = await m.cadastro.buscarPessoasParaCadastro(1, 'Erika');
      expect(r).toHaveLength(6);
      expect(r[0].id).toBe(ERIKA.id);
      expect((await m.cadastro.buscarPessoasParaCadastro(1, 'Erika Vil')).map((p) => p.id)).toEqual([ERIKA.id]);
      expect(await m.cadastro.buscarPessoasParaCadastro(1, 'Erika Xyz')).toEqual([]);
    });
  });

  it('cadastrar com a Pessoa escolhida: reaproveita ESSA Pessoa (sem CPF no corpo), nada de Pessoa nova, documento mantido', async () => {
    const m = montar({ pessoas: [ERIKA] });
    const idChamada = await chamadaDoPorteiro(m);
    const r = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: ERIKA.id }));
    expect(r).toMatchObject({ ok: true, idPessoa: ERIKA.id, nomePessoa: 'Erika Vilela' });
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['pessoas'][0]).toMatchObject({ id: ERIKA.id, doc_identificacao: CPF, foto_pessoa: FOTO_VISITANTE });
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['visitas'][0]).toMatchObject({ id_pessoa: ERIKA.id, id_apartamento: 200 });
    const criado = (m.auditoria.registrar.mock.calls as any[]).map((c) => c[0]).find((a) => a.acao === 'CREATE');
    expect(criado.detalhes).toMatchObject({ id_pessoa: ERIKA.id, pessoa_escolhida: true });
  });

  it('sem a escolha, o mesmo nome sem CPF numa unidade nova cria outra Pessoa (é o que a lista evita)', async () => {
    const m = montar({ pessoas: [ERIKA] });
    const idChamada = await chamadaDoPorteiro(m);
    const r: any = await m.cadastro.cadastrarPelaPortaria(entrada(idChamada));
    expect(r.idPessoa).not.toBe(ERIKA.id);
    expect(m.tabelas['pessoas']).toHaveLength(2);
  });

  it('Pessoa de outro condomínio (ou inexistente): 403, nada criado', async () => {
    const m = montar({ pessoas: [ERIKA, DE_OUTRO] });
    const idChamada = await chamadaDoPorteiro(m);
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: DE_OUTRO.id }))).rejects.toMatchObject({ status: 403 });
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: 999 }))).rejects.toMatchObject({ status: 403 });
    expect(m.tabelas['pessoas']).toHaveLength(2);
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('nome ou CPF que não são os da Pessoa escolhida: 400, nada criado', async () => {
    const m = montar({ pessoas: [ERIKA] });
    const idChamada = await chamadaDoPorteiro(m);
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: ERIKA.id, nome: 'Joana Souza' }))).rejects.toMatchObject({ status: 400 });
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: ERIKA.id, cpf: '11144477735' }))).rejects.toMatchObject({ status: 400 });
    expect(m.tabelas['visitas']).toHaveLength(0);
    // O próprio CPF dela pode ir junto.
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: ERIKA.id, cpf: CPF }))).resolves.toMatchObject({ ok: true, idPessoa: ERIKA.id });
    expect(m.tabelas['pessoas']).toHaveLength(1);
  });

  it('Pessoa escolhida bloqueada: pessoa_bloqueada, nada criado', async () => {
    const m = montar({ pessoas: [{ ...ERIKA, bloqueado: 1 }] });
    const idChamada = await chamadaDoPorteiro(m);
    await expect(m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: ERIKA.id }))).resolves.toEqual({ ok: false, motivo: 'pessoa_bloqueada' });
    expect(m.tabelas['visitas']).toHaveLength(0);
  });

  it('rosto: a foto que ela já tem só é trocada com foto nova + consentimento + "é a mesma pessoa" (regras de sempre)', async () => {
    const m = montar({ pessoas: [ERIKA] });
    const idChamada = await chamadaDoPorteiro(m);
    await m.cadastro.cadastrarPelaPortaria(entrada(idChamada, { idPessoa: ERIKA.id, consentimentoRosto: true, fotoNova: true, confirmouMesmaPessoa: false }));
    expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
  });
});

describe('IA completa o cadastro (14/12)', () => {
  const CPF_NOVO = '52998224725';
  const CPF_V = '11144477735';
  const FOTO_ROSTO = 'https://arquivos.exemplo/visitantes/erika-antiga.jpg';
  const FOTO_REGISTRO = 'https://arquivos.exemplo/visitantes/registro/erika-snapshot.jpg';
  const erika = { id: 22, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null, doc_origem: null, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
  const vinicius = { id: 29, id_condominio: 1, nome: 'Vinícius Vilela', doc_identificacao: CPF_V, doc_origem: null, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
  /** Visita que expirou sem entrada (a homônima sem documento precisa de visita na unidade). */
  const expirada = (o: Record<string, any> = {}) => ({
    id: 89, id_pessoa: 22, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0,
    data_hora_inicio: new Date(AGORA - 3 * 86_400_000), data_hora_termino: new Date(AGORA - 2 * 86_400_000),
    data_entrada: null, data_saida: null, liberado: 1, bloqueado: 0, codigo_acesso: null,
    ...o,
  });
  /** Aberta e vigente (em qualquer unidade): a foto não é oferecida. */
  const aberta = (o: Record<string, any> = {}) => expirada({ id: 95, id_apartamento: 200, data_hora_termino: FIM_DO_DIA, ...o });
  const situacao = (m: M, nome: string, documento: string | null = null) => m.cadastro.situacaoDoCadastro(1, 100, nome, documento);
  const pessoa = (m: M, id: number): any => m.tabelas['pessoas']!.find((p: any) => p.id === id);
  const visita = (m: M, id: number): any => m.tabelas['visitas']!.find((v: any) => v.id === id);

  describe('situacaoDoCadastro (a régua do esperados_hoje)', () => {
    it('sem documento e sem foto, nome completo batendo: falta foto e cpf', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      await expect(situacao(m, 'érika  VILELA')).resolves.toEqual({ achado: true, falta: ['foto', 'cpf'] });
    });

    it('com foto de rosto: falta só o cpf; a foto só de registro conta como sem foto', async () => {
      const m = montar({ pessoas: [{ ...erika, foto_pessoa: FOTO_ROSTO }], visitas: [expirada()] });
      await expect(situacao(m, 'Erika Vilela')).resolves.toEqual({ achado: true, falta: ['cpf'] });
      const m2 = montar({ pessoas: [{ ...erika, foto_pessoa: FOTO_REGISTRO }], visitas: [expirada()] });
      await expect(situacao(m2, 'Erika Vilela')).resolves.toEqual({ achado: true, falta: ['foto', 'cpf'] });
    });

    it('achada pelo documento dito (com o nome) e sem foto: falta só a foto; com foto: completo (falta vazia)', async () => {
      const m = montar({ pessoas: [vinicius] });
      await expect(situacao(m, 'Vinicius Vilela', CPF_V)).resolves.toEqual({ achado: true, falta: ['foto'] });
      const m2 = montar({ pessoas: [{ ...vinicius, foto_pessoa: 'https://arquivos.exemplo/visitantes/v.jpg' }] });
      await expect(situacao(m2, 'Vinicius Vilela', CPF_V)).resolves.toEqual({ achado: true, falta: [] });
    });

    it('documento dito nesta consulta: não oferece o cpf (o dito vai no pedido)', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      await expect(situacao(m, 'Erika Vilela', CPF_NOVO)).resolves.toEqual({ achado: true, falta: ['foto'] });
      await expect(situacao(m, 'Erika Vilela', 'MG1234567')).resolves.toEqual({ achado: true, falta: ['foto'] });
    });

    it('com visita aberta em OUTRA unidade: não oferece a foto', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada(), aberta()] });
      await expect(situacao(m, 'Erika Vilela')).resolves.toEqual({ achado: true, falta: ['cpf'] });
    });

    it('bancada 14/12 (chamada 259): visita aberta só NESTA unidade (a de hoje) não impede oferecer a foto', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada(), aberta({ id_apartamento: 100 })] });
      await expect(situacao(m, 'Erika Vilela')).resolves.toEqual({ achado: true, falta: ['foto', 'cpf'] });
    });

    it('documento só dito à IA (doc_origem ia): achado, mas não oferece foto nem cpf', async () => {
      const m = montar({ pessoas: [{ ...vinicius, doc_origem: 'ia' }] });
      await expect(situacao(m, 'Vinicius Vilela', CPF_V)).resolves.toEqual({ achado: true, falta: [] });
    });

    it('achada só pelo CPF + sobrenomes (outro primeiro nome): achado, nada a completar', async () => {
      const m = montar({ pessoas: [{ ...vinicius, nome: 'Vinicius Vilela Rufini' }] });
      await expect(situacao(m, 'nisio villela ruffini', CPF_V)).resolves.toEqual({ achado: true, falta: [] });
    });

    it('não achou: null (nome de ninguém, homônima só em outra unidade, sem documento nem visita)', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada({ id_apartamento: 200 })] });
      await expect(situacao(m, 'Erika Vilela')).resolves.toBeNull();
      await expect(situacao(m, 'Fulano de Tal')).resolves.toBeNull();
      // Vinícius tem documento: o nome sozinho não o acha.
      const m2 = montar({ pessoas: [vinicius] });
      await expect(situacao(m2, 'Vinicius Vilela')).resolves.toBeNull();
    });

    it('várias homônimas sem documento na unidade: null', async () => {
      const m = montar({ pessoas: [erika, { ...erika, id: 32 }], visitas: [expirada(), expirada({ id: 93, id_pessoa: 32 })] });
      await expect(situacao(m, 'Erika Vilela')).resolves.toBeNull();
    });

    it('achada só pela tolerância do nome falado ("Érica" × Erika): null', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      await expect(situacao(m, 'érica vilela')).resolves.toBeNull();
    });

    it('bloqueada (ou parecida com bloqueada): null', async () => {
      const m = montar({ pessoas: [{ ...erika, bloqueado: 1 }], visitas: [expirada()] });
      await expect(situacao(m, 'Erika Vilela')).resolves.toBeNull();
      const m2 = montar({
        pessoas: [erika, { id: 40, id_condominio: 1, nome: 'Erika Vilela Santos', doc_identificacao: CPF_NOVO, bloqueado: 1 }],
        visitas: [expirada()],
      });
      await expect(situacao(m2, 'Erika Vilela', CPF_NOVO)).resolves.toBeNull();
    });

    it('migração desligada ou banco com erro: null, sem lançar; nada é gravado', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'false';
      await expect(situacao(m, 'Erika Vilela')).resolves.toBeNull();
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      (m.prisma.pessoas.findMany as jest.Mock).mockRejectedValueOnce(new Error('banco fora'));
      await expect(situacao(m, 'Erika Vilela')).resolves.toBeNull();
      expect(m.prisma.pessoas.updateMany).not.toHaveBeenCalled();
      expect(m.auditoria.registrar).not.toHaveBeenCalled();
    });
  });

  describe('cadastrar: a reaproveitada sem documento ganha o CPF dito (desenho item 3)', () => {
    async function autorizar(m: M, nome: string, documento: string | null) {
      const { idPedido } = await pedidoDaIa(m, { nome, documento });
      await m.pedidos.responder(idPedido, 7, 'autorizar');
      await m.esperar();
      return idPedido;
    }

    it('nome completo batendo + CPF válido de ninguém: grava o CPF com o selo ia; auditoria sem o CPF', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      const idPedido = await autorizar(m, 'Erika Vilela', '529.982.247-25');
      expect(m.tabelas['pessoas']!).toHaveLength(1);
      expect(pessoa(m, 22)).toMatchObject({ doc_identificacao: CPF_NOVO, doc_origem: 'ia', nome: 'Erika Vilela' });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ acao: 'UPDATE', entidade_id: 22, detalhes: expect.objectContaining({ id_pedido: idPedido, documento_completado: true, doc_origem: 'ia' }) }),
      );
      const auditorias = JSON.stringify((m.auditoria.registrar as jest.Mock).mock.calls);
      expect(auditorias).not.toContain(CPF_NOVO);
      expect(auditorias).not.toContain('529.982.247-25');
      expect(visita(m, pedidoRow(m, idPedido)!.id_visita).id_pessoa).toBe(22);
    });

    it('a Pessoa já tem documento: nada muda', async () => {
      const comRg = { ...erika, doc_identificacao: 'MG1234567' };
      const m = montar({ pessoas: [comRg], visitas: [expirada()] });
      await autorizar(m, 'Erika Vilela', 'MG1234567');
      expect(pessoa(m, 22)).toMatchObject({ doc_identificacao: 'MG1234567', doc_origem: null });
    });

    it('achada só pela tolerância: não grava o CPF', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      await autorizar(m, 'érica vilela', CPF_NOVO);
      expect(pessoa(m, 22)).toMatchObject({ doc_identificacao: null, doc_origem: null });
    });

    it('CPF inválido ou outro documento (RG): não grava', async () => {
      for (const documento of ['52998224724', 'MG-12.345.678']) {
        const m = montar({ pessoas: [erika], visitas: [expirada()] });
        await autorizar(m, 'Erika Vilela', documento);
        expect(pessoa(m, 22)).toMatchObject({ doc_identificacao: null, doc_origem: null });
      }
    });

    it('CPF já de outra Pessoa do condomínio: não grava (nem tira dela)', async () => {
      const marcos = { id: 40, id_condominio: 1, nome: 'Marcos Lima', doc_identificacao: CPF_NOVO, doc_origem: null, foto_pessoa: null, bloqueado: 0 };
      const m = montar({ pessoas: [erika, marcos], visitas: [expirada()] });
      await autorizar(m, 'Erika Vilela', CPF_NOVO);
      expect(pessoa(m, 22)).toMatchObject({ doc_identificacao: null });
      expect(pessoa(m, 40)).toMatchObject({ doc_identificacao: CPF_NOVO });
    });

    it('corrida (a unique estoura na escrita): o cadastro segue sem o CPF, sem lançar', async () => {
      const m = montar({ pessoas: [erika], visitas: [expirada()] });
      const original = (m.prisma.pessoas.updateMany as jest.Mock).getMockImplementation()!;
      (m.prisma.pessoas.updateMany as jest.Mock).mockImplementation(async (a: any) => {
        if (a?.data?.doc_identificacao) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        return original(a);
      });
      const idPedido = await autorizar(m, 'Erika Vilela', CPF_NOVO);
      expect(pessoa(m, 22)).toMatchObject({ doc_identificacao: null });
      expect(pedidoRow(m, idPedido)!.id_visita).toBeTruthy();
    });

    it('Pessoa nova (ninguém achado) segue como antes: nasce com o CPF e o selo ia', async () => {
      const m = montar();
      await autorizar(m, 'Erika Vilela', CPF_NOVO);
      expect(m.tabelas['pessoas']!).toHaveLength(1);
      expect(m.tabelas['pessoas']![0]).toMatchObject({ doc_identificacao: CPF_NOVO, doc_origem: 'ia' });
    });
  });
});

// Revisão 14/12 (spec 2026-12-14-ia-convite-pin, crítico 2): o PIN certo do convite. Só a Visita DO CONVITE (nunca
// uma nova); a foto da chamada vai para a Pessoa dela com consentimento, nome completo batendo e sem foto de rosto.
describe('cadastro pelo PIN do convite', () => {
  const CARLOS = { id: 1, id_condominio: 1, nome: 'Carlos Eduardo Souza', doc_identificacao: 'MG12345678', foto_pessoa: null };
  const CONVITE = { id: 50, id_pessoa: 1, id_condominio: 1, id_apartamento: 100, bloqueado: 0, liberado: 1, data_saida: null, data_entrada: null, data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: new Date(AGORA + 5 * 3_600_000), codigo_acesso: '451233' };

  async function peloConvite(m: M, o: { nome?: string; consentimentoRosto?: boolean; idVisita?: number | null } = {}) {
    const c = await m.prisma.interfone_Chamadas.create({
      data: { id_condominio: 1, tipo: 'facial_unidade', estado: 'ia', id_facial: 12, id_apartamento: 100, motivo_portaria: 'nao_atendeu', destino: 'central', ia_iniciada_em: new Date(AGORA - 30_000), foto: FOTO_INTERFONE, created_at: new Date(AGORA - 60_000) },
    });
    (m.push as any).entrouPeloConvite = jest.fn(async () => undefined);
    const p = await m.pedidos.criar({
      idChamada: c.id, idApartamento: 100, nome: o.nome ?? 'Carlos Eduardo Souza', motivo: 'Visita', tipo: 'visita', origem: 'ia',
      documento: 'MG12345678', cadastrar: true, consentimentoRosto: o.consentimentoRosto ?? true, esperadoHoje: true, semAviso: true,
    });
    await m.pedidos.autorizarPeloConvite(p.id, o.idVisita === undefined ? 50 : o.idVisita);
    await m.esperar();
    return p.id;
  }

  it('Pessoa sem foto, nome completo e consentimento: a foto vai para ela, o rosto ao facial, e só a Visita do convite', async () => {
    const m = montar({ pessoas: [{ ...CARLOS }], visitas: [{ ...CONVITE }] });
    const id = await peloConvite(m);
    expect(m.tabelas['pessoas'].find((x: any) => x.id === 1).foto_pessoa).toBeTruthy();
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(1);
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(pedidoRow(m, id).id_visita).toBe(50);
    expect(m.tabelas['visitas'][0].data_entrada).toBeTruthy();
  });

  it('nome dito diferente do convite: vincula e marca a entrada, mas a foto não vai para a Pessoa', async () => {
    const m = montar({ pessoas: [{ ...CARLOS }], visitas: [{ ...CONVITE }] });
    await peloConvite(m, { nome: 'Carlos Pereira' });
    expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.tabelas['visitas']).toHaveLength(1);
  });

  it('sem consentimento ou Pessoa que já tem foto de rosto: nada de foto', async () => {
    const m = montar({ pessoas: [{ ...CARLOS }], visitas: [{ ...CONVITE }] });
    await peloConvite(m, { consentimentoRosto: false });
    expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
    const m2 = montar({ pessoas: [{ ...CARLOS, foto_pessoa: 'https://arquivos.exemplo/visitantes/antiga.jpg' }], visitas: [{ ...CONVITE }] });
    await peloConvite(m2);
    expect(m2.tabelas['pessoas'][0].foto_pessoa).toBe('https://arquivos.exemplo/visitantes/antiga.jpg');
  });

  it('convite do cadastro antigo (sem Visita): o portão abre, nenhuma Visita é criada', async () => {
    const m = montar({ pessoas: [{ ...CARLOS }], visitas: [] });
    const id = await peloConvite(m, { idVisita: null });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(pedidoRow(m, id).estado).toBe('autorizado');
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledTimes(1);
  });
});
