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

function montar(o: { pessoas?: any[]; visitas?: any[]; chamada?: Record<string, any>; semIa?: boolean; fotos?: any } = {}) {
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
  const acoes = new InterfoneAcoesService(
    banco.prisma, nucleo, push as any, voz as any, portao as any, auditoria as any, storage as any, cadastro, o.fotos, escuta,
  );
  acoes.agora = () => AGORA;
  return { ...banco, acoes, escuta, cadastro, portao, voz, auditoria, realtime, facialCadastro, esperar: () => nucleo.ociosos() };
}

const MORADOR = { papel: 'morador' as const, uid: 7, nome: 'Joaquim Pereira' };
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
    expect(r.sugestao).toEqual({ nome: 'Érica Vilela', cpf_mascarado: '***.***.**7-25', tem_cpf: true, cadastro: { encontrado: false } });
    expect(JSON.stringify(r)).not.toContain(CPF);
  });

  it('só o nome: tem_cpf false e cadastro null', async () => {
    const m = montar();
    await ouviu(m, 'meu nome é érica vilela');
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({
      sugestao: { nome: 'Érica Vilela', cpf_mascarado: null, tem_cpf: false, cadastro: null },
    });
  });

  it('CPF de uma Pessoa do condomínio: nome, foto assinada e bloqueio', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 1 }],
    });
    await ouviu(m);
    const r: any = await m.acoes.estadoParaApp(70, 7);
    expect(r.sugestao.cadastro).toEqual({ encontrado: true, nome: 'Érica Vilela', foto_url: `${FOTO_VISITANTE}?assinada=1`, bloqueado: true });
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
    expect(r).toEqual({ ok: true, aberto: true, id_visita: visita.id, pin: visita.codigo_acesso });
    expect(pessoa).toMatchObject({ nome: 'Érica Vilela', doc_identificacao: CPF });
    expect(visita).toMatchObject({ user: 7, categorias: 'Interfone (morador)', id_apartamento: 100, data_entrada: expect.any(Date) });
    expect(m.portao.abrirDispositivoInterno).toHaveBeenCalledWith(12, {
      origem: 'interfone',
      tipoPessoa: 'visitante',
      idPessoa: pessoa.id,
      nomePessoa: 'Érica Vilela',
      credencial: 'interfone:morador:70',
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

  it('usar_cpf_ouvido false: cadastra sem documento; nome editado pelo morador não conta como sugerido', async () => {
    const m = montar();
    await ouviu(m);
    await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, { nome: 'Erika Vilela Souza', usar_cpf_ouvido: false, consentimento_rosto: false });
    expect(m.tabelas['pessoas'][0]).toMatchObject({ nome: 'Erika Vilela Souza', doc_identificacao: null });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ acao: 'CREATE', detalhes: expect.objectContaining({ assistido_pela_ia: false, campos_sugeridos: [] }) }),
    );
  });

  it('pessoa bloqueada: ok false, aberto false, motivo pessoa_bloqueada; nada criado e o portão não abre', async () => {
    const m = montar({ pessoas: [{ id: 90, id_condominio: 1, nome: 'Outra', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: null, bloqueado: 1 }] });
    await ouviu(m);
    await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'pessoa_bloqueada' });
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

  it('fora do escopo (condomínio sem IA, IA na chamada): cadastro_indisponivel', async () => {
    for (const m of [montar({ semIa: true }), montar({ chamada: { ia_iniciada_em: new Date(AGORA - 50_000) } })]) {
      await expect(m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO)).resolves.toEqual({ ok: false, aberto: false, motivo: 'cadastro_indisponivel' });
      expect(m.tabelas['visitas']).toHaveLength(0);
    }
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
    m.portao.abrirDispositivoInterno.mockResolvedValueOnce({ ok: false } as any);
    const r: any = await m.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r).toMatchObject({ ok: true, aberto: false, motivo_abrir: 'falha_ao_abrir', id_visita: expect.any(Number) });
    expect(m.tabelas['visitas'][0].data_entrada ?? null).toBeNull();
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
    expect(r.rosto).toBeUndefined();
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
    expect(r.rosto).toBeUndefined();
    const aprovada = montar({ fotos });
    const r2: any = await aprovada.acoes.cadastrarEAbrirPeloMorador(70, MORADOR, CORPO);
    expect(r2.rosto).toBeUndefined();
    expect(fotos.fotoDoRosto).not.toHaveBeenCalled();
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
