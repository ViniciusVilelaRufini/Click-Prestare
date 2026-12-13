/**
 * Segurança 11/12 (auditoria seg-visitas): nenhum acesso continua valendo depois que deveria acabar.
 *  - A1: visita sem término é vencida no portão (QR/PIN e rosto).
 *  - A2: prestador de um dia perde a liberação (e o PIN) na saída; o que vale além de hoje mantém.
 *  - A3: visita OU Pessoa bloqueada: o portão nega a entrada.
 *  - A4 DESFEITO (regressões 11/12): a visita de um dia que já entrou NÃO tranca a reentrada (dois
 *    leitores de entrada, portão aberto pelo interfone). "Saiu, não entra" vale pela revogação na saída.
 *  - A5: a saída pelo leitor FACIAL também apaga o PIN quando a liberação acaba.
 *  - A7: autorização remota de prestador recorrente: a saída pelo facial não mantém a liberação.
 */
import { contextoVisita, escolherVisita, vigenteParaEntrada, visitaAtiva } from './escolha-visita.util';
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';

let FacialService: any;
const MIN = 60 * 1000;
const DIA = 24 * 60 * MIN;

function visitaBase(extra: Record<string, unknown> = {}) {
  const agora = Date.now();
  return {
    id: 5001, id_pessoa: 6001, id_condominio: 1, id_apartamento: 101,
    is_visitante: 1, is_prestador: 0, liberado: 1, bloqueado: 0,
    codigo_acesso: '654321', tag_rfid: null, dias_semana: null,
    data_hora_inicio: new Date(agora - 60 * MIN),
    data_hora_termino: new Date(Math.max(agora + 30 * MIN, intervaloHojeBrasilia(new Date(agora)).fim.getTime())),
    data_entrada: null, data_saida: null,
    auth_status: null, auth_solicitado_em: null, auth_respondido_em: null, auth_respondido_por: null,
    created_at: new Date(agora - 60 * MIN),
    pessoa: { id: 6001, nome: 'QA Seg', bloqueado: 0 },
    ...extra,
  };
}

describe('escolha-visita — regras do portão (segurança 11/12)', () => {
  const ctx = () => contextoVisita(Date.now());

  it('A1: sem término não libera entrada nem fica no terminal', () => {
    const v = visitaBase({ data_hora_termino: null });
    expect(vigenteParaEntrada(v, ctx())).toBe(false);
    expect(visitaAtiva(v, ctx())).toBe(false);
  });

  it('A1: sem término mas DENTRO: segue ativa (precisa sair)', () => {
    const v = visitaBase({ data_hora_termino: null, data_entrada: new Date(Date.now() - 10 * MIN) });
    expect(visitaAtiva(v, ctx())).toBe(true);
  });

  it('A3: Pessoa bloqueada não libera entrada', () => {
    const v = visitaBase({ pessoa: { id: 6001, nome: 'QA', bloqueado: 1 } });
    expect(vigenteParaEntrada(v, ctx())).toBe(false);
  });

  it('sem A4: visita de um dia que já entrou (sem saída registrada) segue liberando a entrada até o término', () => {
    const v = visitaBase({ data_entrada: new Date(Date.now() - 10 * MIN) });
    expect(vigenteParaEntrada(v, ctx())).toBe(true);
    expect(visitaAtiva(v, ctx())).toBe(true);
    expect(escolherVisita([v], ctx(), 'saida')?.id).toBe(v.id);
  });

  it('A4: recorrente (vale além de hoje) segue liberando a entrada depois da 1ª', () => {
    const v = visitaBase({
      data_entrada: new Date(Date.now() - 3 * 60 * MIN), data_saida: new Date(Date.now() - 2 * 60 * MIN),
      dias_semana: 'dom,seg,ter,qua,qui,sex,sab', data_hora_termino: new Date(Date.now() + 7 * DIA),
    });
    expect(vigenteParaEntrada(v, ctx())).toBe(true);
  });

  it('A4: vaga vigente tem janela própria', () => {
    const v = visitaBase({ data_entrada: new Date(Date.now() - 3 * 60 * MIN), data_saida: new Date(Date.now() - 2 * 60 * MIN) });
    expect(vigenteParaEntrada(v, contextoVisita(Date.now(), new Set([v.id])))).toBe(true);
  });
});

