// C1: o que o Agente Local declarou (`credencial_facial`) vem do estado compartilhado; aqui, controlado.
const mockAgenteDeclara = jest.fn(async (..._a: any[]): Promise<boolean | null> => null);
jest.mock('../facial/credencial-facial.util', () => ({
  ...jest.requireActual('../facial/credencial-facial.util'),
  agenteDeclaraCredencial: (...a: any[]) => mockAgenteDeclara(...a),
}));
import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService, mascararCpf } from './interfone-acoes.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import { InterfoneEscutaService } from './interfone-escuta.service';
import { InterfoneAppController } from './interfone-app.controller';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * 30/11: o visitante liga para a unidade, o MORADOR atende no app e a IA ouve nome e CPF. O estado da
 * chamada no app traz a escuta e a sugestão (CPF mascarado; cadastro achado pelo CPF), e o
 * "Deslize para abrir e cadastrar" cadastra o visitante na unidade e abre o portão.
 */

// 2026-11-27 14:05:30 em Brasília (sexta).
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 30);
const FOTO_INTERFONE = 'https://arquivos.exemplo/interfone/rosto/1-abc.jpg';
const FOTO_VISITANTE = 'https://arquivos.exemplo/visitantes/2-def.jpg';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const CPF = '52998224725';
/** 23:59:59 de 27/11 em Brasília. */
const FIM_HOJE = new Date('2026-11-28T02:59:59.000Z');
const ENV = 'IA_PORTAO_CONDOMINIOS';

