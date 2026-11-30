import { InterfoneService } from './interfone.service';
import { InterfoneAcoesService } from './interfone-acoes.service';
import { InterfoneCadastroService } from './interfone-cadastro.service';
import { InterfoneEscutaService } from './interfone-escuta.service';
import { InterfoneAppController } from './interfone-app.controller';
import { PessoasService } from '../pessoas/pessoas.service';
import { VisitasService } from '../visitas/visitas.service';
import { ConsentimentosTerceirosService } from '../consentimentos/consentimentos-terceiros.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * Foto centrada no rosto do visitante (pedido do dono, 30/11): o app do morador só vê, como foto que
 * iria ao facial, o recorte aprovado (interfone/rosto/) ou a foto do cadastro achado — nunca o
 * snapshot cru do facial —, com `rosto_status` (procurando / encontrado / sem_rosto). O botão
 * "Tirar foto agora" chama POST interfone/app/chamadas/:id/tirar-foto.
 */

const AGORA = Date.UTC(2026, 10, 27, 17, 5, 30);
const ROSTO = 'https://arquivos.exemplo/interfone/rosto/1-abc.jpg';
const SNAPSHOT = 'https://arquivos.exemplo/interfone/70-snapshot.jpg';
const FOTO_VISITANTE = 'https://arquivos.exemplo/visitantes/2-def.jpg';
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

function montar(o: { chamada?: Record<string, any>; pessoas?: any[]; fotos?: any; semIa?: boolean } = {}) {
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
      { id: 9, name: 'Sem Vínculo', interfone_receber: 1 },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 100, id_user: 7, vencimento: null },
      { id: 2, id_apto: 100, id_user: 8, vencimento: null },
    ],
    facial_Devices: [{ id: 12, id_condominio: 1, nome: 'Portão social', ativo: 1, fabricante: 'intelbras', interfone_habilitado: 1, interfone_dtmf: null }],
    pessoas: o.pessoas ?? [],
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
        foto: SNAPSHOT,
        created_at: new Date(AGORA - 60_000),
        ...o.chamada,
      },
    ],
  });
  const push = { tocar: jest.fn(), fim: jest.fn(), perdida: jest.fn() };
  const voz = { dtmf: jest.fn(async () => false), encerrar: jest.fn(async () => true), pararEscuta: jest.fn(async () => true) };
  const realtime = { emitirPorteiro: jest.fn(), emitirPortaria: jest.fn(), emitToCondominio: jest.fn(), emitirCentral: jest.fn() };
  const portao = { abrirDispositivoInterno: jest.fn(async () => ({ ok: true })), registrarAberturaExterna: jest.fn(async () => undefined) };
  const storage = {
    assinarUrl: jest.fn(async (u: string) => `${u}?assinada=1`),
    isDataUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:'),
    uploadDataUrl: jest.fn(async () => FOTO_VISITANTE),
    exigirArquivoDoRegistro: jest.fn(async () => undefined),
    ehArquivoDoBucket: () => false,
    normalizarUrl: (v: unknown) => v,
    lerArquivoBytes: jest.fn(async () => null),
    chaveDoArquivo: (u: string) => (typeof u === 'string' && u.startsWith('https://arquivos.exemplo/') ? u.slice('https://arquivos.exemplo/'.length) : null),
  };
  const auditoria = { registrar: jest.fn(async () => 1) };
  const nucleo = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  nucleo.agora = () => AGORA;
  const pessoas = new PessoasService(banco.prisma);
  const cadastro = new InterfoneCadastroService(
    banco.prisma,
    new VisitasService(banco.prisma, pessoas),
    { syncPessoa: jest.fn(async () => ({})) } as any,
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
  return { ...banco, acoes, escuta };
}

const MORADOR = { papel: 'morador' as const, uid: 7, nome: 'Joaquim Pereira' };

async function ouviu(m: ReturnType<typeof montar>, texto = 'meu nome é érica vilela') {
  await m.escuta.inicio(70);
  await m.escuta.trecho(70, texto);
}

