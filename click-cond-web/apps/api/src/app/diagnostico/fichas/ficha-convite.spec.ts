import { Logger } from '@nestjs/common';
import { FichaConvite } from './ficha-convite';
import { ContextoFicha, QuemAge, ResultadoFicha } from '../diagnostico.tipos';
import { FacialService } from '../../facial/facial.service';

const AGORA = new Date('2026-12-16T15:00:00.000Z'); // quarta, 12:00 em Brasília
const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const alvoPessoa = { tipo: 'pessoa' as const, id: 70 };
const horas = (h: number) => new Date(AGORA.getTime() + h * 3600_000);
const PIN = '482934';
const CPF = '12345678909';

const visitaBase = (o: any = {}) => ({
  id: 900,
  liberado: 1,
  bloqueado: 0,
  data_hora_inicio: horas(-2),
  data_hora_termino: horas(4),
  data_entrada: null,
  data_saida: null,
  dias_semana: null,
  auth_status: null,
  auth_solicitado_em: null,
  auth_respondido_em: null,
  auth_respondido_por: null,
  created_at: horas(-3),
  updated_at: horas(-3),
  is_prestador: 0,
  codigo_acesso: PIN,
  apartamento: { bloco: 'B', apto: '12' },
  ...o,
});

const pessoaBase = (o: any = {}) => ({
  id: 70,
  id_condominio: 1,
  nome: 'Carlos Lima',
  doc_identificacao: '123.456.789-09',
  tipo_pessoa: 'visitante',
  bloqueado: 0,
  visitas: [visitaBase()],
  ...o,
});

const devicesBase = () => [
  { id: 1, nome: 'Facial Entrada', tipo: 'facial', fabricante: 'dahua', sentido: 'auto', qr_no_facial: null, ids_alheios: null, id_condominio: 1 },
  { id: 2, nome: 'Facial Garagem', tipo: 'facial', fabricante: 'dahua', sentido: 'entrada', qr_no_facial: 'nao_le', ids_alheios: null, id_condominio: 1 },
];

const gravada = (idDevice: number, o: any = {}) => ({
  id_device: idDevice, id_no_aparelho: PIN, id_visita: 900, status: 'gravada', gravada_em: horas(-1), erro: null, ...o,
});

interface Opcoes {
  pessoa?: any;
  visitante?: any;
  devices?: any[] | Error;
  credenciais?: any[] | Error;
  conflitos?: any[];
  convite?: any;
  condominio?: any;
  agenteCredencial?: boolean | null;
  estado?: any;
  permitidas?: Map<number, Set<string> | null>;
}

function montar(o: Opcoes = {}) {
  let credenciais = o.credenciais ?? [gravada(1), gravada(2)];
  const prisma: any = {
    pessoas: { findFirst: jest.fn(async () => ('pessoa' in o ? o.pessoa : pessoaBase())) },
    visitantes: { findFirst: jest.fn(async () => o.visitante ?? null) },
    facial_Devices: {
      findMany: jest.fn(async () => {
        const d = o.devices ?? devicesBase();
        if (d instanceof Error) throw d;
        return d;
      }),
    },
    facial_Credenciais: {
      findMany: jest.fn(async (q: any) => {
        if (q?.where?.status === 'conflito') return o.conflitos ?? [];
        if (credenciais instanceof Error) throw credenciais;
        return credenciais;
      }),
    },
    convites_Visita: { findFirst: jest.fn(async () => o.convite ?? null) },
    condominios: { findFirst: jest.fn(async () => o.condominio ?? { qr_app_habilitado: false }) },
  };
  const real = FacialService.prototype as any;
  const facial: any = {
    vagasVigentesComPrazoRemoto: jest.fn(async () => new Set<number>()),
    categoriasPermitidasNoDispositivo: jest.fn(async (d: any) => (o.permitidas?.has(d.id) ? o.permitidas.get(d.id) : null)),
    categoriaAutorizada: real.categoriaAutorizada,
    autorizacaoVisitanteAgora: real.autorizacaoVisitanteAgora,
    syncPessoa: jest.fn(async () => {
      credenciais = [gravada(1), gravada(2)];
      return { ok: true, status: 'synced' };
    }),
    syncVisitante: jest.fn(),
  };
  const suporte: any = {
    estado: jest.fn(async () => o.estado ?? { agente: { online: true, versao: '2026.12.15.3' }, aparelhos: [] }),
  };
  const agente: any = { agenteFalaCredencial: jest.fn(async () => ('agenteCredencial' in o ? o.agenteCredencial : true)) };
  const ficha = new FichaConvite(prisma, facial, suporte, agente);
  return { ficha, prisma, facial, suporte, agente };
}

