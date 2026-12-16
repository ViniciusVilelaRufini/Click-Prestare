import { Logger } from '@nestjs/common';
import { FichaPessoa, PRAZO_CONSULTA_MS } from './ficha-pessoa';
import { ContextoFicha, QuemAge, ResultadoFicha } from '../diagnostico.tipos';
import { VereditoFoto } from '../foto-qualidade.service';
import { MARCA_TERMO_RESPONSAVEL } from '../../common/idade.util';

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
  const prisma: any = {
    moradores: { findFirst: jest.fn(async () => morador) },
    apartamentos_Users: { findFirst: jest.fn(async () => ('vinculo' in o ? o.vinculo : { id_apto: 3 })) },
    consentimentos: { findMany: jest.fn(async () => o.ultimosConsentimentos ?? []) },
    acessos_Facial: { findMany: resolveOuLanca(o.desconhecidos ?? []) },
  };
  const facial: any = {
    syncMorador: jest.fn(async () => ({ ok: true, status: 'synced', face_id: 'f1' })),
    listAcessosPessoa: resolveOuLanca(o.acessos ?? []),
  };
  const consentimentos: any = { autorizouBiometria: resolveOuLanca(o.autorizou ?? true) };
  const suporte: any = { estado: jest.fn(async () => o.estado ?? estadoBase()) };
  const fotos: any = { avaliar: resolveOuLanca(o.veredito ?? { estado: 'boa' }) };
  const ficha = new FichaPessoa(prisma, facial, consentimentos, suporte, fotos);
  return { ficha, prisma, facial, consentimentos, suporte, fotos };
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

  it('alvo que ainda não é morador: não verificado (Task 6)', async () => {
    const { ficha } = montar();
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 3 });
    expect(r.verificacoes[0].estado).toBe('nao_verificado');
    expect(codigos(r)).toEqual(['escalar']);
  });
});
