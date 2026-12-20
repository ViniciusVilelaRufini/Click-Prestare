import { Logger } from '@nestjs/common';
import { FichaPessoa, PRAZO_CONSULTA_MS, PRAZO_FOTO_MS, TEXTO_SEM_PROVA_DE_VIDA } from './ficha-pessoa';
import { ContextoFicha, QuemAge, ResultadoFicha } from '../diagnostico.tipos';
import { VereditoFoto } from '../foto-qualidade.service';
import { MARCA_TERMO_RESPONSAVEL } from '../../common/idade.util';
import { FacialService } from '../../facial/facial.service';
import { refFoto } from '../envios.service';
import { DiagnosticoService } from '../diagnostico.service';

const AGORA = new Date('2026-12-16T15:00:00.000Z'); // 12:00 em Brasília
const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const alvo = { tipo: 'morador' as const, id: 812 };
const minutosAtras = (m: number) => new Date(AGORA.getTime() - m * 60_000);

interface Opcoes {
  morador?: any;
  autorizou?: boolean | Error;
  ultimosConsentimentos?: Array<{ id_user: number; aceito: number }>;
  veredito?: VereditoFoto | Error;
  estado?: any;
  acessos?: any[] | Error;
  desconhecidos?: any[] | Error;
  vinculo?: any;
  areas?: Set<number>;
  visitante?: any;
  pessoa?: any;
  prestador?: any;
  historico?: any[];
  terceiroAutorizou?: boolean;
  terceiroConsulta?: { declarado: boolean; biometria: boolean; maiorIdade: boolean };
  /** Alcance do app: true = celular registrado; false = nenhum; ausente = consulta indisponível. */
  app?: boolean;
  situacao?: { precisaAceitar: boolean; respondida: boolean; aceita: boolean; revogadaPeloOperador: boolean };
  /** liberadoEm por tipo de envio (ausente = livre). */
  teto?: Record<string, Date>;
  /** ref da foto do último pedido foto_nova enviado (fotoPedida compara com a foto atual). */
  fotoPedidaRef?: string;
  /** Entrega C: achados válidos do alvo (ausente = sem `colecao` injetado). */
  achados?: any[] | Error;
  /** 20/12: a conta do morador também tem vínculo em outro condomínio (Error = consulta falhou). */
  contaEmOutroCondominio?: boolean | Error;
}

const moradorBase = () => ({
  id: 812,
  id_condominio: 1,
  nome: 'Ana Souza',
  bloco: 'A',
  apartamento: '204',
  id_user: 50,
  tipo: 'morador',
  data_nascimento: new Date('1990-05-01'),
  extra2: null,
  foto_pessoa: 'moradores/ana.jpg',
  face_sync_status: 'synced',
  face_sync_error: null,
  face_enrolled_at: minutosAtras(600),
});

const estadoBase = () => ({
  condominioAtivo: true,
  agente: { online: true },
  aparelhos: [
    { id: 1, nome: 'Facial Entrada', tipo: 'facial', ativo: true, online: true },
    { id: 2, nome: 'Botoeira', tipo: 'botoeira', ativo: true, online: false },
  ],
  acoesAgente: [],
});

const resolveOuLanca = <T>(v: T | Error) => jest.fn(async () => {
  if (v instanceof Error) throw v;
  return v;
});

function montar(o: Opcoes = {}) {
  const morador = 'morador' in o ? o.morador : moradorBase();
  const desconhecidos = o.desconhecidos ?? [];
  const prisma: any = {
    ...('app' in o
      ? {
        users_Devices: { count: jest.fn(async () => (o.app ? 1 : 0)) },
        users: { findUnique: jest.fn(async () => ({ fcm_token: null })) },
      }
      : {}),
    condominios: { findUnique: jest.fn(async () => ({ nome: 'Residencial Sol' })) },
    moradores: {
      findFirst: jest.fn(async () => morador),
      // Vínculo da conta em outro condomínio (texto da confirmação do "tirar a foto").
      count: jest.fn(async () => {
        if (o.contaEmOutroCondominio instanceof Error) throw o.contaEmOutroCondominio;
        return o.contaEmOutroCondominio ? 1 : 0;
      }),
    },
    sindicos_Condominios: { count: jest.fn(async () => 0) },
    funcionarios: { count: jest.fn(async () => 0) },
    visitantes: { findFirst: jest.fn(async () => o.visitante ?? null) },
    pessoas: { findFirst: jest.fn(async () => o.pessoa ?? null) },
    visitas: {},
    prestadores_servico: { findFirst: jest.fn(async () => o.prestador ?? null) },
    apartamentos_Users: { findFirst: jest.fn(async () => ('vinculo' in o ? o.vinculo : { id_apto: 3 })), count: jest.fn(async () => 0) },
    consentimentos: { findMany: jest.fn(async () => o.ultimosConsentimentos ?? []) },
    acessos_Facial: {
      // tipo_pessoa 'desconhecido' = contagem dos não identificados; o resto = histórico de terceiro.
      findMany: jest.fn(async (q: any) => {
        if (q?.where?.tipo_pessoa === 'desconhecido') {
          if (desconhecidos instanceof Error) throw desconhecidos;
          return desconhecidos;
        }
        return o.historico ?? [];
      }),
    },
  };
  const real = FacialService.prototype as any;
  const facial: any = {
    syncMorador: jest.fn(async () => ({ ok: true, status: 'synced', face_id: 'f1' })),
    syncVisitante: jest.fn(async () => ({ ok: true, status: 'synced', face_id: 'f2' })),
    syncPessoa: jest.fn(async () => ({ ok: true, status: 'synced', face_id: 'f3' })),
    syncPrestadorServico: jest.fn(async () => ({ ok: true, status: 'synced', face_id: 'f4' })),
    avaliarFotoAoSalvar: jest.fn(async () => 'avaliada'),
    listAcessosPessoa: resolveOuLanca(o.acessos ?? []),
    gatedAreaDeviceIds: jest.fn(async () => o.areas ?? new Set<number>()),
    vagasVigentesComPrazoRemoto: jest.fn(async () => new Set<number>()),
    // As regras de verdade (sem `this`): a ficha não pode divergir do sync.
    autorizacaoVisitanteAgora: real.autorizacaoVisitanteAgora,
    prestadorNoDiaAutorizado: real.prestadorNoDiaAutorizado,
  };
  const consentimentos: any = {
    autorizouBiometria: resolveOuLanca(o.autorizou ?? true),
    situacaoBiometria: jest.fn(async () => o.situacao ?? { precisaAceitar: true, respondida: false, aceita: false, revogadaPeloOperador: false }),
  };
  const enviados: any[] = [];
  const envios: any = {
    liberadoEm: jest.fn(async (tipo: string) => o.teto?.[tipo] ?? null),
    fotoPedida: jest.fn(async (_id: number, _c: number, foto: string | null) =>
      o.fotoPedidaRef && o.fotoPedidaRef === refFoto(foto) ? { pedidaEm: new Date('2026-12-15T13:30:00Z'), motivo: 'de_lado' } : null),
    enviar: jest.fn(async (_t: string, _a: any, _c: any, envio: () => Promise<any>) => {
      const r = await envio();
      enviados.push(r);
      return { ok: r.resultado === 'enviado', texto: r.texto };
    }),
  };
  const notifications: any = { enviarParaUsuario: jest.fn(async () => ({ aparelhos: 1, entregues: 1 })) };
  const terceiros: any = {
    autorizouBiometria: jest.fn(async () => o.terceiroAutorizou ?? true),
    consultar: jest.fn(async () => o.terceiroConsulta ?? { declarado: false, biometria: false, maiorIdade: false }),
  };
  const suporte: any = { estado: jest.fn(async () => o.estado ?? estadoBase()) };
  const fotos: any = { avaliar: resolveOuLanca(o.veredito ?? { estado: 'boa' }) };
  const colecao: any = 'achados' in o
    ? {
      achadosValidos: resolveOuLanca(o.achados as any[] | Error),
      descartarAchado: jest.fn(async () => ({ ok: true, texto: 'Aviso tirado. Ele volta se uma das fotos mudar.' })),
      tirarFotoDoAchado: jest.fn(async () => ({ ok: true, texto: 'Foto tirada.' })),
    }
    : undefined;
  const ficha = new FichaPessoa(prisma, facial, consentimentos, suporte, fotos, terceiros, envios, notifications, colecao);
  return { ficha, prisma, facial, consentimentos, suporte, fotos, terceiros, envios, notifications, enviados, colecao };
}

const v = (r: ResultadoFicha, codigo: string) => r.verificacoes.find((x) => x.codigo === codigo)!;
const codigos = (r: ResultadoFicha) => r.correcoes.map((c) => c.codigo);

