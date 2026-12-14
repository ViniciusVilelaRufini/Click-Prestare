import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import { escutaPermitida, InterfoneEscutaService } from './interfone-escuta.service';
import { InterfoneVersaoAtendeuService } from './interfone-versao-atendeu.service';
import { InterfoneAppController } from './interfone-app.controller';
import { INTERFONE_VERSAO_ESCUTA } from './interfone-push.service';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Pedido do dono (01/12): "Ver portão" (unidade_facial — o MORADOR liga pelo app para o facial do condomínio)
 * ganha o mesmo da chamada que o visitante faz do facial para a unidade (facial_unidade): a escuta da IA
 * (Transcribe) ouve quem está no portão, o app mostra "IA ouvindo" e o cadastro rápido com nome/CPF/motivo
 * ouvidos (e foto), além do abrir que já existia. Só o morador que LIGOU (id_user_origem = atendida_por_id),
 * só em condomínio com a portaria virtual, só com o app novo (R-versao: a versão vai no ligar-portao).
 */

const AGORA = Date.UTC(2026, 11, 1, 17, 5, 30);
const FOTO_INTERFONE = 'https://arquivos.exemplo/interfone/rosto/1-abc.jpg';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const CPF = '52998224725';
const ENV = 'IA_PORTAO_CONDOMINIOS';
const SEGREDO = 'segredo-token-voz';