function fotosFalsas(status: string | null = 'procurando', resposta: any = { ok: true }) {
  return { statusDoRosto: jest.fn(() => status), tirarFotoAgora: jest.fn(async () => resposta), fotoDoRosto: jest.fn(async () => resposta) };
}

describe('estado do app — foto do rosto: só a aprovada ou a do cadastro, nunca o snapshot cru', () => {
  it('só o snapshot e a caça procurando: foto_rosto_url null, rosto_status procurando', async () => {
    const m = montar({ fotos: fotosFalsas('procurando') });
    await ouviu(m);
    const r: any = await m.acoes.estadoParaApp(70, 7);
    expect(r.sugestao).toMatchObject({ nome: 'Érica Vilela', foto_rosto_url: null, rosto_status: 'procurando' });
    expect(JSON.stringify(r.sugestao)).not.toContain('snapshot');
  });

  it('caça desistiu, sem caça nesta réplica ou sem o serviço de foto: sem_rosto', async () => {
    for (const fotos of [fotosFalsas('sem_rosto'), fotosFalsas(null), undefined]) {
      const m = montar({ fotos });
      await ouviu(m);
      await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: null, rosto_status: 'sem_rosto' } });
    }
  });

  it('sem foto nenhuma na chamada: foto_rosto_url null', async () => {
    const m = montar({ chamada: { foto: null }, fotos: fotosFalsas('procurando') });
    await ouviu(m);
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: null, rosto_status: 'procurando' } });
  });

  it('foto aprovada (interfone/rosto/): o recorte assinado e encontrado', async () => {
    const m = montar({ chamada: { foto: ROSTO }, fotos: fotosFalsas('procurando') });
    await ouviu(m);
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: `${ROSTO}?assinada=1`, rosto_status: 'encontrado' } });
  });

  it('URL com /interfone/rosto/ fora do nosso bucket não conta como aprovada', async () => {
    const m = montar({ chamada: { foto: 'https://outro.exemplo/interfone/rosto/x.jpg' }, fotos: fotosFalsas('sem_rosto') });
    await ouviu(m);
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ sugestao: { foto_rosto_url: null, rosto_status: 'sem_rosto' } });
  });

  it('R-cpf3: cadastro achado pelo CPF com foto não substitui a foto ao vivo (só o snapshot na chamada: procurando)', async () => {
    const m = montar({
      pessoas: [{ id: 50, id_condominio: 1, nome: 'Érica Vilela', doc_identificacao: CPF, tipo_pessoa: 'visitante', foto_pessoa: FOTO_VISITANTE, bloqueado: 0 }],
      fotos: fotosFalsas('procurando'),
    });
    await ouviu(m, 'meu nome é érica vilela, cpf 529.982.247-25');
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({
      sugestao: { foto_rosto_url: null, rosto_status: 'procurando', cadastro: { encontrado: true, foto_url: `${FOTO_VISITANTE}?assinada=1` } },
    });
  });

  it('a foto da chamada no topo do estado (foto_url) continua a mesma', async () => {
    const m = montar({ fotos: fotosFalsas('procurando') });
    await ouviu(m);
    await expect(m.acoes.estadoParaApp(70, 7)).resolves.toMatchObject({ foto_url: `${SNAPSHOT}?assinada=1` });
  });
});