const antes = { lista: process.env[ENV], pessoas: process.env['PESSOAS_MIGRATION_ENABLED'] };
beforeEach(() => {
  process.env[ENV] = '1';
  process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
});
afterAll(() => {
  for (const [k, v] of [[ENV, antes.lista], ['PESSOAS_MIGRATION_ENABLED', antes.pessoas]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function montar(o: { pessoas?: any[]; visitas?: any[]; chamada?: Record<string, any>; semIa?: boolean; fotos?: any; consentimentos?: any[]; entregas?: any[] } = {}) {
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
    apartamentos: [{ id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '1106' }],
    users: [
      { id: 7, name: 'Joaquim Pereira', interfone_receber: 1 },
      { id: 8, name: 'Bruno Lima', interfone_receber: 1 },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 100, id_user: 7, vencimento: null },
      { id: 2, id_apto: 100, id_user: 8, vencimento: null },
    ],
    facial_Devices: [{ id: 12, id_condominio: 1, nome: 'Portão social', ativo: 1, fabricante: 'intelbras', interfone_habilitado: 1, interfone_dtmf: null }],
    pessoas: o.pessoas ?? [],
    visitas: o.visitas ?? [],
    consentimentos_Terceiros: o.consentimentos ?? [],
    deliveryAtendimentos: o.entregas ?? [],
    interfone_Chamadas: [
      {
        id: 70,
        id_condominio: 1,
        tipo: 'facial_unidade',
        estado: 'atendida',
        id_facial: 12,
        id_apartamento: 100,
        atendida_por_tipo: 'morador',
        atendida_por_id: 7,
        atendida_por_nome: 'Joaquim Pereira',
        atendida_em: new Date(AGORA - 20_000),
        foto: FOTO_INTERFONE,
        created_at: new Date(AGORA - 60_000),
        ...o.chamada,
      },
    ],
  });
  const push = { tocar: jest.fn(), fim: jest.fn(), perdida: jest.fn() };
  const voz = { dtmf: jest.fn(async () => false), encerrar: jest.fn(async () => true), pararEscuta: jest.fn(async () => true) };
  const realtime = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
  const portao = { abrirDispositivoInterno: jest.fn(async () => ({ ok: true })), registrarAberturaExterna: jest.fn(async () => undefined) };
  const facialCadastro = { syncPessoa: jest.fn(async () => ({})) };
  const storage = {
    assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`),
    isDataUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:'),
    uploadDataUrl: jest.fn(async () => FOTO_VISITANTE),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
    ehArquivoDoBucket: () => false,
    normalizarUrl: (v: unknown) => v,
    lerArquivoBytes: jest.fn(async (u: string) => (u === FOTO_INTERFONE ? JPEG : null)),
    chaveDoArquivo: (u: string) => (typeof u === 'string' && u.startsWith('https://arquivos.exemplo/') ? u.slice('https://arquivos.exemplo/'.length) : null),
  };
  const auditoria = { registrar: jest.fn(async () => 1) };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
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
  const escuta = new InterfoneEscutaService(nucleo, realtime as any);
  escuta.agora = () => AGORA;
  // Bancada 01/12: a entrega liberada vai para o Delivery (DeliveryService tem spec própria).
  const delivery = { registrarEntregaDoInterfone: jest.fn(async () => ({ id: 1, criado: true })) };
  const encomendas = { registrarEntregaDoInterfone: jest.fn(async () => ({ id: 1, criada: true })) };
  const acoes = new InterfoneAcoesService(
    banco.prisma, nucleo, push as any, voz as any, portao as any, auditoria as any, storage as any, cadastro, o.fotos, escuta, undefined, delivery as any,
    encomendas as any,
  );
  acoes.agora = () => AGORA;
  return { ...banco, acoes, escuta, cadastro, portao, voz, auditoria, realtime, facialCadastro, delivery, encomendas, esperar: () => nucleo.ociosos() };
}

const MORADOR = { papel: 'morador' as const, uid: 7, nome: 'Joaquim Pereira' };

/**
 * C1 (PIN/QR no facial): o que o Agente Local do condomínio declarou (`credencial_facial`), lido do
 * estado compartilhado pela instrução do PIN.
 */
function comAgenteDeclarando(_prisma: any, declara: boolean) {
  mockAgenteDeclara.mockResolvedValue(declara);
}
const CORPO = { nome: 'Érica Vilela', usar_cpf_ouvido: true, consentimento_rosto: true };

async function ouviu(m: ReturnType<typeof montar>, texto = 'meu nome é érica vilela, cpf 529.982.247-25') {
  await m.escuta.inicio(70);
  await m.escuta.trecho(70, texto);
}

describe('mascararCpf', () => {
  it('só os 3 últimos dígitos', () => {
    expect(mascararCpf('52998224725')).toBe('***.***.**7-25');
    expect(mascararCpf(null)).toBeNull();
    expect(mascararCpf('123')).toBeNull();
  });
});

describe('estado da chamada no app: escuta e sugestão só para o morador que atendeu', () => {
  it('sem escuta: escuta e sugestao null', async () => {
    const m = montar();
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ escuta: null, sugestao: null, atendida_por_mim: true });
  });

  it('ouvindo, sem sugestão ainda', async () => {
    const m = montar();
    await m.escuta.inicio(70);
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ escuta: 'ouvindo', sugestao: null });
  });

  it('nome e CPF ouvidos, sem cadastro: CPF mascarado, nunca o completo', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.estadoParaApp(70, 7);
    expect(r.escuta).toBe('ouvindo');
    expect(r.sugestao).toEqual({
      nome: 'Érica Vilela',
      cpf_mascarado: '***.***.**7-25',
      tem_cpf: true,
      cadastro: { encontrado: false },
      motivo: null,
      tipo: 'visita',
      empresa: null,
      entrega_esperada: null,
      foto_rosto_url: `${FOTO_INTERFONE}?assinada=1`,
      rosto_status: 'encontrado',
    });
    expect(JSON.stringify(r)).not.toContain(CPF);
  });

  it('só o nome: tem_cpf false e cadastro null', async () => {
    const m = montar();
    await ouviu(m, 'meu nome é érica vilela');
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({
      sugestao: { nome: 'Érica Vilela', cpf_mascarado: null, tem_cpf: false, cadastro: null },
    });
  });

  it('R-cpf3: CPF de uma Pessoa do condomínio com o nome ouvido batendo: nome e foto assinada — nunca bloqueio nem visita vigente', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 1 }],
    });
    await ouviu(m);
    const r: any = await m.acoes.estadoParaApp(70, 7);
    expect(r.sugestao.cadastro).toEqual({ encontrado: true, nome: 'Érica Vilela', foto_url: `${FOTO_VISITANTE}?assinada=1`, tem_rosto: false });
    expect(JSON.stringify(r)).not.toMatch(/bloquead|visita_vigente/);
  });

  it('R-cpf3: CPF ouvido de OUTRA pessoa (nome ouvido não bate, ou nenhum nome): o cadastro não é revelado', async () => {
    const pessoa = { id: 50, id_condominio: 1, nome: 'Mariana Costa Lima', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 0 };
    for (const fala of ['meu nome é érica vilela, cpf 529.982.247-25', 'cpf 529.982.247-25']) {
      const m = montar({ pessoas: [pessoa] });
      await ouviu(m, fala);
      const r: any = await m.acoes.estadoParaApp(70, 7);
      expect(r.sugestao.cadastro).toEqual({ encontrado: false });
      expect(JSON.stringify(r)).not.toContain('Mariana');
      expect(JSON.stringify(r)).not.toContain(FOTO_VISITANTE);
    }
  });

  it('outro morador da unidade: nada (escuta e sugestao null)', async () => {
    const m = montar();
    await ouviu(m);
    await expect(m.acoes.estadoParaApp(70, 8)).resolves.toMatchObject({ escuta: null, sugestao: null, atendida_por_mim: false });
  });
});

describe('cadastrarEAbrirPeloMorador (POST interfone/app/chamadas/:id/cadastrar-e-abrir)', () => {
  it('cadastra com o CPF ouvido, abre o portão e marca a entrada; evento com o nome e a origem interfone:morador:<id>', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    const visita = m.tabelas['visitas'][0];
    const pessoa = m.tabelas['pessoas'][0];
    expect(r).toEqual({ ok: true, aberto: true, id_visita: visita.id, pin: visita.codigo_acesso, instrucao_pin: 'Digite no leitor do portão.', validade_ate: FIM_HOJE.toISOString(), reaproveitada: false, rosto: 'enviado' });
    expect(pessoa).toMatchObject({ nome: 'Érica Vilela', doc_identificacao: CPF });
    expect(visita).toMatchObject({ user: 7, categorias: 'Interfone (morador)', id_apartamento: 100, data_entrada: expect.any(Date) });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      idPessoa: pessoa.id,
      nomePessoa: 'Érica Vilela',
      credencial: 'interfone:morador:70',
      refs: { origem: 'morador_interfone', id_chamada: 70, id_pessoa_ref: pessoa.id, id_visita: expect.any(Number) },
    });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        autor_tipo: 'user',
        autor_id: 7,
        descricao: 'Portão "Portão social" aberto pelo interfone pelo morador — Érica Vilela (Bloco A · Apto 106)',
      }),
    );
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', autor_tipo: 'user', detalhes: expect.objectContaining({ origem: 'morador_interfone', assistido_pela_ia: true, campos_sugeridos: ['nome', 'cpf'] }) }),
    );
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain(CPF);
    await m.esperar();
    expect(m.voz.pararEscuta).toHaveBeenCalledWith(70);
  });


  it('instrucao_pin vem do facial do condomínio (Intelbras: ID e senha)', async () => {
    const m = montar();
    m.tabelas['facial_Devices'][0].tipo = 'facial';
    comAgenteDeclarando(m.prisma, true);
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    const pin = m.tabelas['visitas'][0].codigo_acesso;
    expect(r.instrucao_pin).toBe(`No facial do Portão social, toque em Senha, digite ${pin} no ID e de novo ${pin} na senha.`);
  });
  it('instrucao_pin (C1): Agente Local sem credencial_facial — o facial não é citado', async () => {
    const m = montar();
    m.tabelas['facial_Devices'][0].tipo = 'facial';
    comAgenteDeclarando(m.prisma, false);
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r.instrucao_pin).toBe('Digite no leitor do portão.');
  });
  it('instrucao_pin (T9): portão onde a credencial da visita está em conflito volta ao texto padrão', async () => {
    const sorteio = jest.spyOn(require('crypto'), 'randomInt').mockReturnValue(654321 as any);
    try {
      const m = montar();
      m.tabelas['facial_Devices'][0].tipo = 'facial';
      m.tabelas['facial_Credenciais'].push({
        id: 1, id_condominio: 1, id_device: 12, id_pessoa: 1, id_visita: 1, id_no_aparelho: '654321', status: 'conflito', erro: null,
      });
      comAgenteDeclarando(m.prisma, true);
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
      expect(m.tabelas['visitas'][0]).toMatchObject({ id: 1, codigo_acesso: '654321' });
      expect(r.instrucao_pin).toBe('Digite no leitor do portão.');
    } finally {
      sorteio.mockRestore();
    }
  });
  it('usar_cpf_ouvido false: cadastra sem documento; nome editado pelo morador não conta como sugerido', async () => {
    const m = montar();
    await ouviu(m);
    await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { nome: 'Erika Vilela Souza', usar_cpf_ouvido: false, consentimento_rosto: false });
    expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Erika Vilela Souza', doc_identificacao: null });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ assistido_pela_ia: false, campos_sugeridos: [] }) }),
    );
  });

  it('R-cpf3: pessoa bloqueada: recusa com motivo genérico (nao_permitido), sem dizer bloqueio; nada criado e o portão não abre', async () => {
    const m = montar({ pessoas: [{ id: 90, id_condominio: 1, nome: 'Outra', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 1 }] });
    await ouviu(m);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toEqual({
      ok: false,
      aberto: false,
      motivo: 'nao_permitido',
      mensagem: 'Não é possível liberar esta pessoa pelo app.',
    });
    expect(m.tabelas['visitas']).toHaveLength(0);
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('nome vazio: nome_obrigatorio', async () => {
    const m = montar();
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, nome: '  ' })).resolves.toEqual({ ok: false, aberto: false, motivo: 'nome_obrigatorio' });
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('chamada encerrada: chamada_nao_atendida; atendida por outro morador: atendida_por_outro', async () => {
    const enc = montar({ chamada: { estado: 'encerrada' } });
    await expect(enc.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'chamada_nao_atendida' });
    const outro = montar();
    await expect(outro.acoes.cadastrarEAbrirPeloMorador(70, { papel: 'morador', uid: 8, nome: 'Bruno' }, CORPO)).resolves.toEqual({
      ok: false,
      aberto: false,
      motivo: 'atendida_por_outro',
    });
    expect(outro.tabelas['visitas']).toHaveLength(0);
  });

  it('fora do escopo (condomínio sem IA, ligação portaria_unidade): cadastro_indisponivel', async () => {
    for (const m of [montar({ semIa: true }), montar({ chamada: { tipo: 'portaria_unidade' } })]) {
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'cadastro_indisponivel' });
      expect(m.tabelas['visitas']).toHaveLength(0);
    }
  });

  it('chamada que passou pela IA (morador chamado por chamar_morador, facial_portaria): cadastra e abre como na chamada direta', async () => {
    const m = montar({ chamada: { tipo: 'facial_portaria', ia_iniciada_em: new Date(AGORA - 50_000) } });
    const r = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r.motivo).not.toBe('cadastro_indisponivel');
  });

  it('sem vínculo com a unidade: 403', async () => {
    const m = montar();
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, { papel: 'morador', uid: 99, nome: 'X' }, CORPO)).rejects.toMatchObject({ status: 403 });
  });

  it('dois deslizes ao mesmo tempo: o segundo recebe cadastro_em_andamento e só uma visita nasce', async () => {
    const m = montar();
    await ouviu(m);
    const [a, b] = await Promise.all([
      m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO),
      m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO),
    ]);
    expect([a, b].filter((r: any) => r.motivo === 'cadastro_em_andamento')).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(1);
  });

  it('cadastrou mas o portão não abriu: ok true, aberto false, motivo_abrir; a entrada não é marcada', async () => {
    const m = montar();
    m.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, incerto: false } as any);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r).toMatchObject({ ok: true, aberto: false, motivo_abrir: 'falha_ao_abrir', id_visita: expect.any(Number) });
    expect(m.tabelas['visitas'][0].data_entrada ?? null).toBeNull();
  });

  it('produção 01/12 (chamada 182): cadastrou sem o portão abrir e depois tocou em "Abrir": o evento sai com o visitante, a marca do morador e a entrada', async () => {
    const m = montar();
    await ouviu(m);
    m.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, incerto: false } as any);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r).toMatchObject({ ok: true, aberto: false });
    const visita = m.tabelas['visitas'][0];
    const pessoa = m.tabelas['pessoas'][0];
    expect(m.tabelas['interfone_Chamadas'][0].id_visita_cadastro).toBe(visita.id);

    m.acoes.agora = () => AGORA + 6_000;
    await expect(m.acoes.abrir(70, MORADOR)).resolves.toEqual({ ok: true });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      idPessoa: pessoa.id,
      nomePessoa: 'Érica Vilela',
      credencial: 'interfone:morador:70',
      refs: { origem: 'morador_interfone', id_chamada: 70, id_pessoa_ref: pessoa.id, id_visita: visita.id },
    });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        autor_tipo: 'user',
        autor_id: 7,
        descricao: 'Portão "Portão social" aberto pelo interfone pelo morador — Érica Vilela (Bloco A · Apto 106)',
      }),
    );
    expect(m.tabelas['visitas'][0].data_entrada).toEqual(new Date(AGORA + 6_000));
  });

  it('produção 01/12 (chamada 185): deslizou e o portão abriu — o "Abrir" seguinte sai genérico e não remarca a entrada', async () => {
    const m = montar();
    await ouviu(m);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toMatchObject({ ok: true, aberto: true });
    expect(m.tabelas['interfone_Chamadas'][0].id_visita_cadastro).toBeNull();
    expect(m.tabelas['visitas'][0].data_entrada).toEqual(new Date(AGORA));

    m.acoes.agora = () => AGORA + 6_000;
    await expect(m.acoes.abrir(70, MORADOR)).resolves.toEqual({ ok: true });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenLastCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      nomePessoa: 'Interfone Bloco A · Apto 106',
      refs: { origem: 'interfone_direto', id_chamada: 70 },
    });
    expect(m.tabelas['visitas'][0].data_entrada).toEqual(new Date(AGORA));
  });

  it('produção 01/12 (chamada 185): CPF ouvido de OUTRA Pessoa com o nome que não bate — recusa sem reaproveitar, sem revelar o cadastro e sem abrir', async () => {
    const outra = { id: 50, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
    const vigente = {
      id: 1000090, id_pessoa: 50, id_condominio: 1, id_apartamento: 100, user: 7, is_visitante: 1, is_prestador: 0, liberado: 1,
      codigo_acesso: '654321', data_hora_inicio: new Date(AGORA - 3_600_000), data_hora_termino: new Date(AGORA + 3_600_000), data_entrada: null, data_saida: null,
    };
    const m = montar({ pessoas: [outra], visitas: [vigente] });
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r).toEqual({ ok: false, aberto: false, motivo: 'cpf_de_outra_pessoa', mensagem: expect.any(String) });
    expect(JSON.stringify(r)).not.toMatch(/Vinicius|V\*/);
    expect(m.tabelas['pessoas']).toHaveLength(1);
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.tabelas['visitas'][0].data_entrada).toBeNull();
    expect(m.tabelas['interfone_Chamadas'][0].id_visita_cadastro).toBeNull();
    expect(m.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
  });

  it('sem cadastro na chamada, o "Abrir" do morador segue genérico ("Interfone <unidade>")', async () => {
    const m = montar();
    await expect(m.acoes.abrir(70, MORADOR)).resolves.toEqual({ ok: true });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      nomePessoa: 'Interfone Bloco A · Apto 106',
      refs: { origem: 'interfone_direto', id_chamada: 70 },
    });
  });
});

describe('cadastrarEAbrirPeloMorador — rosto: tira a foto conferida quando a da chamada é só o snapshot (revisão I2)', () => {
  const SNAPSHOT = 'https://arquivos.exemplo/interfone/70-snapshot.jpg';

  it('consentiu e a foto é o snapshot: tira a foto do rosto antes do cadastro; aprovada → Pessoa com foto e rosto ao facial', async () => {
    const ref: { m?: ReturnType<typeof montar> } = {};
    const fotos = {
      fotoDoRosto: jest.fn(async (id: number) => {
        ref.m!.tabelas['interfone_Chamadas'].find((c: any) => c.id === id).foto = FOTO_INTERFONE;
        return { ok: true };
      }),
    };
    const m = (ref.m = montar({ chamada: { foto: SNAPSHOT }, fotos }));
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(fotos.fotoDoRosto).toHaveBeenCalledWith(70);
    expect(r).toMatchObject({ ok: true, aberto: true });
    expect(r.rosto).toBe('enviado');
    expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalled();
  });

  it('a foto do rosto falhou: cadastra sem rosto, abre e devolve rosto "sem_foto"', async () => {
    const fotos = { fotoDoRosto: jest.fn(async () => ({ ok: false, motivo: 'sem_rosto' })) };
    const m = montar({ chamada: { foto: SNAPSHOT }, fotos });
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r).toMatchObject({ ok: true, aberto: true, rosto: 'sem_foto' });
    expect(m.tabelas['pessoas'][0].foto_pessoa ?? null).toBeNull();
    expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ consentimento_rosto: false }) }));
  });

  it('sem o serviço de foto: rosto "sem_foto"', async () => {
    const m = montar({ chamada: { foto: SNAPSHOT } });
    await ouviu(m);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toMatchObject({ ok: true, aberto: true, rosto: 'sem_foto' });
  });

  it('sem consentimento não tira foto; com a foto já aprovada também não', async () => {
    const fotos = { fotoDoRosto: jest.fn(async () => ({ ok: true })) };
    const semConsentir = montar({ chamada: { foto: SNAPSHOT }, fotos });
    const r: any = await semConsentir.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, consentimento_rosto: false });
    expect(r.rosto).toBeNull();
    const aprovada = montar({ fotos });
    const r2: any = await aprovada.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r2.rosto).toBe('enviado');
    expect(fotos.fotoDoRosto).not.toHaveBeenCalled();
  });
});

describe('revisão I2: cadastro achado pelo CPF ouvido, com foto e o nome batendo, consente com a foto que já tem', () => {
  const SNAPSHOT = 'https://arquivos.exemplo/interfone/70-snapshot.jpg';
  const COM_FOTO = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 0 };
  const fotosFalsas = () => ({ fotoDoRosto: jest.fn(async () => ({ ok: false, motivo: 'sem_rosto' })), pararCacaDoRosto: jest.fn() });

  it('só o snapshot na chamada: não tira foto agora; consentimento gravado e o rosto vai ao facial com a foto do cadastro ("enviado")', async () => {
    const fotos = fotosFalsas();
    const m = montar({ pessoas: [COM_FOTO], chamada: { foto: SNAPSHOT }, fotos });
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r).toMatchObject({ ok: true, aberto: true, rosto: 'enviado' });
    expect(fotos.fotoDoRosto).not.toHaveBeenCalled();
    expect(m.tabelas['consentimentos_Terceiros']).toEqual([expect.objectContaining({ id_pessoa: 50 })]);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
  });

  it('cadastro sem foto, outro primeiro nome ou sem usar o CPF ouvido: continua tentando o recorte da chamada', async () => {
    const casos: Array<[any, Record<string, unknown>]> = [
      [{ ...COM_FOTO, foto_pessoa: null }, {}],
      // Produção 01/12 (chamada 185): outro nome com o CPF dela só segue com o "é a mesma pessoa".
      [{ ...COM_FOTO, nome: 'Érica Costa Vilela' }, { nome: 'Ana Costa Vilela', confirmou_mesma_pessoa: true }],
      [COM_FOTO, { usar_cpf_ouvido: false }],
    ];
    for (const [pessoa, corpo] of casos) {
      const fotos = fotosFalsas();
      const m = montar({ pessoas: [pessoa], chamada: { foto: SNAPSHOT }, fotos });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, ...corpo });
      expect(fotos.fotoDoRosto).toHaveBeenCalledWith(70);
      expect(r).toMatchObject({ ok: true, rosto: 'sem_foto' });
      expect(m.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    }
  });
});

describe('revisão I3: a caça do rosto para antes de abrir e não corre à toa', () => {
  const COM_FOTO = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 0 };
  const fotosFalsas = () => ({
    fotoDoRosto: jest.fn(async () => ({ ok: true })),
    pararCacaDoRosto: jest.fn(),
    statusDoRosto: jest.fn(() => 'procurando'),
  });

  it('abrir: para a caça antes de acionar o portão', async () => {
    const fotos = fotosFalsas();
    const m = montar({ fotos });
    await expect(m.acoes.abrir(70, MORADOR)).resolves.toEqual({ ok: true });
    expect(fotos.pararCacaDoRosto).toHaveBeenCalledWith(70);
    expect(fotos.pararCacaDoRosto.mock.invocationCallOrder[0]).toBeLessThan(m.portao.abrirDispositivoInterno.mock.invocationCallOrder[0]);
  });

  it('abrir de quem não atendeu: a caça continua', async () => {
    const fotos = fotosFalsas();
    const m = montar({ fotos });
    await expect(m.acoes.abrir(70, { papel: 'morador', uid: 8, nome: 'Bruno Lima' })).resolves.toEqual({ ok: false, motivo: 'atendida_por_outro' });
    expect(fotos.pararCacaDoRosto).not.toHaveBeenCalled();
  });

  it('cadastrar-e-abrir (visita e entrega): para a caça antes de tirar a foto e de abrir', async () => {
    const fotos = fotosFalsas();
    const m = montar({ chamada: { foto: 'https://arquivos.exemplo/interfone/70-snapshot.jpg' }, fotos });
    await ouviu(m);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toMatchObject({ ok: true });
    expect(fotos.pararCacaDoRosto).toHaveBeenCalledWith(70);
    expect(fotos.pararCacaDoRosto.mock.invocationCallOrder[0]).toBeLessThan(fotos.fotoDoRosto.mock.invocationCallOrder[0]);
    expect(fotos.pararCacaDoRosto.mock.invocationCallOrder[0]).toBeLessThan(m.portao.abrirDispositivoInterno.mock.invocationCallOrder[0]);

    const entrega = fotosFalsas();
    const e = montar({ fotos: entrega });
    await ouviu(e, 'oi, entrega do ifood');
    await expect(e.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { nome: '', usar_cpf_ouvido: false, consentimento_rosto: false, tipo: 'entrega' })).resolves.toMatchObject({ ok: true });
    expect(entrega.pararCacaDoRosto).toHaveBeenCalledWith(70);
  });

  it('R-cpf3: o cadastro achado pelo CPF ouvido não para a caça (a foto ao vivo aparece sempre)', async () => {
    const fotos = fotosFalsas();
    const m = montar({ pessoas: [COM_FOTO], fotos, chamada: { foto: null } });
    await ouviu(m);
    await m.acoes.estadoParaApp(70, 7);
    expect(fotos.pararCacaDoRosto).not.toHaveBeenCalled();

    const semFoto = fotosFalsas();
    const s = montar({ pessoas: [{ ...COM_FOTO, foto_pessoa: null }], fotos: semFoto });
    await ouviu(s);
    await s.acoes.estadoParaApp(70, 7);
    expect(semFoto.pararCacaDoRosto).not.toHaveBeenCalled();
  });
});

describe('cadastrarEAbrirPeloMorador — CPF ouvido conferido com o que o app mostrou (revisões M3/M6)', () => {
  it('cpf_mascarado igual ao CPF atual: cadastra com o CPF, sem cpf_descartado', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, cpf_mascarado: '***.***.**7-25' });
    expect(r.cpf_descartado).toBeUndefined();
    expect(m.tabelas['pessoas'][0].doc_identificacao).toBe(CPF);
  });

  it('cpf_mascarado diferente do CPF atual (a IA ouviu outro depois): cadastra sem CPF e devolve cpf_descartado', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, cpf_mascarado: '***.***.**8-52' });
    expect(r).toMatchObject({ ok: true, aberto: true, cpf_descartado: true });
    expect(m.tabelas['pessoas'][0].doc_identificacao ?? null).toBeNull();
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ campos_sugeridos: ['nome'] }) }));
  });

  it('usar_cpf_ouvido mas o CPF ouvido já não existe (escuta terminou/expirou): cadastra só com o nome e devolve cpf_descartado', async () => {
    const m = montar();
    await ouviu(m);
    await m.escuta.fim(70, 'tempo');
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, cpf_mascarado: '***.***.**7-25' });
    expect(r).toMatchObject({ ok: true, aberto: true, cpf_descartado: true });
    expect(m.tabelas['pessoas'][0].doc_identificacao ?? null).toBeNull();
  });

  it('usar_cpf_ouvido false: nunca cpf_descartado', async () => {
    const m = montar();
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, usar_cpf_ouvido: false });
    expect(r.cpf_descartado).toBeUndefined();
  });
});

describe('InterfoneAppController — cadastrar-e-abrir', () => {
  const USER: any = { sub: 7, nome: 'Joaquim Pereira', typeAccess: 'Morador' };

  it('caminho exato do contrato: POST interfone/app/chamadas/:id/cadastrar-e-abrir, @SkipAudit', async () => {
    const { PATH_METADATA, METHOD_METADATA } = await import('@nestjs/common/constants');
    const { RequestMethod } = await import('@nestjs/common');
    const { SKIP_AUDIT_KEY } = await import('../common/interceptors/skip-audit.decorator');
    const h = InterfoneAppController.prototype.cadastrarEAbrir;
    expect(Reflect.getMetadata(PATH_METADATA, InterfoneAppController)).toBe('interfone');
    expect(Reflect.getMetadata(PATH_METADATA, h)).toBe('app/chamadas/:id/cadastrar-e-abrir');
    expect(Reflect.getMetadata(METHOD_METADATA, h)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, h)).toBe(true);
  });

  it('repassa o morador do token e o corpo; corpo inválido → 400; token de porteiro recusado', async () => {
    const acoes = { cadastrarEAbrirPeloMorador: jest.fn(async () => ({ ok: true, aberto: true })) };
    const c = new InterfoneAppController(acoes as any, {} as any);
    await c.cadastrarEAbrir(70, { nome: 'Érica', usar_cpf_ouvido: true, consentimento_rosto: false }, USER);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenCalledWith(70, { papel: 'morador', uid: 7, nome: 'Joaquim Pereira' }, {
      nome: 'Érica',
      usar_cpf_ouvido: true,
      consentimento_rosto: false,
    });
    for (const corpo of [{ nome: 5, usar_cpf_ouvido: true, consentimento_rosto: true }, { nome: 'a', usar_cpf_ouvido: 'sim', consentimento_rosto: true }, { nome: 'a', usar_cpf_ouvido: true }, undefined]) {
      expect(() => c.cadastrarEAbrir(70, corpo as any, USER)).toThrow(/inválido|deve/);
    }
    expect(() => c.cadastrarEAbrir(70, { nome: 'a', usar_cpf_ouvido: true, consentimento_rosto: true }, { sub: 3, id_condominio: 1, tipo_sub: 'funcionario_portaria' } as any)).toThrow(/aplicativo/);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenCalledTimes(1);
  });

  it('cpf_mascarado opcional (string ou null) é repassado; outro tipo → 400', async () => {
    const acoes = { cadastrarEAbrirPeloMorador: jest.fn(async () => ({ ok: true, aberto: true })) };
    const c = new InterfoneAppController(acoes as any, {} as any);
    await c.cadastrarEAbrir(70, { nome: 'Érica', usar_cpf_ouvido: true, consentimento_rosto: false, cpf_mascarado: '***.***.**7-25' }, USER);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), expect.objectContaining({ cpf_mascarado: '***.***.**7-25' }));
    await c.cadastrarEAbrir(70, { nome: 'Érica', usar_cpf_ouvido: false, consentimento_rosto: false, cpf_mascarado: null }, USER);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), expect.objectContaining({ cpf_mascarado: null }));
    expect(() => c.cadastrarEAbrir(70, { nome: 'a', usar_cpf_ouvido: true, consentimento_rosto: true, cpf_mascarado: 5 } as any, USER)).toThrow(/cpf_mascarado/);
  });
});

describe('melhorias 30/11 — estado: motivo, entrega, foto do rosto e cadastro com rosto', () => {
  const PESSOA = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 0 };

  it('motivo ouvido vai na sugestão (tipo visita)', async () => {
    const m = montar();
    await ouviu(m, 'meu nome é érica vilela, vim entregar um documento');
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({
      sugestao: { nome: 'Érica Vilela', motivo: 'entregar um documento', tipo: 'visita', empresa: null },
    });
  });

  it('entrega sem nome: sugestão com tipo entrega e a empresa', async () => {
    const m = montar();
    await ouviu(m, 'boa tarde, sou entregador do ifood');
    const r: any = await m.acoes.estadoParaApp(70, 7);
    expect(r.sugestao).toEqual({
      nome: null,
      cpf_mascarado: null,
      tem_cpf: false,
      cadastro: null,
      motivo: null,
      tipo: 'entrega',
      empresa: 'iFood',
      entrega_esperada: null,
      foto_rosto_url: `${FOTO_INTERFONE}?assinada=1`,
      rosto_status: 'encontrado',
    });
  });

  it('R-entrega: entrega ouvida e pedido do módulo Delivery esperado hoje na unidade → entrega_esperada com o estabelecimento', async () => {
    const m = montar({
      entregas: [{ id: 1, id_condominio: 1, id_apartamento: 100, estabelecimento: 'iFood', nome_entregador: 'Zé', status: 'AGENDADA', previsao_em: new Date(AGORA + 30 * 60_000), created_at: new Date(AGORA - 3_600_000) }],
    });
    await ouviu(m, 'boa tarde, sou entregador do ifood');
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { tipo: 'entrega', entrega_esperada: { estabelecimento: 'iFood' } } });
    // Sem entrega ouvida, nada do Delivery na sugestão.
    const v = montar({ entregas: [{ id: 1, id_condominio: 1, id_apartamento: 100, estabelecimento: 'iFood', status: 'AGENDADA', previsao_em: new Date(AGORA), created_at: new Date(AGORA - 3_600_000) }] });
    await ouviu(v);
    await expect(v.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { entrega_esperada: null } });
  });

  it('só o motivo, sem nome nem CPF nem entrega: ainda sem sugestão', async () => {
    const m = montar();
    await ouviu(m, 'vim ver a ana');
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ escuta: 'ouvindo', sugestao: null });
  });

  it('foto_rosto_url null sem foto na chamada', async () => {
    const m = montar({ chamada: { foto: null } });
    await ouviu(m);
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: null } });
  });

  it('cadastro.tem_rosto: foto, consentimento e rosto sincronizado ou entrando; remoção pendente, erro, revogado ou sem foto não', async () => {
    const CONSENTIU = [{ id: 1, id_condominio: 1, tipo_pessoa: 'visitante', id_pessoa: 50, doc: CPF, aceito: 1, maior_idade: 1, registrado_em: new Date(AGORA - 86_400_000) }];
    const ATIVA = {
      id: 301,
      id_pessoa: 50,
      id_condominio: 1,
      id_apartamento: 100,
      is_visitante: 1,
      is_prestador: 0,
      data_hora_inicio: new Date(AGORA - 3_600_000),
      data_hora_termino: FIM_HOJE,
      data_saida: null,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: '424242',
      dias_semana: null,
    };
    const casos: Array<[string, Record<string, unknown>, any[], any[], boolean]> = [
      ['synced', { face_sync_status: 'synced', face_id: 'pessoa_50' }, CONSENTIU, [], true],
      ['pending sem face_id (o 1º envio)', { face_sync_status: 'pending', face_id: null }, CONSENTIU, [], true],
      ['pending com visita ativa (reenvio)', { face_sync_status: 'pending', face_id: 'pessoa_50' }, CONSENTIU, [ATIVA], true],
      ['pending sem visita ativa (remoção pendente)', { face_sync_status: 'pending', face_id: 'pessoa_50' }, CONSENTIU, [], false],
      ['pending sem consentimento (remoção pendente)', { face_sync_status: 'pending', face_id: 'pessoa_50' }, [], [ATIVA], false],
      ['pending sem face_id e sem consentimento', { face_sync_status: 'pending', face_id: null }, [], [], false],
      ['error', { face_sync_status: 'error' }, CONSENTIU, [], false],
      ['revoked', { face_sync_status: 'revoked' }, CONSENTIU, [], false],
      ['null', { face_sync_status: null }, CONSENTIU, [], false],
      ['synced sem foto', { face_sync_status: 'synced', foto_pessoa: null }, CONSENTIU, [], false],
    ];
    for (const [nome, extra, consentimentos, visitas, esperado] of casos) {
      const m = montar({ pessoas: [{ ...PESSOA, ...extra }], consentimentos, visitas });
      await ouviu(m);
      const r: any = await m.acoes.estadoParaApp(70, 7);
      expect([nome, r.sugestao.cadastro.tem_rosto]).toEqual([nome, esperado]);
    }
  });

  it('R-cpf3: foto_rosto_url é sempre a foto AO VIVO da chamada, nunca a do cadastro achado', async () => {
    const com = montar({ pessoas: [PESSOA] });
    await ouviu(com);
    await expect(com.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: `${FOTO_INTERFONE}?assinada=1` } });
    const sem = montar({ pessoas: [{ ...PESSOA, foto_pessoa: null }] });
    await ouviu(sem);
    await expect(sem.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: `${FOTO_INTERFONE}?assinada=1` } });
  });
});

describe('melhorias 30/11 — cadastrar-e-abrir: validade, motivo e entrega', () => {
  const TODOS_OS_DIAS = 'dom,seg,ter,qua,qui,sex,sab';

  it('validade padrão (hoje): até 23:59 de hoje, só o dia de hoje, validade_ate na resposta', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(m.tabelas['visitas'][0]).toMatchObject({ data_hora_termino: FIM_HOJE, dias_semana: 'sex' });
    expect(r.validade_ate).toBe(FIM_HOJE.toISOString());
  });

  it('semana: até 23:59 do 7º dia (contando hoje), todos os dias; auditoria diz até quando', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, validade: 'semana' });
    const fim = new Date('2026-12-04T02:59:59.000Z');
    expect(m.tabelas['visitas'][0]).toMatchObject({ data_hora_termino: fim, dias_semana: TODOS_OS_DIAS, liberado: 1 });
    expect(r).toMatchObject({ ok: true, aberto: true, validade_ate: fim.toISOString() });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', descricao: expect.stringContaining('até 03/12'), detalhes: expect.objectContaining({ validade: 'semana' }) }),
    );
  });

  it('sempre: 365 dias, mesmo PIN, todos os dias', async () => {
    const m = montar();
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, validade: 'sempre' });
    const fim = new Date('2027-11-28T02:59:59.000Z');
    const v = m.tabelas['visitas'][0];
    expect(v).toMatchObject({ data_hora_termino: fim, dias_semana: TODOS_OS_DIAS, liberado: 1 });
    expect(r).toMatchObject({ pin: v.codigo_acesso, validade_ate: fim.toISOString() });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CREATE', descricao: expect.stringContaining('por 1 ano') }));
  });

  describe('visita vigente da mesma Pessoa na unidade', () => {
    const pessoa = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
    const vigente = {
      id: 300,
      id_pessoa: 50,
      id_condominio: 1,
      id_apartamento: 100,
      is_visitante: 1,
      is_prestador: 0,
      data_hora_inicio: new Date(AGORA - 3_600_000),
      data_hora_termino: FIM_HOJE,
      data_saida: null,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: '424242',
      dias_semana: null,
    };

    it('hoje: reaproveita a vigente (o PIN e o fim dela)', async () => {
      const m = montar({ pessoas: [pessoa], visitas: [vigente] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
      expect(m.tabelas['visitas']).toHaveLength(1);
      expect(r).toMatchObject({ id_visita: 300, pin: '424242', validade_ate: FIM_HOJE.toISOString() });
    });

    it('semana com a vigente acabando antes: visita nova com a validade pedida (a antiga fica como está)', async () => {
      const m = montar({ pessoas: [pessoa], visitas: [vigente] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, validade: 'semana' });
      expect(m.tabelas['visitas']).toHaveLength(2);
      expect(r.id_visita).not.toBe(300);
      expect(r.validade_ate).toBe('2026-12-04T02:59:59.000Z');
      expect(m.tabelas['visitas'].find((v: any) => v.id === 300).data_hora_termino).toEqual(FIM_HOJE);
    });
  });

  it('motivo do corpo: na auditoria do cadastro e da abertura (sem CPF); o evento fica só com o nome', async () => {
    const m = montar();
    await ouviu(m);
    await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, motivo: 'entregar um documento 529.982.247-25' });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ motivo: 'entregar um documento' }) }),
    );
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_ABRIR',
        descricao: 'Portão "Portão social" aberto pelo interfone pelo morador — Érica Vilela (Bloco A · Apto 106) · motivo: entregar um documento',
        detalhes: expect.objectContaining({ motivo_visita: 'entregar um documento' }),
      }),
    );
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ nomePessoa: 'Érica Vilela' }));
    expect(JSON.stringify(m.auditoria.registrar.mock.calls)).not.toContain('529');
  });

  it('sem motivo no corpo: o ouvido; motivo null: nenhum', async () => {
    const a = montar();
    await ouviu(a, 'meu nome é érica vilela, vim ver a ana');
    await a.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(a.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ motivo: 'ver a ana' }) }));
    const b = montar();
    await ouviu(b, 'meu nome é érica vilela, vim ver a ana');
    await b.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, motivo: null });
    const create: any = b.auditoria.registrar.mock.calls.map((c: any) => c[0]).find((x: any) => x.acao === 'CREATE');
    expect(create.detalhes.motivo).toBeUndefined();
  });

  describe('entrega', () => {
    const ENTREGA = { nome: '', usar_cpf_ouvido: false, consentimento_rosto: false, tipo: 'entrega' as const };

    it('não cadastra ninguém; abre com o evento "Entrega · <empresa>" e a marca do morador; desliga a escuta', async () => {
      const m = montar();
      await ouviu(m, 'sou entregador do ifood, vim deixar um lanche');
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA);
      expect(r).toEqual({ ok: true, aberto: true });
      expect(m.tabelas['visitas']).toHaveLength(0);
      expect(m.tabelas['pessoas']).toHaveLength(0);
      expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
        origem: 'interfone',
        tipoPessoa: 'entregador',
        idPessoa: null,
        nomePessoa: 'Entrega · iFood',
        credencial: 'interfone:morador:70',
        refs: { origem: 'morador_interfone', id_chamada: 70 },
      });
      expect(m.auditoria.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: 'INTERFONE_ABRIR',
          autor_tipo: 'user',
          detalhes: expect.objectContaining({ tipo: 'entrega', empresa: 'iFood', motivo_visita: 'deixar um lanche' }),
        }),
      );
      await m.esperar();
      expect(m.voz.pararEscuta).toHaveBeenCalledWith(70);
    });

    it('bancada 01/12: aberta, a entrega vai para o Delivery (empresa e nome ouvidos, o morador que liberou)', async () => {
      const m = montar();
      await ouviu(m, 'meu nome é joão garcia, sou entregador do ifood, vim deixar um lanche');
      await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA);
      await m.esperar();
      expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledTimes(1);
      expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledWith({
        idChamada: 70,
        idCondominio: 1,
        idApartamento: 100,
        empresa: 'iFood',
        nomeEntregador: 'João Garcia',
        motivo: 'deixar um lanche',
        canal: 'chamada_morador',
        liberadoPor: { tipo: 'morador', idUser: 7, nome: 'Joaquim Pereira' },
      });
      // Nunca uma encomenda.
      expect(m.tabelas['encomendas'] ?? []).toHaveLength(0);
    });

    it('bancada 01/12: o nome que o app mandou vale mais que o ouvido; portão que não abriu não vai para o Delivery', async () => {
      const m = montar();
      await ouviu(m, 'sou entregador do ifood, vim deixar um lanche');
      await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...ENTREGA, nome: 'carlos souza' });
      await m.esperar();
      expect(m.delivery.registrarEntregaDoInterfone).toHaveBeenCalledWith(expect.objectContaining({ nomeEntregador: 'Carlos Souza' }));
      const f = montar();
      f.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, incerto: false } as any);
      await f.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA);
      await f.esperar();
      expect(f.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
    });

    it('dono 01/12: pacote ouvido (Mercado Livre) ou sem empresa vai para Encomendas', async () => {
      const m = montar();
      await ouviu(m, 'sou entregador do mercado livre, tenho um pacote');
      await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA);
      await m.esperar();
      expect(m.delivery.registrarEntregaDoInterfone).not.toHaveBeenCalled();
      expect(m.encomendas.registrarEntregaDoInterfone).toHaveBeenCalledWith(
        expect.objectContaining({ idChamada: 70, idApartamento: 100, empresa: 'Mercado Livre', canal: 'chamada_morador' }),
      );
    });

    it('sem empresa ouvida: "Entrega · entregador"', async () => {
      const m = montar();
      await ouviu(m, 'tenho uma encomenda');
      await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA);
      expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, expect.objectContaining({ nomePessoa: 'Entrega · entregador' }));
    });

    it('portão não abriu: ok true, aberto false, motivo_abrir', async () => {
      const m = montar();
      m.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false, incerto: false } as any);
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA)).resolves.toEqual({ ok: true, aberto: false, motivo_abrir: 'falha_ao_abrir' });
    });

    it('mesmas travas: chamada encerrada, outro morador, fora do escopo', async () => {
      await expect(montar({ chamada: { estado: 'encerrada' } }).acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA)).resolves.toEqual({
        ok: false,
        aberto: false,
        motivo: 'chamada_nao_atendida',
      });
      await expect(montar().acoes.cadastrarEAbrirPeloMorador(70, { papel: 'morador', uid: 8, nome: 'Bruno' }, ENTREGA)).resolves.toMatchObject({
        motivo: 'atendida_por_outro',
      });
      const semIa = montar({ semIa: true });
      await expect(semIa.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, ENTREGA)).resolves.toMatchObject({ motivo: 'cadastro_indisponivel' });
      expect(semIa.portao.abrirDispositivoInterno).not.toHaveBeenCalled();
    });
  });
});

describe('melhorias 30/11 — controller: validade, tipo e motivo', () => {
  const USER: any = { sub: 7, nome: 'Joaquim Pereira', typeAccess: 'Morador' };

  it('repassa validade, tipo e motivo quando vêm; valores inválidos → 400', async () => {
    const acoes = { cadastrarEAbrirPeloMorador: jest.fn(async () => ({ ok: true, aberto: true })) };
    const c = new InterfoneAppController(acoes as any, {} as any);
    await c.cadastrarEAbrir(70, { nome: 'Érica', usar_cpf_ouvido: true, consentimento_rosto: false, validade: 'semana', tipo: 'visita', motivo: 'ver a ana' } as any, USER);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), {
      nome: 'Érica',
      usar_cpf_ouvido: true,
      consentimento_rosto: false,
      validade: 'semana',
      tipo: 'visita',
      motivo: 'ver a ana',
    });
    await c.cadastrarEAbrir(70, { nome: 'Érica', usar_cpf_ouvido: true, consentimento_rosto: false, motivo: null } as any, USER);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), expect.objectContaining({ motivo: null }));
    const base = { nome: 'a', usar_cpf_ouvido: true, consentimento_rosto: true };
    expect(() => c.cadastrarEAbrir(70, { ...base, validade: 'mes' } as any, USER)).toThrow(/validade/);
    expect(() => c.cadastrarEAbrir(70, { ...base, tipo: 'servico' } as any, USER)).toThrow(/tipo/);
    expect(() => c.cadastrarEAbrir(70, { ...base, motivo: 5 } as any, USER)).toThrow(/motivo/);
  });

  it('entrega: nome e caixas podem faltar (vão vazio e false)', async () => {
    const acoes = { cadastrarEAbrirPeloMorador: jest.fn(async () => ({ ok: true, aberto: true })) };
    const c = new InterfoneAppController(acoes as any, {} as any);
    await c.cadastrarEAbrir(70, { tipo: 'entrega' } as any, USER);
    expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), {
      nome: '',
      usar_cpf_ouvido: false,
      consentimento_rosto: false,
      tipo: 'entrega',
    });
  });
});

describe('rodada de correções 30/11 — rosto já cadastrado e nome do cadastro', () => {
  const PESSOA = {
    id: 50,
    id_condominio: 1,
    nome: 'Érica Vilela',
    doc_identificacao: CPF,
    tipo_pessoa: 'visitante',
    foto_pessoa: FOTO_VISITANTE,
    bloqueado: 0,
    face_sync_status: 'synced',
    face_id: 'pessoa_50',
  };
  const CONSENTIU = [{ id: 1, id_condominio: 1, tipo_pessoa: 'visitante', id_pessoa: 50, doc: CPF, aceito: 1, maior_idade: 1, registrado_em: new Date(AGORA - 86_400_000) }];
  const SEM_CAIXA = { nome: 'Érica Vilela', usar_cpf_ouvido: true, consentimento_rosto: false };

  it('estado do app traz o nome do condomínio da chamada (texto do "Enviar PIN")', async () => {
    const m = montar();
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ condominio: 'Residencial Boa Vista' });
  });

  it('I1: Pessoa com rosto e consentimento já gravado ganha visita nova (semana) sem a caixa: o rosto vai ao sync pela validade nova, sem declaração nova', async () => {
    const m = montar({ pessoas: [PESSOA], consentimentos: CONSENTIU });
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...SEM_CAIXA, validade: 'semana' });
    expect(r).toMatchObject({ ok: true, aberto: true });
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
    expect(m.tabelas['consentimentos_Terceiros']).toHaveLength(1);
    expect(m.tabelas['pessoas'][0].foto_pessoa).toBe(FOTO_VISITANTE);
  });

  it('I1: visita nova "só hoje" da Pessoa com rosto também sincroniza', async () => {
    const m = montar({ pessoas: [PESSOA], consentimentos: CONSENTIU });
    await ouviu(m);
    await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, SEM_CAIXA);
    expect(m.facialCadastro.syncPessoa).toHaveBeenCalledWith(50);
  });

  it('I1: visita vigente reaproveitada (nada muda) e Pessoa sem foto: sem sync', async () => {
    const vigente = {
      id: 300,
      id_pessoa: 50,
      id_condominio: 1,
      id_apartamento: 100,
      is_visitante: 1,
      is_prestador: 0,
      data_hora_inicio: new Date(AGORA - 3_600_000),
      data_hora_termino: FIM_HOJE,
      data_saida: null,
      liberado: 1,
      bloqueado: 0,
      codigo_acesso: '424242',
      dias_semana: null,
    };
    const reaproveitada = montar({ pessoas: [PESSOA], consentimentos: CONSENTIU, visitas: [vigente] });
    await ouviu(reaproveitada);
    await expect(reaproveitada.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, SEM_CAIXA)).resolves.toMatchObject({ id_visita: 300 });
    expect(reaproveitada.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    const semFoto = montar({ pessoas: [{ ...PESSOA, foto_pessoa: null }], consentimentos: CONSENTIU });
    await ouviu(semFoto);
    await semFoto.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, SEM_CAIXA);
    expect(semFoto.facialCadastro.syncPessoa).not.toHaveBeenCalled();
    // Achada só pelo CPF + sobrenomes (outro primeiro nome): o rosto dela não vai. (Produção 01/12,
    // chamada 185: outro nome com o CPF dela só segue com o "é a mesma pessoa".)
    const outroNome = montar({ pessoas: [{ ...PESSOA, nome: 'Érica Costa Vilela' }], consentimentos: CONSENTIU });
    await ouviu(outroNome);
    await expect(outroNome.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...SEM_CAIXA, nome: 'Ana Costa Vilela', confirmou_mesma_pessoa: true })).resolves.toMatchObject({ ok: true });
    expect(outroNome.tabelas['visitas'][0].id_pessoa).toBe(50);
    expect(outroNome.facialCadastro.syncPessoa).not.toHaveBeenCalled();
  });

  it('auditoria: o nome do cadastro achado pelo CPF ouvido conta como sugerido (assistido.nome)', async () => {
    const m = montar({ pessoas: [PESSOA], consentimentos: CONSENTIU });
    await ouviu(m, 'meu nome é érica vilella souza, cpf 529.982.247-25');
    await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, SEM_CAIXA);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ assistido_pela_ia: true, campos_sugeridos: ['nome', 'cpf'] }) }),
    );
  });

  it('auditoria: nome digitado diferente do ouvido e do cadastro não conta como sugerido', async () => {
    const m = montar({ pessoas: [PESSOA], consentimentos: CONSENTIU });
    await ouviu(m, 'meu nome é érica vilella souza, cpf 529.982.247-25');
    // Nome que bate com o cadastro (nomesBatem), mas não é o texto ouvido nem o do cadastro.
    await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...SEM_CAIXA, nome: 'Érica Vilela Souza' });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ campos_sugeridos: ['cpf'] }) }),
    );
  });
});

describe('rodada de correções 30/11 — visita da semana que já saiu (PIN mantido) é reaproveitada', () => {
  const PESSOA = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
  /** Fim em 29/11 23:59:59 (Brasília): passou a semana, ainda vale. */
  const FIM_ANTIGO = new Date('2026-11-30T02:59:59.000Z');
  const saiu = (o: Record<string, unknown> = {}) => ({
    id: 310,
    id_pessoa: 50,
    id_condominio: 1,
    id_apartamento: 100,
    user: 7,
    is_visitante: 1,
    is_prestador: 0,
    data_hora_inicio: new Date(AGORA - 2 * 86_400_000),
    data_hora_termino: FIM_ANTIGO,
    data_entrada: new Date(AGORA - 86_400_000),
    data_saida: new Date(AGORA - 80_000_000),
    liberado: 1,
    bloqueado: 0,
    codigo_acesso: '777777',
    dias_semana: 'dom,seg,ter,qua,qui,sex,sab',
    ...o,
  });

  it('semana: mesma visita e mesmo PIN, término estendido; a abertura marca a entrada e limpa a saída', async () => {
    const m = montar({ pessoas: [PESSOA], visitas: [saiu()] });
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, consentimento_rosto: false, validade: 'semana' });
    const fim = new Date('2026-12-04T02:59:59.000Z');
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(r).toMatchObject({ ok: true, aberto: true, id_visita: 310, pin: '777777', validade_ate: fim.toISOString() });
    const v = m.tabelas['visitas'][0];
    expect(v.data_hora_termino).toEqual(fim);
    expect(v.data_saida ?? null).toBeNull();
    expect(new Date(v.data_entrada).getTime()).toBeGreaterThanOrEqual(Math.floor(AGORA / 1000) * 1000);
  });

  it('hoje: reaproveita sem encurtar o término (vale até o fim que já tinha)', async () => {
    const m = montar({ pessoas: [PESSOA], visitas: [saiu()] });
    await ouviu(m);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, consentimento_rosto: false });
    expect(m.tabelas['visitas']).toHaveLength(1);
    expect(r).toMatchObject({ id_visita: 310, pin: '777777', validade_ate: FIM_ANTIGO.toISOString() });
    expect(m.tabelas['visitas'][0].data_hora_termino).toEqual(FIM_ANTIGO);
  });

  it('não liberada, vencida, de outra unidade ou bloqueada: visita nova', async () => {
    for (const extra of [{ liberado: 0 }, { data_hora_termino: new Date(AGORA - 60_000) }, { id_apartamento: 999 }, { bloqueado: 1 }]) {
      const m = montar({ pessoas: [PESSOA], visitas: [saiu(extra)] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, consentimento_rosto: false });
      expect([extra, m.tabelas['visitas'].length, r.id_visita === 310]).toEqual([extra, 2, false]);
    }
  });
});

describe('refinamentos 30/11 — rosto na resposta e visita vigente do cadastro achado', () => {
  const USER: any = { sub: 7, nome: 'Joaquim Pereira', typeAccess: 'Morador' };
  const PESSOA = { id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 0 };
  const COM_ROSTO = { ...PESSOA, foto_pessoa: FOTO_VISITANTE, face_sync_status: 'synced', face_id: 'pessoa_50' };
  const CONSENTIU = [{ id: 1, id_condominio: 1, tipo_pessoa: 'visitante', id_pessoa: 50, doc: CPF, aceito: 1, maior_idade: 1, registrado_em: new Date(AGORA - 86_400_000) }];
  /** 27/11 18:00 em Brasília: antes das 23:59 de hoje. */
  const FIM_18H = new Date('2026-11-27T21:00:00.000Z');
  const aberta = (o: Record<string, unknown> = {}) => ({
    id: 300,
    id_pessoa: 50,
    id_condominio: 1,
    id_apartamento: 100,
    is_visitante: 1,
    is_prestador: 0,
    data_hora_inicio: new Date(AGORA - 3_600_000),
    data_hora_termino: FIM_HOJE,
    data_saida: null,
    liberado: 1,
    bloqueado: 0,
    codigo_acesso: '424242',
    dias_semana: null,
    ...o,
  });
  const saiu = (o: Record<string, unknown> = {}) => ({
    ...aberta({ id: 310, codigo_acesso: '777777', data_hora_termino: FIM_18H, data_entrada: new Date(AGORA - 7_200_000), data_saida: new Date(AGORA - 3_000_000) }),
    ...o,
  });

  describe('resposta: rosto', () => {
    it('Pessoa nova com o rosto autorizado e a foto aprovada: "enviado"', async () => {
      const m = montar();
      await ouviu(m);
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toMatchObject({ ok: true, rosto: 'enviado', reaproveitada: false });
    });

    it('sem a caixa e sem rosto no cadastro: null', async () => {
      const m = montar();
      await ouviu(m);
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, consentimento_rosto: false })).resolves.toMatchObject({ ok: true, rosto: null });
    });

    it('Pessoa achada que já tem rosto no facial: "cadastrado"', async () => {
      const m = montar({ pessoas: [COM_ROSTO], consentimentos: CONSENTIU });
      await ouviu(m);
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...CORPO, consentimento_rosto: false, validade: 'semana' })).resolves.toMatchObject({
        ok: true,
        rosto: 'cadastrado',
      });
    });

    it('a foto do rosto falhou: "sem_foto"', async () => {
      const m = montar({ chamada: { foto: 'https://arquivos.exemplo/interfone/snap/1.jpg' }, fotos: { fotoDoRosto: jest.fn(async () => ({ ok: false })) } });
      await ouviu(m);
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toMatchObject({ ok: true, rosto: 'sem_foto' });
    });
  });

  describe('estado: cadastro.visita_vigente', () => {
    async function cadastroNoEstado(o: Parameters<typeof montar>[0]) {
      const m = montar(o);
      await ouviu(m);
      const e: any = await m.acoes.estadoParaApp(70, 7);
      return e.sugestao.cadastro;
    }

    it('R-cpf3: a visita vigente nunca vai ao morador (aberta, sem fim, PIN mantido ou nenhuma)', async () => {
      for (const visitas of [[aberta()], [aberta({ data_hora_termino: null })], [saiu()], []]) {
        const c = await cadastroNoEstado({ pessoas: [PESSOA], visitas });
        expect(c).toMatchObject({ encontrado: true });
        expect(c).not.toHaveProperty('visita_vigente');
        expect(c).not.toHaveProperty('bloqueado');
      }
    });
  });

  describe('cadastrar-e-abrir com usar_visita_vigente', () => {
    const VIGENTE = { nome: 'Érica Vilela', usar_cpf_ouvido: true, consentimento_rosto: false, usar_visita_vigente: true };

    it('visita aberta: reaproveita (nada novo, mesmo PIN), marca a entrada e devolve reaproveitada — mesmo com validade no corpo', async () => {
      const m = montar({ pessoas: [PESSOA], visitas: [aberta()] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...VIGENTE, validade: 'semana' });
      expect(m.tabelas['visitas']).toHaveLength(1);
      expect(r).toMatchObject({ ok: true, aberto: true, id_visita: 300, pin: '424242', reaproveitada: true, validade_ate: FIM_HOJE.toISOString() });
      expect(m.tabelas['visitas'][0].data_hora_termino).toEqual(FIM_HOJE);
      expect(m.tabelas['visitas'][0].data_entrada).toBeTruthy();
    });

    it('visita que já saiu com o PIN mantido: mesma visita, término NÃO estendido, entrada marcada e saída limpa', async () => {
      const m = montar({ pessoas: [PESSOA], visitas: [saiu()] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, VIGENTE);
      expect(m.tabelas['visitas']).toHaveLength(1);
      expect(r).toMatchObject({ ok: true, aberto: true, id_visita: 310, pin: '777777', reaproveitada: true, validade_ate: FIM_18H.toISOString() });
      const v = m.tabelas['visitas'][0];
      expect(v.data_hora_termino).toEqual(FIM_18H);
      expect(v.data_saida ?? null).toBeNull();
    });

    it('sem a flag, "só hoje" estende a do PIN mantido até 23:59 (comportamento de antes)', async () => {
      const m = montar({ pessoas: [PESSOA], visitas: [saiu()] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { ...VIGENTE, usar_visita_vigente: undefined });
      expect(r).toMatchObject({ id_visita: 310, reaproveitada: true, validade_ate: FIM_HOJE.toISOString() });
    });

    it('a visita acabou entre o estado e o deslize: cadastro normal de hoje (reaproveitada false)', async () => {
      const m = montar({ pessoas: [PESSOA], visitas: [aberta({ data_hora_termino: new Date(AGORA - 3_600_000) })] });
      await ouviu(m);
      const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, VIGENTE);
      expect(m.tabelas['visitas']).toHaveLength(2);
      expect(r).toMatchObject({ ok: true, aberto: true, reaproveitada: false, validade_ate: FIM_HOJE.toISOString() });
    });

    it('controller: repassa usar_visita_vigente (boolean); outro tipo → 400', async () => {
      const acoes = { cadastrarEAbrirPeloMorador: jest.fn(async () => ({ ok: true, aberto: true })) };
      const c = new InterfoneAppController(acoes as any, {} as any);
      await c.cadastrarEAbrir(70, VIGENTE as any, USER);
      expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), expect.objectContaining({ usar_visita_vigente: true }));
      expect(() => c.cadastrarEAbrir(70, { ...VIGENTE, usar_visita_vigente: 'sim' } as any, USER)).toThrow(/usar_visita_vigente/);
    });

    it('controller (produção 01/12, chamada 185): repassa confirmou_mesma_pessoa (boolean); outro tipo → 400', async () => {
      const acoes = { cadastrarEAbrirPeloMorador: jest.fn(async () => ({ ok: true, aberto: true })) };
      const c = new InterfoneAppController(acoes as any, {} as any);
      await c.cadastrarEAbrir(70, { ...VIGENTE, confirmou_mesma_pessoa: true } as any, USER);
      expect(acoes.cadastrarEAbrirPeloMorador).toHaveBeenLastCalledWith(70, expect.anything(), expect.objectContaining({ confirmou_mesma_pessoa: true }));
      await c.cadastrarEAbrir(70, VIGENTE as any, USER);
      expect((acoes.cadastrarEAbrirPeloMorador.mock.calls as any[]).at(-1)[2]).not.toHaveProperty('confirmou_mesma_pessoa');
      expect(() => c.cadastrarEAbrir(70, { ...VIGENTE, confirmou_mesma_pessoa: 'sim' } as any, USER)).toThrow(/confirmou_mesma_pessoa/);
    });
  });
});