describe('FacialService — portão (segurança 11/12)', () => {
  const originalFlag = process.env['PESSOAS_MIGRATION_ENABLED'];
  beforeAll(() => {
    jest.useFakeTimers();
    process.env.FACIAL_INTEGRATION_ENABLED = 'true';
    jest.isolateModules(() => {
      FacialService = require('./facial.service').FacialService;
    });
  });
  afterAll(() => {
    jest.useRealTimers();
    if (originalFlag === undefined) delete process.env['PESSOAS_MIGRATION_ENABLED'];
    else process.env['PESSOAS_MIGRATION_ENABLED'] = originalFlag;
  });
  beforeEach(() => {
    process.env['PESSOAS_MIGRATION_ENABLED'] = 'true';
  });

  const DEVICE_QR = {
    id: 2, id_condominio: 1, tipo: 'qrcode_reader', sentido: 'entrada', ativo: 1,
    confianca_minima: 0, nome: 'Leitor QR', webhook_token: 'tok-qr',
  };
  const DEVICE_FACIAL_SAIDA = {
    id: 3, id_condominio: 1, tipo: 'facial', sentido: 'saida', ativo: 1,
    confianca_minima: 0, nome: 'Facial saída', webhook_token: 'tok-saida',
  };

  function montar(visita: any, opts: { device?: any; pessoaBloqueada?: boolean; vagaVigente?: boolean } = {}) {
    if (opts.pessoaBloqueada) visita.pessoa = { ...visita.pessoa, bloqueado: 1 };
    const pessoa = {
      id: visita.id_pessoa, id_condominio: 1, nome: 'QA Seg', tipo_pessoa: visita.is_prestador === 1 ? 'prestador' : 'visitante',
      foto_pessoa: null, face_id: 'face_seg', face_sync_status: 'synced', bloqueado: opts.pessoaBloqueada ? 1 : 0,
      visitas: [visita],
    };
    const prisma: any = {
      isConnected: true,
      facial_Devices: {
        findFirst: jest.fn(async () => opts.device ?? DEVICE_QR),
        findMany: jest.fn(async () => []),
      },
      moradores: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
      tags: { findMany: jest.fn(async () => []) },
      visitantes: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null) },
      visitas: {
        findMany: jest.fn(async () => [visita]),
        findFirst: jest.fn(async () => null),
        update: jest.fn(async () => visita),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      pessoas: {
        findFirst: jest.fn(async () => pessoa),
        findUnique: jest.fn(async ({ include }: any = {}) => (include?.visitas ? pessoa : { ...pessoa, visitas: undefined })),
        update: jest.fn(async () => pessoa),
      },
      regras_Acesso: { findMany: jest.fn(async () => []) },
      caminhos_Etapas: { findFirst: jest.fn(async () => null) },
      acessos_Facial: { create: jest.fn(async () => ({ id: 1 })), findFirst: jest.fn(async () => null) },
      vagas: {
        count: jest.fn(async () => (opts.vagaVigente ? 1 : 0)),
        findMany: jest.fn(async () => (opts.vagaVigente ? [{ id_visita: visita.id }] : [])),
      },
      users: { findMany: jest.fn(async () => []) },
      prestadores_servico: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
      funcionarios: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
    };
    const accessState: any = {
      shouldDebounce: jest.fn(() => false),
      checkAntiPassback: jest.fn(() => ({ ok: true })),
      hasPresenca: jest.fn(() => false),
      setPresenca: jest.fn(),
    };
    const svc = new FacialService(
      prisma, { enrollPerson: jest.fn(), updatePerson: jest.fn(), removePerson: jest.fn() } as any,
      { sendPushNotification: jest.fn() } as any,
      { consumeForDevice: jest.fn(() => null) } as any, { registrar: jest.fn() } as any,
      accessState, {} as any, { assertCondominio: jest.fn() } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
      { autorizouBiometria: jest.fn(async () => true) } as any,
    );
    jest.spyOn(svc as any, 'syncPessoa').mockResolvedValue(undefined);
    return { svc, prisma };
  }

  const lerQr = (svc: any) =>
    svc.processWebhook('tok-qr', { event: 'entrada', external_id: '654321', timestamp: new Date().toISOString() });
  // O rosto chega com o ID do usuário no aparelho (o face_id da Pessoa). PIN/QR no facial (2026-12-13):
  // 6 dígitos num facial só resolvem por Facial_Credenciais — nunca pelo face_id.
  const sairFacial = (svc: any) =>
    svc.processWebhook('tok-saida', { event: 'saida', external_id: 'face_seg', timestamp: new Date().toISOString() });
  const negados = (prisma: any) =>
    prisma.acessos_Facial.create.mock.calls.filter((c: any[]) => c[0]?.data?.evento === 'negado');
  const entradaGravada = (prisma: any, id: number) =>
    prisma.visitas.updateMany.mock.calls.some((c: any[]) => c[0]?.where?.id === id && c[0]?.data?.data_entrada);
  const dadosSaida = (prisma: any, id: number) =>
    prisma.visitas.updateMany.mock.calls.find((c: any[]) => c[0]?.where?.id === id && c[0]?.data?.data_saida)?.[0]?.data;

  it('controle: visita de hoje liberada abre pelo PIN', async () => {
    const v = visitaBase();
    const { svc, prisma } = montar(v);
    await lerQr(svc);
    expect(negados(prisma)).toHaveLength(0);
    expect(entradaGravada(prisma, v.id)).toBe(true);
  });

  it('A1: visita sem término é negada pelo PIN', async () => {
    const v = visitaBase({ data_hora_termino: null });
    const { svc, prisma } = montar(v);
    await expect(lerQr(svc)).rejects.toThrow();
    expect(entradaGravada(prisma, v.id)).toBe(false);
  });

  it('A3: Pessoa bloqueada é negada pelo PIN', async () => {
    const v = visitaBase();
    const { svc, prisma } = montar(v, { pessoaBloqueada: true });
    await expect(lerQr(svc)).rejects.toThrow();
    expect(entradaGravada(prisma, v.id)).toBe(false);
  });

  it('A3: visita bloqueada (credencial resolvida direto) é negada', async () => {
    const v = visitaBase({ bloqueado: 1 });
    const { svc, prisma } = montar(v);
    jest.spyOn(svc as any, 'findVisitaByCredencial').mockResolvedValue(v);
    await expect(lerQr(svc)).rejects.toThrow();
    expect(entradaGravada(prisma, v.id)).toBe(false);
  });

  it('A3: Pessoa bloqueada com credencial resolvida direto é negada', async () => {
    const v = visitaBase({ pessoa: { id: 6001, nome: 'QA', bloqueado: 1 } });
    const { svc, prisma } = montar(v);
    jest.spyOn(svc as any, 'findVisitaByCredencial').mockResolvedValue(v);
    await expect(lerQr(svc)).rejects.toThrow();
    expect(entradaGravada(prisma, v.id)).toBe(false);
  });

  it('sem A4: visita de um dia que já entrou (segundo leitor de entrada): entra, sem negado', async () => {
    const v = visitaBase({ data_entrada: new Date(Date.now() - 30 * MIN) });
    const { svc, prisma } = montar(v);
    jest.spyOn(svc as any, 'findVisitaByCredencial').mockResolvedValue(v);
    await lerQr(svc);
    expect(negados(prisma)).toHaveLength(0);
  });

  it('sem "prestador de um dia uma entrada só": a entrada do prestador de hoje não tira o rosto do leitor (sem re-sync)', async () => {
    const v = visitaBase({ is_prestador: 1, is_visitante: 0 });
    const { svc, prisma } = montar(v);
    await lerQr(svc);
    expect(negados(prisma)).toHaveLength(0);
    expect(entradaGravada(prisma, v.id)).toBe(true);
    expect((svc as any).syncPessoa).not.toHaveBeenCalled();
  });

  it('A4: recorrente que já entrou e saiu: entra de novo', async () => {
    const v = visitaBase({
      data_entrada: new Date(Date.now() - 3 * 60 * MIN), data_saida: new Date(Date.now() - 2 * 60 * MIN),
      dias_semana: 'dom,seg,ter,qua,qui,sex,sab', data_hora_termino: new Date(Date.now() + 7 * DIA),
    });
    const { svc, prisma } = montar(v);
    await lerQr(svc);
    expect(negados(prisma)).toHaveLength(0);
  });

  it('A2+A5: prestador de um dia sai pelo FACIAL: perde liberação e PIN', async () => {
    const v = visitaBase({ is_prestador: 1, is_visitante: 0, data_entrada: new Date(Date.now() - 30 * MIN) });
    const { svc, prisma } = montar(v, { device: DEVICE_FACIAL_SAIDA });
    await sairFacial(svc);
    const d = dadosSaida(prisma, v.id);
    expect(d).toMatchObject({ liberado: 0, codigo_acesso: null });
  });

  it('A2: prestador que vale além de hoje sai e mantém liberação e PIN', async () => {
    const v = visitaBase({
      is_prestador: 1, is_visitante: 0, data_entrada: new Date(Date.now() - 30 * MIN),
      data_hora_termino: new Date(Date.now() + 30 * DIA),
    });
    const { svc, prisma } = montar(v, { device: DEVICE_FACIAL_SAIDA });
    await sairFacial(svc);
    const d = dadosSaida(prisma, v.id);
    expect(d.liberado).toBe(1);
    expect('codigo_acesso' in d).toBe(false);
  });

  it('A2: prestador de um dia com vaga vigente mantém', async () => {
    const v = visitaBase({ is_prestador: 1, is_visitante: 0, data_entrada: new Date(Date.now() - 30 * MIN) });
    const { svc, prisma } = montar(v, { device: DEVICE_FACIAL_SAIDA, vagaVigente: true });
    await sairFacial(svc);
    expect(dadosSaida(prisma, v.id).liberado).toBe(1);
  });

  it('A5: visitante de um dia sai pelo FACIAL: PIN apagado', async () => {
    const v = visitaBase({ data_entrada: new Date(Date.now() - 30 * MIN) });
    const { svc, prisma } = montar(v, { device: DEVICE_FACIAL_SAIDA });
    await sairFacial(svc);
    expect(dadosSaida(prisma, v.id)).toMatchObject({ liberado: 0, codigo_acesso: null });
  });

  it('A7: prestador recorrente que entrou por autorização remota: a saída pelo facial não mantém a liberação', async () => {
    const respondida = new Date(Date.now() - 40 * MIN);
    const v = visitaBase({
      is_prestador: 1, is_visitante: 0, data_entrada: new Date(Date.now() - 30 * MIN),
      dias_semana: 'dom,seg,ter,qua,qui,sex,sab', data_hora_termino: new Date(Date.now() + 30 * DIA),
      auth_status: 'autorizado', auth_solicitado_em: respondida, auth_respondido_em: respondida, auth_respondido_por: 77,
    });
    const { svc, prisma } = montar(v, { device: DEVICE_FACIAL_SAIDA });
    await sairFacial(svc);
    const d = dadosSaida(prisma, v.id);
    expect(d.liberado).toBe(0);
    expect(d.codigo_acesso).toBeNull();
  });
});