describe('tirarFotoPeloMorador (POST interfone/app/chamadas/:id/tirar-foto)', () => {
  it('o morador que atendeu: tira a foto agora; ok ou o motivo de fotoDoRosto', async () => {
    const ok = fotosFalsas('procurando', { ok: true });
    await expect(montar({ fotos: ok }).acoes.tirarFotoPeloMorador(70, MORADOR)).resolves.toEqual({ ok: true });
    expect(ok.tirarFotoAgora).toHaveBeenCalledWith(70);
    const lado = fotosFalsas('procurando', { ok: false, motivo: 'de_lado' });
    await expect(montar({ fotos: lado }).acoes.tirarFotoPeloMorador(70, MORADOR)).resolves.toEqual({ ok: false, motivo: 'de_lado' });
    const cedo = fotosFalsas('procurando', { ok: false, motivo: 'aguarde' });
    await expect(montar({ fotos: cedo }).acoes.tirarFotoPeloMorador(70, MORADOR)).resolves.toEqual({ ok: false, motivo: 'aguarde' });
  });

  it('chamada não atendida, outro morador da unidade: motivo, sem foto', async () => {
    const fotos = fotosFalsas();
    await expect(montar({ fotos, chamada: { estado: 'encerrada' } }).acoes.tirarFotoPeloMorador(70, MORADOR)).resolves.toEqual({
      ok: false,
      motivo: 'chamada_nao_atendida',
    });
    await expect(montar({ fotos }).acoes.tirarFotoPeloMorador(70, { papel: 'morador', uid: 8, nome: 'Bruno Lima' })).resolves.toEqual({
      ok: false,
      motivo: 'atendida_por_outro',
    });
    expect(fotos.tirarFotoAgora).not.toHaveBeenCalled();
  });

  it('chamada que passou pela IA (facial_portaria + ia_iniciada_em) tira a foto como a direta', async () => {
    const fotos = fotosFalsas();
    const m = montar({ fotos, chamada: { tipo: 'facial_portaria', ia_iniciada_em: new Date(AGORA - 30_000) } });
    const r = await m.acoes.tirarFotoPeloMorador(70, MORADOR);
    expect(r).not.toEqual({ ok: false, motivo: 'indisponivel' });
    expect(fotos.tirarFotoAgora).toHaveBeenCalled();
  });

  it('fora do escopo do cadastro (sem IA no condomínio, não é chamada de facial) ou sem o serviço de foto: indisponivel', async () => {
    const fotos = fotosFalsas();
    const casos = [
      montar({ fotos, semIa: true }),
      montar({ fotos, chamada: { tipo: 'unidade_portaria' } }),
      montar(),
    ];
    for (const m of casos) await expect(m.acoes.tirarFotoPeloMorador(70, MORADOR)).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
    expect(fotos.tirarFotoAgora).not.toHaveBeenCalled();
  });

  it('sem vínculo com a unidade: 403; chamada inexistente: 404', async () => {
    const fotos = fotosFalsas();
    await expect(montar({ fotos }).acoes.tirarFotoPeloMorador(70, { papel: 'morador', uid: 9, nome: 'X' })).rejects.toMatchObject({ status: 403 });
    await expect(montar({ fotos }).acoes.tirarFotoPeloMorador(999, MORADOR)).rejects.toMatchObject({ status: 404 });
    expect(fotos.tirarFotoAgora).not.toHaveBeenCalled();
  });
});

describe('InterfoneAppController — tirar-foto', () => {
  const USER: any = { sub: 7, nome: 'Joaquim Pereira', typeAccess: 'Morador' };

  it('caminho do contrato: POST interfone/app/chamadas/:id/tirar-foto, 200, @SkipAudit', async () => {
    const { PATH_METADATA, METHOD_METADATA, HTTP_CODE_METADATA } = await import('@nestjs/common/constants');
    const { RequestMethod } = await import('@nestjs/common');
    const { SKIP_AUDIT_KEY } = await import('../common/interceptors/skip-audit.decorator');
    const h = InterfoneAppController.prototype.tirarFoto;
    expect(Reflect.getMetadata(PATH_METADATA, h)).toBe('app/chamadas/:id/tirar-foto');
    expect(Reflect.getMetadata(METHOD_METADATA, h)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, h)).toBe(200);
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, h)).toBe(true);
  });

  it('repassa o morador do token; token de porteiro recusado', async () => {
    const acoes = { tirarFotoPeloMorador: jest.fn(async () => ({ ok: true })) };
    const c = new InterfoneAppController(acoes as any, {} as any);
    await expect(c.tirarFoto(70, USER)).resolves.toEqual({ ok: true });
    expect(acoes.tirarFotoPeloMorador).toHaveBeenCalledWith(70, { papel: 'morador', uid: 7, nome: 'Joaquim Pereira' });
    expect(() => c.tirarFoto(70, { sub: 3, id_condominio: 1, tipo_sub: 'funcionario_portaria' } as any)).toThrow(/aplicativo/);
  });
});