const antes = { lista: process.env[ENV], pessoas: process.env['PESSOAS_MIGRATION_ENABLED'], t: process.env['VOZ_TOKEN_SECRET'], u: process.env['VOZ_TURN_SECRET'] };
beforeEach(() => {
  process.env[ENV] = '1';
  process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  process.env['VOZ_TOKEN_SECRET'] = SEGREDO;
  process.env['VOZ_TURN_SECRET'] = 'turn';
});
afterAll(() => {
  for (const [k, v] of [[ENV, antes.lista], ['PESSOAS_MIGRATION_ENABLED', antes.pessoas], ['VOZ_TOKEN_SECRET', antes.t], ['VOZ_TURN_SECRET', antes.u]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const ANA = { papel: 'morador' as const, uid: 7, nome: 'Ana Morador' };
const BRUNO = { papel: 'morador' as const, uid: 8, nome: 'Bruno Morador' };
const CARLA = { papel: 'morador' as const, uid: 9, nome: 'Carla Vizinha' };
const CORPO = { nome: 'Érica Vilela', usar_cpf_ouvido: true, consentimento_rosto: false };

function montar(o: { semIa?: boolean; fotos?: any } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      {
        id: 1,
        nome: 'Residencial Boa Vista',
        ativo: 1,
        interfone_contratado: 1,
        interfone_ativo: 1,
        central_contratada: 1,
        ia_portao_ativa: o.semIa ? 0 : 1,
        interfone_toque_apto_s: 30,
        interfone_toque_portaria_s: 45,
        interfone_transferir: 1,
      },
    ],
    apartamentos: [
      { id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '1106' },
      { id: 200, id_condominio: 1, apto: '201', bloco: 'A', interfone_ramal: '1201' },
    ],
    users: [
      { id: 7, name: 'Ana Morador', interfone_receber: 1 },
      { id: 8, name: 'Bruno Morador', interfone_receber: 1 },
      { id: 9, name: 'Carla Vizinha', interfone_receber: 1 },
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
        ip: '10.0.0.5',
        porta: 80,
        interfone_habilitado: 1,
        interfone_senha: 'senha-sip',
        interfone_blocos: null,
        interfone_dtmf: null,
        interfone_registrado: 1,
      },
    ],
    pessoas: [],
    visitas: [],
    consentimentos_Terceiros: [],
    deliveryAtendimentos: [],
    interfone_Chamadas: [],
  });
  const push = { tocar: jest.fn(async () => ({ tocou: 0, semApp: 0, ids: [] })), fim: jest.fn(async () => undefined), perdida: jest.fn(async () => undefined), podemTocar: jest.fn(async () => []) };
  const voz = { dtmf: jest.fn(async () => false), encerrar: jest.fn(async () => true), pararEscuta: jest.fn(async () => true) };
  const realtime = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn(), porteirosOnline: jest.fn(async () => true), centralOnline: jest.fn(async () => false) };
  const portao = { abrirDispositivoInterno: jest.fn(async () => ({ ok: true })), registrarAberturaExterna: jest.fn(async () => undefined) };
  const facialCadastro = { syncPessoa: jest.fn(async () => ({})) };
  const storage = {
    assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`),
    isDataUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:'),
    uploadDataUrl: jest.fn(async () => 'https://arquivos.exemplo/visitantes/2-def.jpg'),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
    ehArquivoDoBucket: () => false,
    normalizarUrl: (v: unknown) => v,
    lerArquivoBytes: jest.fn(async (u: string) => (u === FOTO_INTERFONE ? JPEG : null)),
    chaveDoArquivo: (u: string) => (typeof u === 'string' && u.startsWith('https://arquivos.exemplo/') ? u.slice('https://arquivos.exemplo/'.length) : null),
  };
  const auditoria = { registrar: jest.fn(async () => 1) };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
  (nucleo as any).dormir = async () => undefined;
  const pessoas = new PessoasService(banco.prisma);
  const cadastro = new InterfoneCadastroService(
    banco.prisma,
    new VisitasService(banco.prisma, pessoas),
    facialCadastro as any,
    auditoria as any,
    storage as any,
    new ConsentimentosTerceirosService(banco.prisma),
  );
  cadastro.agora = () => AGORA;
  const versoes = new InterfoneVersaoAtendeuService();
  const fotos = o.fotos ?? { iniciarCacaDoRosto: jest.fn(), pararCacaDoRosto: jest.fn(), tirarFotoAgora: jest.fn(async () => ({ ok: true })), fotoDoRosto: jest.fn(async () => ({ ok: false, motivo: 'sem_rosto' })), statusDoRosto: jest.fn(async () => 'procurando') };
  const escuta = new InterfoneEscutaService(nucleo, realtime as any, fotos, versoes);
  escuta.agora = () => AGORA;
  escuta.reconferirErroMs = 0;
  const acoes = new InterfoneAcoesService(
    banco.prisma, nucleo, push as any, voz as any, portao as any, auditoria as any, storage as any, cadastro, fotos, escuta, versoes,
  );
  acoes.agora = () => AGORA;
  return { ...banco, acoes, escuta, nucleo, portao, voz, auditoria, fotos, esperar: () => nucleo.ociosos() };
}

/** O morador liga para o portão (app novo, versão da escuta) e o facial atende (evento do serviço de voz). */
async function verPortaoAtendido(m: ReturnType<typeof montar>, ...versao: unknown[]) {
  const d = await m.acoes.ligarPortao(ANA, 100, 12, ...(versao.length ? versao : [INTERFONE_VERSAO_ESCUTA]));
  await m.nucleo.evento(d.id, { evento: 'atendida', papel: 'morador', uid: 7 });
  return d.id;
}

async function ouviu(m: ReturnType<typeof montar>, id: number, texto = 'meu nome é érica vilela, cpf 529.982.247-25, vim visitar a ana') {
  await expect(m.escuta.inicio(id)).resolves.toEqual({ ok: true });
  await m.escuta.trecho(id, texto);
}

describe('escutaPermitida na unidade_facial ("Ver portão")', () => {
  const ver = () => ({
    id: 9,
    id_condominio: 1,
    tipo: 'unidade_facial',
    estado: 'atendida',
    atendida_por_tipo: 'morador',
    atendida_por_id: 7,
    id_user_origem: 7,
    condominio: { central_contratada: 1, ia_portao_ativa: 1 },
  });

  it('só o morador que ligou, atendida, em condomínio da portaria virtual', () => {
    expect(escutaPermitida(ver())).toBe(true);
    expect(escutaPermitida({ ...ver(), id_user_origem: 8 })).toBe(false);
    expect(escutaPermitida({ ...ver(), id_user_origem: null })).toBe(false);
    expect(escutaPermitida({ ...ver(), atendida_por_tipo: 'portaria' })).toBe(false);
    expect(escutaPermitida({ ...ver(), condominio: { central_contratada: 1, ia_portao_ativa: 0 } })).toBe(false);
    expect(escutaPermitida({ ...ver(), estado: 'chamando' })).toBe(false);
  });
});

describe('escuta na ligação do morador para o portão', () => {
  it('app novo: inicio ok, guarda "ouvindo" para o morador que ligou e começa a caça do rosto; nada no socket', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await expect(m.escuta.inicio(id)).resolves.toEqual({ ok: true });
    expect(m.fotos.iniciarCacaDoRosto).toHaveBeenCalledWith(id);
    expect(await m.escuta.escutaDoMorador(id, 7)).toMatchObject({ escuta: 'ouvindo' });
    expect(await m.escuta.escutaDoMorador(id, 8)).toBeNull();
  });

  it('R-versao: ligar-portao sem a versão (app antigo) ou com versão < 4 → fora do escopo', async () => {
    for (const v of [undefined, null, 3]) {
      const m = montar();
      const id = await verPortaoAtendido(m, v);
      await expect(m.escuta.inicio(id)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
      expect(m.fotos.iniciarCacaDoRosto).not.toHaveBeenCalled();
    }
  });

  it('condomínio sem a portaria virtual: fora do escopo', async () => {
    const m = montar({ semIa: true });
    const id = await verPortaoAtendido(m);
    await expect(m.escuta.inicio(id)).resolves.toEqual({ ok: false, motivo: 'fora_do_escopo' });
  });

  it('estado no app: escuta e sugestão (CPF mascarado) só para quem ligou; outro morador da unidade não vê', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await ouviu(m, id);
    const r: any = await m.acoes.estadoParaApp(id, 7);
    expect(r).toMatchObject({ tipo: 'unidade_facial', estado: 'atendida', atendida_por_mim: true, escuta: 'ouvindo' });
    expect(r.sugestao).toMatchObject({ nome: 'Érica Vilela', tem_cpf: true, tipo: 'visita' });
    expect(JSON.stringify(r)).not.toContain(CPF);
    await expect(m.acoes.estadoParaApp(id, 8)).resolves.toMatchObject({ escuta: null, sugestao: null, atendida_por_mim: false });
    await expect(m.acoes.estadoParaApp(id, 9)).rejects.toMatchObject({ status: 403 });
  });
});

describe('cadastro rápido do morador na unidade_facial', () => {
  it('cadastrar e abrir: visita na unidade de quem ligou, abre o facial chamado; auditoria com o nome do visitante; para a escuta', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await ouviu(m, id);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(id, ANA, CORPO);
    expect(r).toMatchObject({ ok: true, aberto: true });
    const pessoa = m.tabelas['pessoas'][0];
    expect(pessoa).toMatchObject({ nome: 'Érica Vilela', doc_identificacao: CPF });
    expect(m.tabelas['visitas'][0]).toMatchObject({ user: 7, id_apartamento: 100, data_entrada: expect.any(Date) });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ origem: 'interfone', nomePessoa: 'Érica Vilela', credencial: `interfone:morador:${id}` }),
    );
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', autor_id: 7, descricao: expect.stringContaining('Érica Vilela') }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
    await m.esperar();
    expect(m.voz.pararEscuta).toHaveBeenCalledWith(id);
  });

  it('produção 01/12 (chamada 182): cadastrou e o portão não abriu; o "Abrir" seguinte sai com o visitante e marca a entrada', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await ouviu(m, id);
    m.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, incerto: false } as any);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, ANA, CORPO)).resolves.toMatchObject({ ok: true, aberto: false });
    const visita = m.tabelas['visitas'][0];
    expect(m.tabelas['interfone_Chamadas'].find((c) => c.id === id)?.id_visita_cadastro).toBe(visita.id);

    m.acoes.agora = () => AGORA + 6_000;
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenLastCalledWith(
      12,
      expect.objectContaining({
        nomePessoa: 'Érica Vilela',
        credencial: `interfone:morador:${id}`,
        refs: expect.objectContaining({ origem: 'morador_interfone', id_chamada: id, id_visita: visita.id }),
      }),
    );
    expect(m.auditoria.registrar).toHaveBeenLastCalledWith(
      expect.objectContaining({ acao: 'INTERFONE_ABRIR', autor_id: 7, descricao: expect.stringContaining('Érica Vilela') }),
    );
    expect(m.tabelas['visitas'][0].data_entrada).toEqual(new Date(AGORA + 6_000));
  });

  it('entrega: abre o facial chamado sem cadastrar ninguém', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await ouviu(m, id, 'é entrega do ifood');
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, ANA, { tipo: 'entrega' } as any)).resolves.toEqual({ ok: true, aberto: true });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ tipoPessoa: 'entregador' }));
  });

  it('só quem ligou: outro morador da unidade atendida_por_outro; de outra unidade 403; nada criado, portão fechado', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await ouviu(m, id);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, BRUNO, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'atendida_por_outro' });
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, CARLA, CORPO)).rejects.toMatchObject({ status: 403 });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('atendida por um morador que não é quem ligou (dado incoerente): cadastro_indisponivel', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    m.tabelas['interfone_Chamadas'][0].id_user_origem = 8;
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, ANA, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'cadastro_indisponivel' });
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('condomínio sem a portaria virtual: cadastro_indisponivel (o abrir simples continua)', async () => {
    const m = montar({ semIa: true });
    const id = await verPortaoAtendido(m);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(id, ANA, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'cadastro_indisponivel' });
    await expect(m.acoes.abrir(id, ANA)).resolves.toEqual({ ok: true });
  });

  it('tirar foto agora: só o morador que ligou; sem IA indisponível', async () => {
    const m = montar();
    const id = await verPortaoAtendido(m);
    await expect(m.acoes.tirarFotoPeloMorador(id, ANA)).resolves.toEqual({ ok: true });
    expect(m.fotos.tirarFotoAgora).toHaveBeenCalledWith(id);
    await expect(m.acoes.tirarFotoPeloMorador(id, BRUNO)).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });
    const sem = montar({ semIa: true });
    const id2 = await verPortaoAtendido(sem);
    await expect(sem.acoes.tirarFotoPeloMorador(id2, ANA)).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
  });
});

describe('controller: ligar-portao repassa a versão do interfone do aparelho', () => {
  it('interfone_versao do corpo vai ao serviço', async () => {
    const acoes = { ligarPortao: jest.fn(async () => ({ id: 1 })) };
    const c = new InterfoneAppController(acoes as any, {} as any);
    const user = { sub: 7, typeAccess: 'morador', nome: 'Ana Morador' } as any;
    await c.ligarPortao({ id_apartamento: 100, id_facial: 12, interfone_versao: 4 }, user);
    expect(acoes.ligarPortao).toHaveBeenCalledWith(expect.objectContaining({ papel: 'morador', uid: 7 }), 100, 12, 4);
  });
});