describe('FichaPessoa (morador)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('identifica a ficha e os alvos', () => {
    const { ficha } = montar();
    expect(ficha.id).toBe('pessoa');
    expect(ficha.alvos).toEqual(['morador', 'visitante', 'pessoa', 'prestador']);
  });

  it('roda as 7 verificações na ordem e rotula só com nome e unidade', async () => {
    const { ficha, prisma } = montar();
    const r = await ficha.conferir(ctx, alvo);
    expect(r.verificacoes.map((x) => x.codigo)).toEqual([
      'cadastro', 'idade', 'consentimento', 'foto', 'gravacao', 'aparelhos', 'tentativas',
    ]);
    expect(r.rotulo).toBe('Ana Souza — A 204');
    expect(prisma.moradores.findFirst.mock.calls[0][0].where).toEqual({ id: 812, id_condominio: 1 });
    expect(r.verificacoes.every((x) => x.estado === 'ok')).toBe(true);
    // Tudo certo: nada a regravar, só o atendente.
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('sem consentimento: não avalia a foto e não oferece regravar_rosto', async () => {
    const { ficha, fotos } = montar({ autorizou: false, morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(v(r, 'consentimento').estado).toBe('problema');
    expect(v(r, 'consentimento').texto).toMatch(/aguardando o morador aceitar a biometria no app/i);
    expect(v(r, 'foto').estado).toBe('nao_se_aplica');
    expect(codigos(r)).not.toContain('regravar_rosto');
    expect(codigos(r)).not.toContain('foto_no_balcao');
    expect(r.achados[0]).toMatch(/ainda não aceitou a biometria no app/i);
  });

  it('morador que recusou a biometria: diz que recusou', async () => {
    const { ficha } = montar({ autorizou: false, ultimosConsentimentos: [{ id_user: 50, aceito: 0 }] });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'consentimento').texto).toMatch(/recusou a biometria/i);
  });

  it('revogado_pelo_operador: problema, sem avaliar a foto e sem regravar', async () => {
    const { ficha, fotos } = montar({
      morador: { ...moradorBase(), face_sync_status: 'revoked', face_sync_error: 'revogado_pelo_operador' },
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'consentimento').estado).toBe('problema');
    expect(v(r, 'consentimento').texto).toMatch(/revogada/i);
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('foto de lado: achado "a foto está de lado" e foto_no_balcao com o roteiro', async () => {
    const { ficha } = montar({ veredito: { estado: 'ruim', motivo: 'de_lado' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'foto').estado).toBe('problema');
    expect(v(r, 'foto').texto).toMatch(/o rosto está de lado/);
    expect(r.achados.some((a) => /a foto está de lado/i.test(a))).toBe(true);
    const balcao = r.correcoes.find((c) => c.codigo === 'foto_no_balcao')!;
    expect(balcao).toMatchObject({ autonomia: 'guia', roteiroId: 'cadastrar-foto-facial-morador' });
    expect(balcao.executar).toBeUndefined();
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('sem foto: problema e foto_no_balcao, sem regravar', async () => {
    const { ficha } = montar({
      morador: { ...moradorBase(), foto_pessoa: null, face_sync_status: null },
      veredito: { estado: 'sem_foto' },
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'foto').estado).toBe('problema');
    expect(codigos(r)).toEqual(['foto_no_balcao', 'escalar']);
  });

  it('pending com aparelho online: oferece regravar_rosto (sozinha) e executar chama syncMorador', async () => {
    const { ficha, facial } = montar({ morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'gravacao').estado).toBe('problema');
    expect(r.achados.some((a) => /ainda não chegou ao facial/i.test(a))).toBe(true);
    const reg = r.correcoes.find((c) => c.codigo === 'regravar_rosto')!;
    expect(reg.autonomia).toBe('sozinha');
    const out = await reg.executar!(ia);
    expect(facial.syncMorador).toHaveBeenCalledWith(812);
    expect(out.ok).toBe(true);
    expect(out.texto).toMatch(/Regravei o rosto de Ana/);
  });

  describe('Task 9: selfie sem prova de vida', () => {
    const semMarca = async (veredito: VereditoFoto, extra: Record<string, unknown> = {}) => {
      const { ficha } = montar({ veredito, morador: { ...moradorBase(), ...extra } });
      return ficha.conferir(ctx, alvo);
    };

    it('marca bate com a foto atual → texto da verificação foto termina com TEXTO_SEM_PROVA_DE_VIDA e o estado é o mesmo de sem a marca', async () => {
      for (const veredito of [{ estado: 'boa' }, { estado: 'ruim', motivo: 'de_lado' }] as VereditoFoto[]) {
        const sem = await semMarca(veredito);
        const com = await semMarca(veredito, { foto_sem_prova_vida: refFoto(moradorBase().foto_pessoa) });
        expect(v(com, 'foto').texto.endsWith(TEXTO_SEM_PROVA_DE_VIDA)).toBe(true);
        expect(v(com, 'foto').estado).toBe(v(sem, 'foto').estado);
        expect(v(sem, 'foto').texto).not.toContain(TEXTO_SEM_PROVA_DE_VIDA);
      }
    });

    it('marca de outra foto → texto sem o detalhe', async () => {
      const r = await semMarca({ estado: 'boa' }, { foto_sem_prova_vida: refFoto('https://bucket/outra.jpg') });
      expect(v(r, 'foto').texto).not.toContain(TEXTO_SEM_PROVA_DE_VIDA);
    });

    it('achados e correções iguais com ou sem a marca', async () => {
      for (const veredito of [{ estado: 'boa' }, { estado: 'ruim', motivo: 'escuro' }] as VereditoFoto[]) {
        const sem = await semMarca(veredito, { face_sync_status: 'pending' });
        const com = await semMarca(veredito, { face_sync_status: 'pending', foto_sem_prova_vida: refFoto(moradorBase().foto_pessoa) });
        expect(com.achados).toEqual(sem.achados);
        expect(codigos(com)).toEqual(codigos(sem));
        expect(com.verificacoes.map((x) => x.estado)).toEqual(sem.verificacoes.map((x) => x.estado));
      }
    });

    it('a carga do morador lê a coluna da marca', async () => {
      const { ficha, prisma } = montar();
      await ficha.conferir(ctx, alvo);
      expect(prisma.moradores.findFirst.mock.calls[0][0].select).toMatchObject({ foto_sem_prova_vida: true });
    });
  });

  it('ficha: regravar avalia a foto antes de sincronizar', async () => {
    const { ficha, facial } = montar({ morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    const correcao = r.correcoes.find((c) => c.codigo === 'regravar_rosto')!;
    await correcao.executar!(ia);
    expect(facial.avaliarFotoAoSalvar).toHaveBeenCalledWith('morador', 812);
    expect(facial.avaliarFotoAoSalvar.mock.invocationCallOrder[0]).toBeLessThan(facial.syncMorador.mock.invocationCallOrder[0]);
  });

  it('ficha: avaliação que nunca termina não segura o regravar além de PRAZO_FOTO_MS', async () => {
    const { ficha, facial } = montar({ morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    const correcao = r.correcoes.find((c) => c.codigo === 'regravar_rosto')!;
    jest.useFakeTimers();
    try {
      facial.avaliarFotoAoSalvar.mockImplementationOnce(() => new Promise(() => undefined));
      const p = correcao.executar!(ia);
      await jest.advanceTimersByTimeAsync(PRAZO_FOTO_MS - 1);
      expect(facial.syncMorador).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect((await p).ok).toBe(true);
      expect(facial.syncMorador).toHaveBeenCalledWith(812);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ficha: avaliação que falha não impede o regravar', async () => {
    const { ficha, facial } = montar({ morador: { ...moradorBase(), face_sync_status: 'pending' } });
    facial.avaliarFotoAoSalvar.mockResolvedValueOnce('falhou');
    const r = await ficha.conferir(ctx, alvo);
    const out = await r.correcoes.find((c) => c.codigo === 'regravar_rosto')!.executar!(ia);
    expect(facial.syncMorador).toHaveBeenCalledWith(812);
    expect(out.ok).toBe(true);
  });

  it('regravar que fica pendente não diz que deu certo', async () => {
    const { ficha, facial } = montar({ morador: { ...moradorBase(), face_sync_status: 'error' } });
    facial.syncMorador.mockResolvedValueOnce({ ok: false, status: 'pending', error: 'timeout' });
    const r = await ficha.conferir(ctx, alvo);
    const out = await r.correcoes.find((c) => c.codigo === 'regravar_rosto')!.executar!(ia);
    expect(out.ok).toBe(false);
  });

  it('pending com o agente fora do ar: achado do agente e sem regravar', async () => {
    const estado = estadoBase();
    estado.agente.online = false;
    estado.aparelhos[0].online = false;
    const { ficha } = montar({ morador: { ...moradorBase(), face_sync_status: 'pending' }, estado });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'aparelhos').estado).toBe('problema');
    expect(r.achados.some((a) => /agente/i.test(a) && /fora do ar/.test(a))).toBe(true);
    expect(r.achados.some((a) => /o facial Facial Entrada está fora do ar/i.test(a))).toBe(true);
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('menor sem termo: problema de idade e sem regravar', async () => {
    const { ficha, fotos } = montar({
      morador: { ...moradorBase(), data_nascimento: new Date('2015-03-01'), face_sync_status: 'pending' },
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'idade').estado).toBe('problema');
    expect(v(r, 'idade').texto).toMatch(/menor de idade/i);
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('menor com termo do responsável: idade ok', async () => {
    const { ficha } = montar({
      morador: { ...moradorBase(), data_nascimento: new Date('2015-03-01'), extra2: `${MARCA_TERMO_RESPONSAVEL} 2026-10-01` },
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'idade').estado).toBe('ok');
  });

  it('sem data de nascimento: problema com o texto do brief', async () => {
    const { ficha } = montar({ morador: { ...moradorBase(), data_nascimento: null } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'idade').estado).toBe('problema');
    expect(v(r, 'idade').texto).toBe('Sem data de nascimento, o rosto não vai ao facial.');
  });

  it('avaliar lança: foto nao_verificado e o resto segue', async () => {
    const { ficha } = montar({ veredito: new Error('boom'), morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'foto').estado).toBe('nao_verificado');
    expect(v(r, 'gravacao').estado).toBe('problema');
    expect(v(r, 'aparelhos').estado).toBe('ok');
    expect(v(r, 'tentativas').estado).toBe('ok');
    expect(codigos(r)).toContain('regravar_rosto');
  });

  it('consulta que passa de 4 s vira nao_verificado', async () => {
    const { ficha, suporte } = montar();
    suporte.estado.mockImplementation(() => new Promise(() => undefined));
    const p = ficha.conferir(ctx, alvo);
    await jest.advanceTimersByTimeAsync(PRAZO_CONSULTA_MS + 10);
    const r = await p;
    expect(PRAZO_CONSULTA_MS).toBe(4000);
    expect(v(r, 'aparelhos').estado).toBe('nao_verificado');
    expect(v(r, 'cadastro').estado).toBe('ok');
  });

  it('autorizouBiometria falha: consentimento nao_verificado, nada de foto nem regravar', async () => {
    const { ficha, fotos } = montar({ autorizou: new Error('db'), morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'consentimento').estado).toBe('nao_verificado');
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('morador de outro condomínio (ou inexistente): só cadastro com problema e escalar', async () => {
    const { ficha, fotos, facial } = montar({ morador: null });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'cadastro').estado).toBe('problema');
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(facial.listAcessosPessoa).not.toHaveBeenCalled();
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('morador sem unidade: cadastro com problema e sem regravar', async () => {
    const { ficha } = montar({
      morador: { ...moradorBase(), bloco: null, apartamento: '', face_sync_status: 'pending' },
      vinculo: null,
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'cadastro').estado).toBe('problema');
    expect(v(r, 'cadastro').texto).toMatch(/sem unidade/i);
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('synced com "não identificado" recente: oferece regravar; contagem sem dado de terceiro', async () => {
    const { ficha, prisma } = montar({ desconhecidos: [{ timestamp: minutosAtras(10) }, { timestamp: minutosAtras(30) }] });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'tentativas').estado).toBe('alerta');
    expect(v(r, 'tentativas').texto).toMatch(/2 rostos não identificados/);
    expect(v(r, 'tentativas').texto).toMatch(/11:50/);
    expect(codigos(r)).toContain('regravar_rosto');
    const q = prisma.acessos_Facial.findMany.mock.calls[0][0];
    expect(q.where).toMatchObject({ id_condominio: 1, tipo_pessoa: 'desconhecido', tipo_dispositivo: 'facial' });
    expect(q.where.timestamp.gte.getTime()).toBe(AGORA.getTime() - 2 * 3600_000);
    expect(q.select).toEqual({ timestamp: true });
  });

  it('tentativas: conta liberadas e negadas das últimas 24 h; baixa confiança vira achado por último', async () => {
    const estado = estadoBase();
    estado.aparelhos[0].online = false;
    const { ficha, facial } = montar({
      estado,
      acessos: [
        { id_condominio: 1, evento: 'negado', observacao: 'Bloqueado por baixa confiança', timestamp: minutosAtras(5) },
        { id_condominio: 1, evento: 'negado', observacao: 'Bloqueado por baixa confiança', timestamp: minutosAtras(15) },
        { id_condominio: 1, evento: 'entrada', observacao: null, timestamp: minutosAtras(60) },
        { id_condominio: 1, evento: 'entrada', observacao: null, timestamp: minutosAtras(60 * 30) }, // fora das 24 h
        { id_condominio: 2, evento: 'entrada', observacao: null, timestamp: minutosAtras(20) }, // outro condomínio
      ],
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(facial.listAcessosPessoa).toHaveBeenCalledWith('morador', 812, 100);
    const t = v(r, 'tentativas');
    expect(t.estado).toBe('alerta');
    expect(t.texto).toMatch(/1 liberada/);
    expect(t.texto).toMatch(/2 negadas/);
    expect(t.texto).toMatch(/baixa confiança/);
    const iOff = r.achados.findIndex((a) => /fora do ar/.test(a));
    const iBaixa = r.achados.findIndex((a) => /baixa confiança/.test(a));
    expect(iOff).toBeGreaterThanOrEqual(0);
    expect(iBaixa).toBeGreaterThan(iOff);
  });

  it('achados seguem a ordem: consentimento > idade', async () => {
    const { ficha } = montar({
      autorizou: false,
      morador: { ...moradorBase(), data_nascimento: new Date('2015-03-01') },
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.achados[0]).toMatch(/biometria/);
    expect(r.achados[1]).toMatch(/menor de idade/i);
  });

  it('achados: foto ruim antes de gravação com erro e de aparelho fora', async () => {
    const estado = estadoBase();
    estado.aparelhos[0].online = false;
    const { ficha } = montar({
      veredito: { estado: 'ruim', motivo: 'escuro' },
      morador: { ...moradorBase(), face_sync_status: 'error' },
      estado,
    });
    const r = await ficha.conferir(ctx, alvo);
    const iFoto = r.achados.findIndex((a) => /a foto está escura/i.test(a));
    const iGrav = r.achados.findIndex((a) => /recusou a foto/i.test(a));
    const iOff = r.achados.findIndex((a) => /fora do ar/.test(a));
    expect(iFoto).toBe(0);
    expect(iGrav).toBeGreaterThan(iFoto);
    expect(iOff).toBeGreaterThan(iGrav);
  });

  it('escalar é sempre a última correção', async () => {
    const { ficha } = montar({ veredito: { estado: 'ruim', motivo: 'borrado' }, morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    const ult = r.correcoes[r.correcoes.length - 1];
    expect(ult).toMatchObject({ codigo: 'escalar', autonomia: 'escalar' });
  });

  it('nenhum texto leva CPF, telefone, e-mail ou a foto', async () => {
    const { ficha } = montar({
      morador: { ...moradorBase(), cpf: '12345678900', email: 'ana@x.com', telefone: '17999990000', face_sync_status: 'pending' },
    });
    const r = await ficha.conferir(ctx, alvo);
    const tudo = JSON.stringify({ ...r, correcoes: r.correcoes.map(({ executar, ...c }) => c) });
    expect(tudo).not.toMatch(/12345678900|ana@x\.com|17999990000|moradores\/ana\.jpg/);
  });

  it('retirado por falta de unidade que já foi resolvida: achado e regravar', async () => {
    const { ficha } = montar({ morador: { ...moradorBase(), face_sync_status: 'revoked', face_sync_error: 'sem_unidade' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'gravacao').texto).toMatch(/ficou sem unidade/);
    expect(r.achados.some((a) => /retirado dos faciais e ainda não voltou/.test(a))).toBe(true);
    expect(codigos(r)).toContain('regravar_rosto');
  });

  it('alvo sem id: não verificado e só escalar', async () => {
    const { ficha } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: null });
    expect(r.verificacoes[0].estado).toBe('nao_verificado');
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('"não identificado" com achado que avisa que pode ser de outra pessoa', async () => {
    const { ficha } = montar({ desconhecidos: [{ timestamp: minutosAtras(10) }] });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.achados.some((a) => /não entrou pelo facial nas últimas 24 h/.test(a) && /pode ser de outra pessoa/.test(a))).toBe(true);
  });

  it('"não identificado" não sugere regravar se a pessoa entrou pelo facial nas últimas 24 h', async () => {
    const { ficha } = montar({
      desconhecidos: [{ timestamp: minutosAtras(10) }],
      acessos: [{ id_condominio: 1, evento: 'entrada', observacao: null, timestamp: minutosAtras(120) }],
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('"não identificado" não sugere regravar se o rosto foi gravado há menos de 10 min (ou sem data)', async () => {
    for (const enrolled of [minutosAtras(5), null]) {
      const { ficha } = montar({ desconhecidos: [{ timestamp: minutosAtras(3) }], morador: { ...moradorBase(), face_enrolled_at: enrolled } });
      const r = await ficha.conferir(ctx, alvo);
      expect(codigos(r)).not.toContain('regravar_rosto');
    }
  });

  it('"não identificado" não sugere regravar se o histórico não pôde ser lido', async () => {
    const { ficha } = montar({ desconhecidos: [{ timestamp: minutosAtras(10) }], acessos: new Error('db') });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'tentativas').estado).toBe('nao_verificado');
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  describe('regravar: o que o sync devolve vira frase certa', () => {
    const rodar = async (retorno: any) => {
      const { ficha, facial } = montar({ morador: { ...moradorBase(), face_sync_status: 'pending' } });
      facial.syncMorador.mockResolvedValueOnce(retorno);
      const r = await ficha.conferir(ctx, alvo);
      return r.correcoes.find((c) => c.codigo === 'regravar_rosto')!.executar!(ia);
    };
    it('photo_unreachable', async () => {
      const out = await rodar({ ok: false, reason: 'photo_unreachable' });
      expect(out).toEqual({ ok: false, texto: 'Não consegui ler a foto do cadastro; tire uma foto nova.' });
    });
    it('remocao_pendente', async () => {
      const out = await rodar({ ok: false, removed: false, reason: 'remocao_pendente' });
      expect(out.ok).toBe(false);
      expect(out.texto).toMatch(/não deve ter rosto/);
      expect(out.texto).toMatch(/tenta de novo sozinho/);
    });
    it('{ok:true, removed:true}: concluído, a pessoa não deve ter rosto', async () => {
      const out = await rodar({ ok: true, removed: true, reason: 'sem_unidade' });
      expect(out.ok).toBe(true);
      expect(out.texto).toMatch(/Pelas regras do cadastro, Ana não deve ter rosto no facial agora/);
    });
  });

  it('facial de área com reserva fora do ar não conta para morador comum', async () => {
    const estado = estadoBase();
    estado.aparelhos.push({ id: 3, nome: 'Facial Piscina', tipo: 'facial', ativo: true, online: false });
    const { ficha, facial } = montar({ estado, areas: new Set([3]) });
    const r = await ficha.conferir(ctx, alvo);
    expect(facial.gatedAreaDeviceIds).toHaveBeenCalledWith(1);
    expect(v(r, 'aparelhos').estado).toBe('ok');
    expect(r.achados.some((a) => /Piscina/.test(a))).toBe(false);
  });

  it('só faciais de área com reserva: para morador comum não há facial ativo e não regrava', async () => {
    const estado = estadoBase();
    estado.aparelhos = [{ id: 3, nome: 'Facial Piscina', tipo: 'facial', ativo: true, online: true }];
    const { ficha } = montar({ estado, areas: new Set([3]), morador: { ...moradorBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'aparelhos').estado).toBe('alerta');
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('morador-funcionário: facial de área com reserva conta', async () => {
    const estado = estadoBase();
    estado.aparelhos.push({ id: 3, nome: 'Facial Piscina', tipo: 'facial', ativo: true, online: false });
    const { ficha, facial } = montar({ estado, areas: new Set([3]), morador: { ...moradorBase(), tipo: 'Funcionario' } });
    const r = await ficha.conferir(ctx, alvo);
    expect(facial.gatedAreaDeviceIds).not.toHaveBeenCalled();
    expect(r.achados.some((a) => /O facial Facial Piscina está fora do ar/.test(a))).toBe(true);
  });
});

// ------------------------------------------------------------------ Task 6: terceiros

const DIA = 24 * 3600_000;
const emDias = (d: number) => new Date(AGORA.getTime() + d * DIA);

const visitanteBase = () => ({
  id: 70, id_condominio: 1, nome: 'Bruno Lima', doc_identificacao: '999', is_prestador: 0,
  data_hora_inicio: emDias(-1), data_hora_termino: emDias(1), data_entrada: null, data_saida: null,
  liberado: 1, bloqueado: 0, dias_semana: null,
  foto_pessoa: 'visitantes/bruno.jpg', face_sync_status: 'synced', face_sync_error: null, face_enrolled_at: emDias(-1),
  apartamento: { bloco: 'B', apto: '12' },
});

const visitaBase = (extra: any = {}) => ({
  id: 500, liberado: 1, bloqueado: 0, data_hora_inicio: emDias(-1), data_hora_termino: emDias(1),
  data_entrada: null, data_saida: null, dias_semana: null, auth_status: null, auth_solicitado_em: null,
  auth_respondido_em: null, auth_respondido_por: null, created_at: emDias(-1), updated_at: emDias(-1), is_prestador: 0,
  apartamento: { bloco: 'C', apto: '31' },
  ...extra,
});

const pessoaBase = (visitas: any[] = [visitaBase()], extra: any = {}) => ({
  id: 2000001, id_condominio: 1, nome: 'Carla Dias', doc_identificacao: '123', tipo_pessoa: 'visitante', bloqueado: 0,
  foto_pessoa: 'visitantes/carla.jpg', face_sync_status: 'synced', face_sync_error: null, face_enrolled_at: emDias(-1),
  visitas,
  ...extra,
});

// 16/12/2026 é quarta-feira ('qua').
const prestadorBase = (extra: any = {}) => ({
  id: 40, id_condominio: 1, nome: 'Diego Reis', dias_semana: 'seg,qua,sex', data_hora_termino: emDias(30), bloqueado: 0,
  foto_pessoa: 'prestadores/diego.jpg', face_sync_status: 'synced', face_sync_error: null, face_enrolled_at: emDias(-1),
  apartamento: { bloco: 'A', apto: '101' },
  ...extra,
});

describe('FichaPessoa — pedir foto nova e lembrete de biometria (entrega 3)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());
  const porteiro: QuemAge = { tipo: 'porteiro', id: 7, nome: 'Zé' };
  const pendente = { autorizou: false as const };

  it('foto de lado com app → pedir_foto_app confirmar antes de foto_no_balcao', async () => {
    const { ficha } = montar({ veredito: { estado: 'ruim', motivo: 'de_lado' }, app: true });
    const r = await ficha.conferir(ctx, alvo);
    const c = r.correcoes.find((x) => x.codigo === 'pedir_foto_app')!;
    expect(c).toMatchObject({ autonomia: 'confirmar', titulo: 'Pedir foto nova a Ana pelo app' });
    expect(c.soSindico).toBeFalsy();
    expect(codigos(r).indexOf('pedir_foto_app')).toBeLessThan(codigos(r).indexOf('foto_no_balcao'));
  });

  it('sem foto com app também pede; sem celular não', async () => {
    const semFoto = { morador: { ...moradorBase(), foto_pessoa: null, face_sync_status: null }, veredito: { estado: 'sem_foto' } as VereditoFoto };
    expect(codigos(await montar({ ...semFoto, app: true }).ficha.conferir(ctx, alvo))).toEqual(['pedir_foto_app', 'foto_no_balcao', 'escalar']);
    expect(codigos(await montar({ ...semFoto, app: false }).ficha.conferir(ctx, alvo))).toEqual(['foto_no_balcao', 'escalar']);
  });

  it('executar pedir_foto_app manda push com o motivo e grava ref', async () => {
    const { ficha, notifications, envios, enviados } = montar({ veredito: { estado: 'ruim', motivo: 'de_lado' }, app: true });
    const r = await ficha.conferir(ctx, alvo);
    const out = await r.correcoes.find((x) => x.codigo === 'pedir_foto_app')!.executar!(porteiro);
    expect(notifications.enviarParaUsuario).toHaveBeenCalledWith(
      50,
      'Residencial Sol: foto nova para o reconhecimento facial',
      'A portaria pediu uma foto nova: o rosto está de lado. Abra o app > Perfil > Editar e troque a foto, de frente e com boa luz.',
      { type: 'foto_refazer' },
    );
    const [tipo, alvoEnvio, ctxEnvio, , ref] = envios.enviar.mock.calls[0];
    expect(tipo).toBe('foto_nova');
    expect(alvoEnvio).toEqual({ tipo: 'morador', id: 812 });
    expect(ctxEnvio.quem).toEqual(porteiro);
    expect(ref).toBe(refFoto('moradores/ana.jpg'));
    expect(enviados[0]).toMatchObject({ resultado: 'enviado', ref: refFoto('moradores/ana.jpg'), motivo: 'de_lado', idUser: 50 });
    expect(out).toEqual({ ok: true, texto: 'Pedido enviado ao celular de Ana. Quando Ana trocar a foto no app, o rosto vai ao facial sozinho.' });
  });

  it('pedir_foto_app sem aparelho na hora → sem_aparelho', async () => {
    const { ficha, notifications, enviados } = montar({ veredito: { estado: 'ruim', motivo: 'escuro' }, app: true });
    notifications.enviarParaUsuario.mockResolvedValue({ aparelhos: 0, entregues: 0 });
    const r = await ficha.conferir(ctx, alvo);
    const out = await r.correcoes.find((x) => x.codigo === 'pedir_foto_app')!.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(enviados[0].resultado).toBe('sem_aparelho');
  });

  it('foto pedida e mesma foto → foto_pedida alerta e sem pedir de novo em 24 h', async () => {
    const { ficha } = montar({
      veredito: { estado: 'ruim', motivo: 'de_lado' }, app: true,
      fotoPedidaRef: refFoto('moradores/ana.jpg'), teto: { foto_nova: new Date('2026-12-16T13:30:00Z') },
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'foto_pedida')).toMatchObject({ estado: 'alerta', texto: 'Foto nova pedida pelo app em 15/12 às 10:30; ainda não chegou.' });
    expect(r.achados).toContain('Já pedimos uma foto nova a Ana pelo app; a foto ainda não foi trocada.');
    expect(codigos(r)).not.toContain('pedir_foto_app');
    expect(codigos(r)).toContain('foto_no_balcao');
  });

  it('pedido de mais de 24 h com a mesma foto → oferece pedir de novo', async () => {
    const { ficha } = montar({ veredito: { estado: 'ruim', motivo: 'de_lado' }, app: true, fotoPedidaRef: refFoto('moradores/ana.jpg') });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.correcoes.find((x) => x.codigo === 'pedir_foto_app')!.titulo).toBe('Pedir de novo a foto nova a Ana');
  });

  it('foto trocada depois do pedido → estado some', async () => {
    const { ficha } = montar({ veredito: { estado: 'ruim', motivo: 'escuro' }, app: true, fotoPedidaRef: refFoto('moradores/velha.jpg') });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.verificacoes.find((x) => x.codigo === 'foto_pedida')).toBeUndefined();
    expect(r.correcoes.find((x) => x.codigo === 'pedir_foto_app')!.titulo).toBe('Pedir foto nova a Ana pelo app');
  });

  it('foto trocada entre a verificação e o clique → não pede', async () => {
    const { ficha, prisma, notifications } = montar({ veredito: { estado: 'ruim', motivo: 'escuro' }, app: true });
    const r = await ficha.conferir(ctx, alvo);
    prisma.moradores.findFirst.mockResolvedValue({ ...moradorBase(), foto_pessoa: 'moradores/nova.jpg' });
    const out = await r.correcoes.find((x) => x.codigo === 'pedir_foto_app')!.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(notifications.enviarParaUsuario).not.toHaveBeenCalled();
  });

  it('sem consentimento → nem foto, nem pedir_foto_app', async () => {
    const { ficha, fotos } = montar({ ...pendente, veredito: { estado: 'ruim', motivo: 'de_lado' }, app: true });
    const r = await ficha.conferir(ctx, alvo);
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(codigos(r)).not.toContain('pedir_foto_app');
  });

  it('menor com termo → sem pedir_foto_app', async () => {
    const { ficha } = montar({
      morador: { ...moradorBase(), data_nascimento: new Date('2015-01-01'), extra2: MARCA_TERMO_RESPONSAVEL },
      veredito: { estado: 'ruim', motivo: 'de_lado' }, app: true,
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'idade').estado).toBe('ok');
    expect(codigos(r)).toContain('foto_no_balcao');
    expect(codigos(r)).not.toContain('pedir_foto_app');
  });

  it('pendente com app → lembrar_biometria', async () => {
    const { ficha, notifications, envios } = montar({ ...pendente, app: true });
    const r = await ficha.conferir(ctx, alvo);
    const c = r.correcoes.find((x) => x.codigo === 'lembrar_biometria')!;
    expect(c).toMatchObject({ autonomia: 'confirmar', titulo: 'Lembrar Ana de responder sobre a biometria no app' });
    expect(c.soSindico).toBeFalsy();
    const out = await c.executar!(porteiro);
    expect(envios.enviar.mock.calls[0][0]).toBe('lembrete_biometria');
    expect(envios.enviar.mock.calls[0][1]).toEqual({ tipo: 'morador', id: 812 });
    expect(notifications.enviarParaUsuario).toHaveBeenCalledWith(
      50, 'Residencial Sol: reconhecimento facial',
      'Abra o app para responder se autoriza o reconhecimento facial na portaria. Você pode aceitar ou recusar; a entrada por PIN e pela portaria continua.',
      { type: 'biometria_lembrete' },
    );
    expect(out.ok).toBe(true);
  });

  it('lembrete: situação mudou na hora do clique → não envia', async () => {
    const { ficha, consentimentos, notifications } = montar({ ...pendente, app: true });
    const r = await ficha.conferir(ctx, alvo);
    consentimentos.situacaoBiometria.mockResolvedValue({ precisaAceitar: false, respondida: true, aceita: false, revogadaPeloOperador: false });
    const out = await r.correcoes.find((x) => x.codigo === 'lembrar_biometria')!.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(notifications.enviarParaUsuario).not.toHaveBeenCalled();
  });

  it('app que não vai perguntar (privacidade em dia) ou resposta já dada → sem lembrete', async () => {
    const naoPergunta = await montar({ ...pendente, app: true, situacao: { precisaAceitar: false, respondida: false, aceita: false, revogadaPeloOperador: false } }).ficha.conferir(ctx, alvo);
    expect(codigos(naoPergunta)).not.toContain('lembrar_biometria');
    const respondida = await montar({ ...pendente, app: true, situacao: { precisaAceitar: true, respondida: true, aceita: false, revogadaPeloOperador: false } }).ficha.conferir(ctx, alvo);
    expect(codigos(respondida)).not.toContain('lembrar_biometria');
  });

  it('recusou → sem lembrete e achado aponta Configurações > Reconhecimento facial', async () => {
    const { ficha } = montar({ autorizou: false, ultimosConsentimentos: [{ id_user: 50, aceito: 0 }], app: true });
    const r = await ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
    expect(r.achados[0]).toBe('Ana recusou a biometria no app. Só Ana pode mudar isso, no app atualizado, em Configurações > Reconhecimento facial (se a opção não aparecer, o app dele ainda não foi atualizado: chame um atendente).');
  });

  it('lembrar_biometria não é soSindico (porteiro confirma pelo motor)', async () => {
    const { ficha, notifications } = montar({ ...pendente, app: true });
    const motor = new DiagnosticoService(
      { diagnostico_Execucoes: { create: jest.fn(async ({ data }: any) => data), updateMany: jest.fn(async () => ({ count: 1 })) } } as any,
      { registrar: jest.fn(async () => undefined) } as any,
    );
    motor.registrar(ficha);
    const ctxPorteiro: ContextoFicha = { idCondominio: 1, quem: porteiro, idConversa: 9 };
    const ex = await motor.executar('pessoa', ctxPorteiro, alvo);
    const id = ex.correcoes.find((c) => c.codigo === 'lembrar_biometria')!.id;
    const r = await motor.corrigir(id, ctxPorteiro);
    expect(r.ok).toBe(true);
    expect(notifications.enviarParaUsuario).toHaveBeenCalledTimes(1);
  });

  it('revogado pelo operador → sem lembrete', async () => {
    const { ficha, consentimentos } = montar({
      morador: { ...moradorBase(), face_sync_status: 'revoked', face_sync_error: 'revogado_pelo_operador' }, app: true,
    });
    const r = await ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
    expect(consentimentos.situacaoBiometria).not.toHaveBeenCalled();
    expect(r.achados[0]).toContain('no app atualizado, em Configurações > Reconhecimento facial');
  });

  it('pendente revogado pelo operador em outro cadastro → sem lembrete', async () => {
    const r = await montar({ ...pendente, app: true, situacao: { precisaAceitar: true, respondida: false, aceita: false, revogadaPeloOperador: true } }).ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
  });

  it('sem aparelho → sem lembrete e achado de entrar no app', async () => {
    const { ficha } = montar({ ...pendente, app: false });
    const r = await ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
    expect(r.achados[0]).toBe('Ana ainda não entrou no app; sem isso não responde sobre a biometria.');
  });

  it('consulta "recusou × aguardando" falha → sem lembrete', async () => {
    const { ficha, prisma } = montar({ ...pendente, app: true });
    prisma.consentimentos.findMany.mockRejectedValue(new Error('x'));
    const r = await ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
  });

  it('recusa em versão antiga na hora do clique → executar recusa sem enviar', async () => {
    const { ficha, prisma, notifications } = montar({ ...pendente, app: true });
    const r = await ficha.conferir(ctx, alvo);
    const c = r.correcoes.find((x) => x.codigo === 'lembrar_biometria')!;
    prisma.consentimentos.findMany.mockResolvedValue([{ id_user: 50, aceito: 0 }]);
    const out = await c.executar!(porteiro);
    expect(out.ok).toBe(false);
    expect(out.texto).toContain('recusou');
    expect(notifications.enviarParaUsuario).not.toHaveBeenCalled();
  });

  it('lembrete no teto de 7 dias não é oferecido', async () => {
    const { ficha } = montar({ ...pendente, app: true, teto: { lembrete_biometria: new Date('2026-12-20T15:00:00Z') } });
    const r = await ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
    expect(v(r, 'consentimento').texto).toContain('dá para mandar de novo em 20/12 às 12:00');
  });

  it('menor sem termo pendente → sem lembrete', async () => {
    const r = await montar({ ...pendente, app: true, morador: { ...moradorBase(), data_nascimento: new Date('2015-01-01') } }).ficha.conferir(ctx, alvo);
    expect(codigos(r)).not.toContain('lembrar_biometria');
  });
});

describe('FichaPessoa (visitante, pessoa e prestador)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => {
    jest.useRealTimers();
    delete process.env['PESSOAS_MIGRATION_ENABLED'];
  });

  it('visitante em dia: verificações na ordem, tudo ok, procura só no condomínio', async () => {
    const { ficha, prisma } = montar({ visitante: visitanteBase() });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(r.verificacoes.map((x) => x.codigo)).toEqual([
      'cadastro', 'bloqueado', 'visita', 'consentimento', 'foto', 'gravacao', 'aparelhos', 'tentativas',
    ]);
    expect(r.verificacoes.every((x) => x.estado === 'ok')).toBe(true);
    expect(r.rotulo).toBe('Bruno Lima — B 12');
    expect(prisma.visitantes.findFirst.mock.calls[0][0].where).toEqual({ id: 70, id_condominio: 1 });
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('visitante não achado em Visitantes mas existe em Pessoas (mesmo id e condomínio): diagnostica como pessoa', async () => {
    const { ficha, prisma } = montar({ pessoa: pessoaBase() });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 2000001 });
    expect(r.alvo).toEqual({ tipo: 'pessoa', id: 2000001 });
    expect(r.rotulo).toMatch(/Carla Dias/);
    expect(v(r, 'cadastro').estado).toBe('ok');
    expect(prisma.visitantes.findFirst.mock.calls[0][0].where).toEqual({ id: 2000001, id_condominio: 1 });
    expect(prisma.pessoas.findFirst.mock.calls[0][0].where).toEqual({ id: 2000001, id_condominio: 1 });
  });

  it('prestador não achado em Prestadores_servico mas existe em Pessoas: diagnostica como pessoa', async () => {
    const { ficha } = montar({ pessoa: pessoaBase() });
    const r = await ficha.conferir(ctx, { tipo: 'prestador', id: 2000001 });
    expect(r.alvo).toEqual({ tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'cadastro').estado).toBe('ok');
  });

  it('visitante que existe em Visitantes segue como visitante (sem alvo trocado, sem consultar Pessoas)', async () => {
    const { ficha, prisma } = montar({ visitante: visitanteBase(), pessoa: pessoaBase() });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(r.alvo).toBeUndefined();
    expect(prisma.pessoas.findFirst).not.toHaveBeenCalled();
  });

  it('visitante não achado em nenhuma das duas: continua "Não achei esse visitante"', async () => {
    const { ficha } = montar({});
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 999 });
    expect(r.alvo).toBeUndefined();
    expect(r.achados[0]).toMatch(/Não achei esse visitante/);
  });

  it('visita vencida (visitante): achado + renovar_visita, sem regravar e sem avaliar a foto', async () => {
    const { ficha, fotos } = montar({
      visitante: { ...visitanteBase(), data_hora_inicio: emDias(-3), data_hora_termino: emDias(-2), face_sync_status: 'pending' },
    });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(v(r, 'visita').estado).toBe('problema');
    expect(r.achados[0]).toMatch(/A visita de Bruno venceu em 14\/12/);
    expect(r.correcoes.find((c) => c.codigo === 'renovar_visita')).toMatchObject({ autonomia: 'guia', roteiroId: 'nova-visita-visitante' });
    expect(codigos(r)).not.toContain('regravar_rosto');
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('visita vencida (pessoa): renovar_visita; prestador usa o roteiro de prestador', async () => {
    const vencida = visitaBase({ data_hora_inicio: emDias(-3), data_hora_termino: emDias(-2) });
    const { ficha } = montar({ pessoa: pessoaBase([vencida], { tipo_pessoa: 'prestador', face_sync_status: 'pending' }) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'visita').texto).toMatch(/A última visita venceu em 14\/12/);
    expect(r.correcoes.find((c) => c.codigo === 'renovar_visita')!.roteiroId).toBe('nova-visita-prestador');
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('visita sem término conta como vencida', async () => {
    const { ficha } = montar({ pessoa: pessoaBase([visitaBase({ data_hora_termino: null })]) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'visita').texto).toMatch(/sem término/);
    expect(codigos(r)).toContain('renovar_visita');
  });

  it('visita com saída registrada: problema e renovar_visita', async () => {
    const { ficha } = montar({ pessoa: pessoaBase([visitaBase({ data_entrada: emDias(-0.1), data_saida: emDias(-0.05), liberado: 0 })]) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'visita').texto).toMatch(/saída registrada/);
    expect(codigos(r)).toContain('renovar_visita');
  });

  it('visita que ainda vai começar não é vencida: sem renovar', async () => {
    const { ficha } = montar({ pessoa: pessoaBase([visitaBase({ data_hora_inicio: emDias(2), data_hora_termino: emDias(3) })]) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'visita').texto).toMatch(/só começa em 18\/12/);
    expect(codigos(r)).not.toContain('renovar_visita');
  });

  it('pessoa bloqueada: achado do síndico e nenhuma correção além de escalar', async () => {
    const { ficha, fotos } = montar({ pessoa: pessoaBase([visitaBase()], { bloqueado: 1, face_sync_status: 'pending' }) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'bloqueado').estado).toBe('problema');
    expect(r.achados[0]).toBe('Carla está bloqueado no condomínio; só o síndico desbloqueia.');
    expect(codigos(r)).toEqual(['escalar']);
    expect(r.correcoes.some((c) => /desbloq/i.test(c.codigo + c.titulo))).toBe(false);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('visitante e prestador bloqueados: sem correção de desbloqueio', async () => {
    const a = montar({ visitante: { ...visitanteBase(), bloqueado: 1 } });
    const ra = await a.ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(codigos(ra)).toEqual(['escalar']);
    expect(ra.achados[0]).toMatch(/está bloqueado no condomínio; só o síndico desbloqueia/);
    const b = montar({ prestador: prestadorBase({ bloqueado: 1 }) });
    const rb = await b.ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(codigos(rb)).toEqual(['escalar']);
    expect(v(rb, 'bloqueado').estado).toBe('problema');
  });

  it('pessoa com visita ativa e gravação pendente: regravar chama syncPessoa', async () => {
    const { ficha, facial } = montar({ pessoa: pessoaBase([visitaBase()], { face_sync_status: 'pending' }) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'visita').estado).toBe('ok');
    expect(facial.vagasVigentesComPrazoRemoto).toHaveBeenCalled();
    const out = await r.correcoes.find((c) => c.codigo === 'regravar_rosto')!.executar!(ia);
    expect(facial.avaliarFotoAoSalvar).toHaveBeenCalledWith('pessoa', 2000001);
    expect(facial.syncPessoa).toHaveBeenCalledWith(2000001);
    expect(out.ok).toBe(true);
  });

  it('syncPessoa devolve inactive/revoked: frase sem dizer que regravou', async () => {
    const { ficha, facial } = montar({ pessoa: pessoaBase([visitaBase()], { face_sync_status: 'pending' }) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    const reg = r.correcoes.find((c) => c.codigo === 'regravar_rosto')!;
    facial.syncPessoa.mockResolvedValueOnce({ ok: true, syncState: 'inactive' });
    expect((await reg.executar!(ia)).ok).toBe(false);
    facial.syncPessoa.mockResolvedValueOnce({ ok: true, syncState: 'revoked' });
    expect((await reg.executar!(ia)).texto).toMatch(/não deve ter rosto/);
  });

  it('prestador fora do dia: achado do dia, sem regravar', async () => {
    const { ficha } = montar({ prestador: prestadorBase({ dias_semana: 'seg,sex', face_sync_status: 'pending' }) });
    const r = await ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(r.verificacoes.map((x) => x.codigo)).toEqual([
      'cadastro', 'bloqueado', 'prestador_dias', 'consentimento', 'foto', 'gravacao', 'aparelhos', 'tentativas',
    ]);
    expect(v(r, 'prestador_dias').estado).toBe('problema');
    expect(r.achados[0]).toBe('Hoje não é dia de acesso de Diego (dias permitidos: seg, sex).');
    // Prestadores_servico é a tela Funcionários: os dias mudam no editar-funcionario.
    expect(codigos(r)).toEqual(['ajustar_dias', 'escalar']);
    expect(r.correcoes[0]).toMatchObject({ autonomia: 'guia', roteiroId: 'editar-funcionario' });
  });

  it('funcionário (Prestadores_servico) com término vencido: achado + escalar (a tela não muda a validade)', async () => {
    const { ficha } = montar({ prestador: prestadorBase({ data_hora_termino: emDias(-1) }) });
    const r = await ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(v(r, 'prestador_dias').texto).toMatch(/venceu em 15\/12/);
    expect(r.achados[0]).toMatch(/a validade não muda pela tela Funcionários, chame um atendente/);
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('regra do sync que lança vira nao_verificado (visita e dias de acesso)', async () => {
    const a = montar({ visitante: { ...visitanteBase(), face_sync_status: 'pending' } });
    a.facial.autorizacaoVisitanteAgora = () => { throw new Error('x'); };
    const ra = await a.ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(v(ra, 'visita').estado).toBe('nao_verificado');
    expect(codigos(ra)).toEqual(['escalar']);
    const b = montar({ prestador: prestadorBase({ face_sync_status: 'pending' }) });
    b.facial.prestadorNoDiaAutorizado = () => { throw new Error('x'); };
    const rb = await b.ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(v(rb, 'prestador_dias').estado).toBe('nao_verificado');
    expect(codigos(rb)).toEqual(['escalar']);
  });

  it('prestador no dia com gravação pendente: regravar chama syncPrestadorServico', async () => {
    const { ficha, facial } = montar({ prestador: prestadorBase({ face_sync_status: 'pending' }) });
    const r = await ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(v(r, 'prestador_dias').estado).toBe('ok');
    await r.correcoes.find((c) => c.codigo === 'regravar_rosto')!.executar!(ia);
    expect(facial.avaliarFotoAoSalvar).toHaveBeenCalledWith('prestador', 40);
    expect(facial.syncPrestadorServico).toHaveBeenCalledWith(40);
  });

  it('terceiro sem declaração: não avalia a foto, sem regravar, achado diz que PIN e portaria continuam', async () => {
    const { ficha, fotos, terceiros } = montar({ visitante: { ...visitanteBase(), face_sync_status: 'pending' }, terceiroAutorizou: false });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(terceiros.autorizouBiometria).toHaveBeenCalledWith({ idCondominio: 1, tipoPessoa: 'visitante', idPessoa: 70, doc: '999' });
    expect(v(r, 'consentimento').texto).toBe('Falta a declaração de consentimento da biometria no cadastro.');
    expect(r.achados[0]).toMatch(/PIN, interfone ou portaria continua/);
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('terceiro com declaração sem maioridade: frase da maioridade', async () => {
    const { ficha } = montar({
      prestador: prestadorBase(),
      terceiroAutorizou: false,
      terceiroConsulta: { declarado: true, biometria: true, maiorIdade: false },
    });
    const r = await ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(v(r, 'consentimento').texto).toMatch(/não confirma que é maior de idade/);
  });

  it('foto_no_balcao: visitante editar-visitante; visita de prestador editar-prestador; Prestadores_servico foto de funcionário', async () => {
    const a = montar({ visitante: visitanteBase(), veredito: { estado: 'ruim', motivo: 'escuro' } });
    const ra = await a.ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(ra.correcoes.find((c) => c.codigo === 'foto_no_balcao')!.roteiroId).toBe('editar-visitante');
    const c = montar({ pessoa: pessoaBase([visitaBase()], { tipo_pessoa: 'prestador' }), veredito: { estado: 'ruim', motivo: 'escuro' } });
    const rc = await c.ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(rc.correcoes.find((x) => x.codigo === 'foto_no_balcao')!.roteiroId).toBe('editar-prestador');
    const b = montar({ prestador: prestadorBase(), veredito: { estado: 'sem_foto' } });
    const rb = await b.ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(rb.correcoes.find((x) => x.codigo === 'foto_no_balcao')!.roteiroId).toBe('cadastrar-foto-facial-funcionario');
  });

  it('pessoa só com foto de registro do interfone: vale como sem foto, sem chamar o Rekognition', async () => {
    const { ficha, fotos } = montar({ pessoa: pessoaBase([visitaBase()], { foto_pessoa: 'visitantes/registro/x.jpg', face_sync_status: null }) });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(fotos.avaliar).not.toHaveBeenCalled();
    expect(v(r, 'foto').texto).toMatch(/só de registro/);
    expect(codigos(r)).toEqual(['foto_no_balcao', 'escalar']);
  });

  it('histórico do terceiro pela coluna tipada, só motivo e horário (sem nome)', async () => {
    const { ficha, prisma } = montar({
      pessoa: pessoaBase(),
      historico: [{ evento: 'negado', nome_pessoa: 'Carla Dias (Sem visita/autorização ativa)', timestamp: minutosAtras(30) }],
    });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    const q = prisma.acessos_Facial.findMany.mock.calls.map((c: any[]) => c[0]).find((x: any) => x.where.id_pessoa_ref);
    expect(q.where).toMatchObject({ id_condominio: 1, id_pessoa_ref: 2000001 });
    const t = v(r, 'tentativas').texto;
    expect(t).toMatch(/1 negada \(última às 11:30: Sem visita\/autorização ativa\)/);
    expect(t).not.toMatch(/Carla Dias/);
  });

  it('visitante legado com a migração de Pessoas ligada: não oferece regravar (o id seria lido como visita)', async () => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
    const { ficha } = montar({ visitante: { ...visitanteBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(codigos(r)).not.toContain('regravar_rosto');
  });

  it('visitante legado sem a migração: regravar chama syncVisitante', async () => {
    const { ficha, facial } = montar({ visitante: { ...visitanteBase(), face_sync_status: 'pending' } });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    await r.correcoes.find((c) => c.codigo === 'regravar_rosto')!.executar!(ia);
    expect(facial.avaliarFotoAoSalvar).toHaveBeenCalledWith('visitante', 70);
    expect(facial.syncVisitante).toHaveBeenCalledWith(70);
  });

  it('terceiro de outro condomínio: só cadastro com problema', async () => {
    const { ficha } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'prestador', id: 40 });
    expect(v(r, 'cadastro').estado).toBe('problema');
    expect(codigos(r)).toEqual(['escalar']);
  });
});

describe('FichaPessoa — rosto duplicado ou trocado (Entrega C)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  const cadastro = (tipo: string, id: number, nome: string, extra: any = {}) => ({
    tipo, id, nome, nascimento: null, idUser: null, bloco: null, apartamento: null,
    tipoTexto: tipo === 'morador' ? 'morador' : 'visitante', ...extra,
  });
  const ana = cadastro('morador', 812, 'Ana Souza', { bloco: 'A', apartamento: '204', idUser: 50 });
  const carla = cadastro('pessoa', 2000001, 'Carla Dias');
  const duplicado = (id: number, a: any, b: any, semelhanca = 97.81) =>
    ({ id, tipo: 'duplicado', a, b, semelhanca, criadoEm: new Date('2026-12-15T03:00:00Z') });
  const base = ['cadastro', 'idade', 'consentimento', 'foto', 'gravacao', 'aparelhos', 'tentativas'];
  const descartar = (r: ResultadoFicha, base: string) => r.correcoes.filter((c) => c.codigo.split(':')[0] === base);

  it('com achado duplicado: verificação rosto_duplicado em "alerta" com o outro nome e a semelhança, e correção descartar_duplicado "confirmar"', async () => {
    const { ficha, colecao } = montar({ achados: [duplicado(31, ana, carla)] });
    const r = await ficha.conferir(ctx, alvo);
    expect(colecao.achadosValidos).toHaveBeenCalledWith(1, { tipo: 'morador', id: 812 });
    expect(v(r, 'rosto_duplicado')).toMatchObject({
      estado: 'alerta',
      texto: 'O rosto deste cadastro é 97% parecido com o de Carla Dias (visitante). Pode ser a mesma pessoa com dois cadastros ' +
        'ou a foto errada num deles. Compare as duas fichas antes de mudar qualquer coisa; nada foi bloqueado nem juntado. ' +
        'Para comparar: em Moradores, busque "Ana Souza"; em Visitantes, busque "Carla Dias".',
    });
    const [c] = descartar(r, 'descartar_duplicado');
    expect(c).toMatchObject({ titulo: 'Não é a mesma pessoa (tirar o aviso)', autonomia: 'confirmar' });
    // O atendente continua por último.
    expect(codigos(r)[codigos(r).length - 1]).toBe('escalar');
  });

  it('o alvo é o "b" do achado: o texto fala do "a" (morador com nome e unidade)', async () => {
    const { ficha } = montar({ pessoa: pessoaBase(), achados: [duplicado(32, ana, carla, 99)] });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'rosto_duplicado').texto).toContain('99% parecido com o de Ana Souza — A-204 (morador).');
  });

  it('executar descartar_duplicado chama descartarAchado(idCondominio, id)', async () => {
    const { ficha, colecao } = montar({ achados: [duplicado(31, ana, carla)] });
    const r = await ficha.conferir(ctx, alvo);
    const out = await descartar(r, 'descartar_duplicado')[0].executar!(ia);
    expect(colecao.descartarAchado).toHaveBeenCalledWith(1, 31);
    expect(out).toEqual({ ok: true, texto: 'Aviso tirado. Ele volta se uma das fotos mudar.' });
  });

  it('dois achados duplicados: uma verificação e uma correção por achado, com códigos diferentes', async () => {
    const bia = cadastro('pessoa', 2000002, 'Bia Reis');
    const { ficha, colecao } = montar({ achados: [duplicado(31, ana, carla), duplicado(35, bia, ana)] });
    const r = await ficha.conferir(ctx, alvo);
    expect(r.verificacoes.filter((x) => x.codigo === 'rosto_duplicado').map((x) => x.texto)).toEqual([
      expect.stringContaining('com o de Carla Dias (visitante)'),
      expect.stringContaining('com o de Bia Reis (visitante)'),
    ]);
    const cs = descartar(r, 'descartar_duplicado');
    expect(new Set(cs.map((c) => c.codigo)).size).toBe(2);
    // Com mais de um, o botão diz de quem é.
    expect(cs.map((c) => c.titulo)).toEqual([
      'Não é a mesma pessoa que Carla Dias (tirar o aviso)',
      'Não é a mesma pessoa que Bia Reis (tirar o aviso)',
    ]);
    await cs[1].executar!(ia);
    expect(colecao.descartarAchado).toHaveBeenCalledWith(1, 35);
  });

  it('com achado trocado: verificação rosto_trocado em "alerta" e correção descartar_trocado "confirmar"', async () => {
    const { ficha, colecao } = montar({
      pessoa: pessoaBase(),
      achados: [{ id: 40, tipo: 'trocado', a: carla, b: null, semelhanca: 41.9, criadoEm: new Date('2026-12-15T03:00:00Z') }],
    });
    const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
    expect(v(r, 'rosto_trocado')).toMatchObject({
      estado: 'alerta',
      texto: 'A foto do cadastro não parece ser da mesma pessoa da foto aprovada no interfone. Pode ser a foto de outra pessoa no cadastro.',
    });
    const [c] = descartar(r, 'descartar_trocado');
    expect(c).toMatchObject({ titulo: 'A foto está certa (tirar o aviso)', autonomia: 'confirmar' });
    await c.executar!(ia);
    expect(colecao.descartarAchado).toHaveBeenCalledWith(1, 40);
  });

  it('m2: trocado abaixo do limiar (a Amazon devolve 0) não mostra percentual — nunca "0% parecida"', async () => {
    for (const semelhanca of [0, 41.9, 89.99]) {
      const { ficha } = montar({
        pessoa: pessoaBase(),
        achados: [{ id: 40, tipo: 'trocado', a: carla, b: null, semelhanca, criadoEm: new Date('2026-12-15T03:00:00Z') }],
      });
      const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
      expect(v(r, 'rosto_trocado').texto).toContain('não parece ser da mesma pessoa');
      expect(v(r, 'rosto_trocado').texto).not.toMatch(/\d\s*%/);
    }
  });

  it('T6 Minor 1: leitura da coleção falhando com a varredura desligada (coleção fora de uso) → nenhuma verificação rosto_*', async () => {
    for (const cond of [{ nome: 'Residencial Sol', saude_varredura: 0 }, new Error('banco fora')]) {
      const { ficha, prisma } = montar({ achados: new Error('banco fora') });
      prisma.condominios.findUnique.mockImplementation(async () => {
        if (cond instanceof Error) throw cond;
        return cond;
      });
      const r = await ficha.conferir(ctx, alvo);
      expect(r.verificacoes.map((x) => x.codigo)).toEqual(base);
    }
    // Ligada: continua avisando que não deu para conferir.
    const { ficha, prisma } = montar({ achados: new Error('banco fora') });
    prisma.condominios.findUnique.mockImplementation(async () => ({ nome: 'Residencial Sol', saude_varredura: 1 }));
    expect(v(await ficha.conferir(ctx, alvo), 'rosto_duplicado').estado).toBe('nao_verificado');
  });

  it('sem achado ou sem colecao: nenhuma verificação rosto_* (ficha igual à de hoje)', async () => {
    for (const o of [{ achados: [] }, {}]) {
      const { ficha } = montar(o);
      const r = await ficha.conferir(ctx, alvo);
      expect(r.verificacoes.map((x) => x.codigo)).toEqual(base);
      expect(codigos(r)).toEqual(['escalar']);
    }
  });

  it('achadosValidos lançando: rosto_duplicado "nao_verificado", sem correção de descartar', async () => {
    const { ficha } = montar({ achados: new Error('banco fora') });
    const r = await ficha.conferir(ctx, alvo);
    expect(v(r, 'rosto_duplicado').estado).toBe('nao_verificado');
    expect(r.correcoes.some((c) => c.codigo.startsWith('descartar_'))).toBe(false);
  });

  it('o texto da ficha nunca leva o documento', async () => {
    const comDoc = { ...carla, doc: '12345678900' };
    const { ficha } = montar({ achados: [duplicado(31, ana, comDoc)] });
    const r = await ficha.conferir(ctx, alvo);
    expect(JSON.stringify({ ...r, correcoes: r.correcoes.map(({ executar: _e, ...c }) => c) })).not.toContain('12345678900');
  });

  describe('17/12: "Tirar a foto de <nome>" quando é a mesma pessoa', () => {
    const tirar = (r: ResultadoFicha) => r.correcoes.filter((c) => c.codigo.split(':')[0] === 'tirar_foto');
    const semExecutar = (cs: ResultadoFicha['correcoes']) => cs.map(({ executar: _e, ...c }) => c);
    const porteiro: QuemAge = { tipo: 'porteiro', id: 7, nome: 'Zé' };
    afterEach(() => delete process.env['PESSOAS_MIGRATION_ENABLED']);

    it('oferece uma correção "confirmar" (porteiro e síndico) para cada um dos dois cadastros, com o texto da confirmação', async () => {
      const { ficha } = montar({ achados: [duplicado(31, ana, carla)] });
      const r = await ficha.conferir(ctx, alvo);
      expect(semExecutar(tirar(r))).toEqual([
        {
          codigo: 'tirar_foto:31:morador:812', titulo: 'Tirar a foto de Ana Souza — A-204', autonomia: 'confirmar',
          confirmacao: 'A foto de Ana Souza sai do cadastro e o rosto sai dos faciais. O cadastro continua, mas sem entrar pelo ' +
            'rosto (nem para sair, se já estiver dentro). A foto não volta.',
        },
        {
          codigo: 'tirar_foto:31:pessoa:2000001', titulo: 'Tirar a foto de Carla Dias', autonomia: 'confirmar',
          confirmacao: 'A foto de Carla Dias sai do cadastro e o rosto sai dos faciais. O cadastro continua, mas sem entrar pelo ' +
            'rosto (nem para sair, se já estiver dentro). A foto não volta.',
        },
      ]);
      // Tirar o aviso, as duas fotos e o atendente por último.
      expect(codigos(r).slice(-4)).toEqual(['descartar_duplicado:31', 'tirar_foto:31:morador:812', 'tirar_foto:31:pessoa:2000001', 'escalar']);
    });

    it('M3: morador com a conta também em outro condomínio (ou sem como conferir) não promete "a foto não volta"', async () => {
      for (const contaEmOutroCondominio of [true, new Error('banco fora')]) {
        const { ficha } = montar({ achados: [duplicado(31, ana, carla)], contaEmOutroCondominio });
        const r = await ficha.conferir(ctx, alvo);
        const [daAna, daCarla] = tirar(r);
        expect(daAna.confirmacao).toBe('A foto de Ana Souza sai do cadastro e o rosto sai dos faciais. O cadastro continua, mas sem ' +
          'entrar pelo rosto (nem para sair, se já estiver dentro). A foto sai deste condomínio.');
        expect(daCarla.confirmacao).toMatch(/A foto não volta\.$/);
      }
    });

    it('executar chama tirarFotoDoAchado(idCondominio, achado, cadastro escolhido, quem clicou) e devolve o resultado', async () => {
      const { ficha, colecao } = montar({ achados: [duplicado(31, ana, carla)] });
      const r = await ficha.conferir({ ...ctx, quem: porteiro }, alvo);
      const out = await tirar(r)[1].executar!(porteiro);
      expect(colecao.tirarFotoDoAchado).toHaveBeenCalledWith(1, 31, { tipo: 'pessoa', id: 2000001 }, porteiro);
      expect(out).toEqual({ ok: true, texto: 'Foto tirada.' });
      await tirar(r)[0].executar!(porteiro);
      expect(colecao.tirarFotoDoAchado).toHaveBeenLastCalledWith(1, 31, { tipo: 'morador', id: 812 }, porteiro);
    });

    it('o caminho das fichas no console segue o tipo: prestador (Pessoa) em Prestadores, funcionário em Funcionários', async () => {
      const prestadorPessoa = cadastro('pessoa', 2000003, 'Davi Lima', { tipoTexto: 'prestador' });
      const funcionario = cadastro('prestador', 40, 'Edu Melo', { tipoTexto: 'prestador' });
      const { ficha } = montar({ achados: [duplicado(31, ana, prestadorPessoa), duplicado(32, funcionario, ana)] });
      const r = await ficha.conferir(ctx, alvo);
      const textos = r.verificacoes.filter((x) => x.codigo === 'rosto_duplicado').map((x) => x.texto);
      expect(textos[0]).toContain('Para comparar: em Moradores, busque "Ana Souza"; em Prestadores, busque "Davi Lima".');
      expect(textos[1]).toContain('Para comparar: em Moradores, busque "Ana Souza"; em Funcionários, busque "Edu Melo".');
      expect(tirar(r).map((c) => c.codigo)).toEqual(['tirar_foto:31:morador:812', 'tirar_foto:31:pessoa:2000003', 'tirar_foto:32:prestador:40']);
    });

    it('visitante da tabela antiga com a migração de Pessoas ligada: sem "tirar a foto" para ele (o sync leria o id como visita)', async () => {
      const legado = cadastro('visitante', 70, 'Carla Dias');
      process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
      const ligada = await montar({ achados: [duplicado(31, ana, legado)] }).ficha.conferir(ctx, alvo);
      expect(tirar(ligada).map((c) => c.codigo)).toEqual(['tirar_foto:31:morador:812']);
      delete process.env['PESSOAS_MIGRATION_ENABLED'];
      const desligada = await montar({ achados: [duplicado(31, ana, legado)] }).ficha.conferir(ctx, alvo);
      expect(tirar(desligada).map((c) => c.codigo)).toEqual(['tirar_foto:31:morador:812', 'tirar_foto:31:visitante:70']);
    });

    it('trocado não oferece "tirar a foto" (só o duplicado)', async () => {
      const { ficha } = montar({
        pessoa: pessoaBase(),
        achados: [{ id: 40, tipo: 'trocado', a: carla, b: null, semelhanca: 41.9, criadoEm: new Date('2026-12-15T03:00:00Z') }],
      });
      const r = await ficha.conferir(ctx, { tipo: 'pessoa', id: 2000001 });
      expect(tirar(r)).toEqual([]);
    });

    it('dois achados: um botão por cadastro (o do próprio alvo aparece uma vez só), com o achado no código', async () => {
      const bia = cadastro('pessoa', 2000002, 'Bia Reis');
      const { ficha } = montar({ achados: [duplicado(31, ana, carla), duplicado(35, bia, ana)] });
      const r = await ficha.conferir(ctx, alvo);
      expect(tirar(r).map((c) => c.codigo)).toEqual(['tirar_foto:31:morador:812', 'tirar_foto:31:pessoa:2000001', 'tirar_foto:35:pessoa:2000002']);
      expect(new Set(tirar(r).map((c) => c.titulo)).size).toBe(3);
    });
  });
});