const v = (r: ResultadoFicha, codigo: string) => r.verificacoes.find((x) => x.codigo === codigo)!;
const codigos = (r: ResultadoFicha) => r.correcoes.map((c) => c.codigo);
const semDadoSensivel = (r: ResultadoFicha) => {
  const json = JSON.stringify(r);
  expect(json).not.toContain(PIN);
  expect(json).not.toContain(CPF);
  expect(json).not.toContain('123.456.789-09');
};

describe('FichaConvite', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('identifica a ficha e os alvos', () => {
    const { ficha } = montar();
    expect(ficha.id).toBe('convite');
    expect(ficha.alvos).toEqual(['pessoa', 'visitante']);
  });

  it('categorias dos aparelhos são consultadas em paralelo, não uma a uma', async () => {
    const { ficha, facial } = montar();
    let abertos = 0;
    let liberar!: () => void;
    const porta = new Promise<void>((res) => { liberar = res; });
    facial.categoriasPermitidasNoDispositivo.mockImplementation(async () => { abertos++; await porta; return null; });
    const p = ficha.conferir(ctx, alvoPessoa);
    for (let i = 0; i < 60; i++) await Promise.resolve();
    expect(abertos).toBeGreaterThanOrEqual(2);
    liberar();
    await p;
  });

  it('tudo gravado: 5 verificações na ordem, PIN só pelos 2 últimos dígitos e só escalar (mesmo assim não abre)', async () => {
    const { ficha, prisma } = montar();
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(r.verificacoes.map((x) => x.codigo)).toEqual(['visita', 'pin_terminal', 'agente_pin', 'convite', 'qr']);
    expect(r.rotulo).toBe('Carlos Lima — B 12');
    expect(v(r, 'visita').estado).toBe('ok');
    expect(v(r, 'visita').texto).toContain('PIN terminado em 34');
    expect(v(r, 'pin_terminal').estado).toBe('ok');
    expect(v(r, 'pin_terminal').texto).toContain('Facial Entrada');
    expect(v(r, 'agente_pin').estado).toBe('ok');
    expect(v(r, 'agente_pin').texto).toContain('2026.12.15.3');
    expect(codigos(r)).toEqual(['escalar']);
    expect(r.achados.join(' ')).toMatch(/mesmo assim/);
    semDadoSensivel(r);
    // Toda consulta filtra pelo condomínio da conversa.
    expect(prisma.pessoas.findFirst.mock.calls[0][0].where).toEqual({ id: 70, id_condominio: 1 });
    expect(prisma.facial_Devices.findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 1, tipo: 'facial', ativo: 1 });
    for (const c of prisma.facial_Credenciais.findMany.mock.calls) expect(c[0].where).toMatchObject({ id_pessoa: 70, id_condominio: 1 });
    expect(prisma.convites_Visita.findFirst.mock.calls[0][0].where).toMatchObject({ id_condominio: 1 });
  });

  it('visita vencida: problema, renovar_visita pelo guia e nada de regravar', async () => {
    const { ficha } = montar({
      pessoa: pessoaBase({ visitas: [visitaBase({ data_hora_inicio: horas(-30), data_hora_termino: horas(-26) })] }),
      credenciais: [],
    });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'visita').estado).toBe('problema');
    expect(v(r, 'visita').texto).toMatch(/venceu/);
    expect(v(r, 'visita').texto).toContain('PIN terminado em 34');
    expect(v(r, 'pin_terminal').estado).toBe('nao_se_aplica');
    const renovar = r.correcoes.find((c) => c.codigo === 'renovar_visita')!;
    expect(renovar.autonomia).toBe('guia');
    expect(renovar.roteiroId).toBe('nova-visita-visitante');
    expect(codigos(r)).not.toContain('regravar_pin');
    semDadoSensivel(r);
  });

  it('visita com saída registrada: renovar_visita', async () => {
    const { ficha } = montar({
      pessoa: pessoaBase({ visitas: [visitaBase({ data_entrada: horas(-1.5), data_saida: horas(-1), codigo_acesso: null, liberado: 0 })] }),
      credenciais: [],
    });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'visita').texto).toMatch(/saída/);
    expect(codigos(r)).toContain('renovar_visita');
  });

  it('PIN com erro num terminal: oferece regravar_pin (sozinha) e a correção chama syncPessoa', async () => {
    const { ficha, facial } = montar({ credenciais: [gravada(1), gravada(2, { status: 'erro', gravada_em: null, erro: 'Tempo esgotado' })] });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'pin_terminal').estado).toBe('problema');
    expect(v(r, 'pin_terminal').texto).toMatch(/Facial Garagem: com erro/);
    const c = r.correcoes.find((x) => x.codigo === 'regravar_pin')!;
    expect(c.autonomia).toBe('sozinha');
    expect(codigos(r)).not.toContain('escalar');
    const res = await c.executar!(ia);
    expect(facial.syncPessoa).toHaveBeenCalledWith(70);
    expect(res.ok).toBe(true);
    expect(res.texto).toContain('terminado em 34');
    expect(res.texto).not.toContain(PIN);
  });

  it('PIN não gravado (nenhuma linha) num terminal que deve ter: regravar_pin', async () => {
    const { ficha } = montar({ credenciais: [gravada(1)] });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'pin_terminal').texto).toMatch(/Facial Garagem: não gravado/);
    expect(codigos(r)).toContain('regravar_pin');
  });

  it('conflito com usuário do instalador: só escalar', async () => {
    const { ficha } = montar({
      credenciais: [gravada(1)],
      conflitos: [{ id_device: 2, id_no_aparelho: PIN }],
    });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'pin_terminal').estado).toBe('problema');
    expect(v(r, 'pin_terminal').texto).toMatch(/Facial Garagem: em conflito/);
    expect(codigos(r)).toEqual(['escalar']);
    semDadoSensivel(r);
  });

  it('PIN em ids_alheios do aparelho: conflito, só escalar', async () => {
    const devices = devicesBase();
    devices[1].ids_alheios = JSON.stringify([PIN]);
    const { ficha } = montar({ devices, credenciais: [gravada(1)] });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'pin_terminal').texto).toMatch(/Facial Garagem: em conflito/);
    expect(codigos(r)).toEqual(['escalar']);
    semDadoSensivel(r);
  });

  it('agente sem a capacidade credencial_facial: problema e escalar, sem regravar', async () => {
    const { ficha } = montar({ agenteCredencial: false, credenciais: [gravada(1)] });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'agente_pin').estado).toBe('problema');
    expect(codigos(r)).not.toContain('regravar_pin');
    expect(codigos(r)).toContain('escalar');
  });

  it('agente sem resposta: agente_pin nao_verificado e sem regravar', async () => {
    const { ficha } = montar({ agenteCredencial: null, credenciais: [gravada(1)] });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'agente_pin').estado).toBe('nao_verificado');
    expect(codigos(r)).not.toContain('regravar_pin');
  });

  it('terminal que não aceita visitante e só-entrada para quem está dentro: não precisa do PIN', async () => {
    const { ficha } = montar({
      permitidas: new Map([[2, new Set(['morador'])]]),
      credenciais: [gravada(1)],
    });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'pin_terminal').estado).toBe('ok');
    expect(v(r, 'pin_terminal').texto).toMatch(/Facial Garagem: não precisa/);
    expect(codigos(r)).not.toContain('regravar_pin');
  });

  it('convite: lê o último do condomínio e deriva expirado', async () => {
    const { ficha } = montar({
      convite: { id: 5, status: 'preenchido', expira_em: horas(-1), created_at: horas(-30), preenchido_em: horas(-28), respondido_em: null },
    });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'convite').estado).toBe('alerta');
    expect(v(r, 'convite').texto).toMatch(/venceu/);
  });

  it('convite confirmado: ok', async () => {
    const { ficha, prisma } = montar({
      convite: { id: 5, status: 'confirmado', expira_em: horas(10), created_at: horas(-30), preenchido_em: horas(-28), respondido_em: horas(-27) },
    });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'convite').estado).toBe('ok');
    // A busca do convite usa o CPF só por dentro: nada dele sai no resultado.
    expect(JSON.stringify(prisma.convites_Visita.findFirst.mock.calls[0][0].where)).toContain(CPF);
    semDadoSensivel(r);
  });

  it('qr: informa o QR de cada facial e o QR do app', async () => {
    const { ficha } = montar({ condominio: { qr_app_habilitado: true } });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'qr').texto).toMatch(/Facial Entrada lê/);
    expect(v(r, 'qr').texto).toMatch(/Facial Garagem não lê/);
    expect(v(r, 'qr').texto).toMatch(/QR do app está ligado/);
  });

  it('falha de leitura vira nao_verificado e a ficha não lança', async () => {
    const { ficha } = montar({ devices: new Error('db'), credenciais: new Error('db') });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'pin_terminal').estado).toBe('nao_verificado');
    expect(v(r, 'qr').estado).toBe('nao_verificado');
    expect(codigos(r)).not.toContain('regravar_pin');
  });

  it('pessoa não achada: cadastro problema e escalar', async () => {
    const { ficha } = montar({ pessoa: null });
    const r = await ficha.conferir(ctx, alvoPessoa);
    expect(v(r, 'cadastro').estado).toBe('problema');
    expect(codigos(r)).toEqual(['escalar']);
  });

  it('visitante não achado em Visitantes: tenta Pessoas no mesmo condomínio e devolve o alvo efetivo', async () => {
    const { ficha, prisma } = montar({ visitante: null });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 70 });
    expect(r.alvo).toEqual({ tipo: 'pessoa', id: 70 });
    expect(prisma.pessoas.findFirst.mock.calls[0][0].where).toEqual({ id: 70, id_condominio: 1 });
    expect(v(r, 'visita').estado).toBe('ok');
  });

  it('visitante do cadastro antigo: PIN só pelos 2 últimos dígitos e PIN não vai ao facial', async () => {
    const { ficha, prisma } = montar({
      visitante: {
        id: 33, id_condominio: 1, nome: 'Rita Alves', doc_identificacao: CPF, is_prestador: 0, liberado: 1, bloqueado: 0,
        data_hora_inicio: horas(-30), data_hora_termino: horas(-26), data_entrada: null, data_saida: null, dias_semana: null,
        codigo_acesso: PIN, apartamento: { bloco: 'A', apto: '3' },
      },
    });
    const r = await ficha.conferir(ctx, { tipo: 'visitante', id: 33 });
    expect(prisma.visitantes.findFirst.mock.calls[0][0].where).toEqual({ id: 33, id_condominio: 1 });
    expect(r.rotulo).toBe('Rita Alves — A 3');
    expect(v(r, 'visita').estado).toBe('problema');
    expect(v(r, 'visita').texto).toContain('PIN terminado em 34');
    expect(v(r, 'pin_terminal').estado).toBe('nao_se_aplica');
    expect(codigos(r)).toContain('renovar_visita');
    expect(codigos(r)).not.toContain('regravar_pin');
    semDadoSensivel(r);
  });
});
