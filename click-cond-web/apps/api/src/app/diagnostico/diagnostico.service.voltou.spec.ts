import { Logger } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { Alvo, ContextoFicha, Ficha, QuemAge, Verificacao, codigoBase, problemasDe } from './diagnostico.tipos';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const DIA = 86_400_000;
const porteiro: QuemAge = { tipo: 'porteiro', id: 5, nome: 'Zé' };
const outroPorteiro: QuemAge = { tipo: 'porteiro', id: 6, nome: 'Rui' };
const sindico: QuemAge = { tipo: 'sindico', id: 5, nome: 'Ana' };

/** Avalia o `where` do Prisma nos campos que o motor usa (igualdade, null, gte/lt, not, in). */
function casa(linha: any, where: any): boolean {
  for (const [k, cond] of Object.entries(where ?? {})) {
    const v = linha[k];
    if (cond === null) {
      if (v !== null && v !== undefined) return false;
    } else if (cond instanceof Date) {
      if (!(v instanceof Date) || v.getTime() !== cond.getTime()) return false;
    } else if (typeof cond === 'object') {
      const c: any = cond;
      if ('gte' in c && !(v >= c.gte)) return false;
      if ('lt' in c && !(v < c.lt)) return false;
      if ('in' in c && !c.in.includes(v)) return false;
      if ('not' in c) {
        if (c.not === null ? v === null || v === undefined : v === c.not) return false;
      }
    } else if (v !== cond) {
      return false;
    }
  }
  return true;
}

/** Banco falso com estado (diagnostico_execucoes). */
function banco(iniciais: any[] = []) {
  const linhas: any[] = iniciais.map((l) => ({ ...l }));
  const tabela = {
    create: jest.fn(async ({ data }: any) => {
      const l = { criada_em: new Date(Date.now()), resolveu: null, voltou_em: null, voltou_execucao: null, ...data };
      linhas.push(l);
      return l;
    }),
    findMany: jest.fn(async ({ where }: any) => linhas.filter((l) => casa(l, where)).map((l) => ({ ...l }))),
    findFirst: jest.fn(async ({ where }: any) => {
      const l = linhas.find((x) => casa(x, where));
      return l ? { ...l } : null;
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      let count = 0;
      for (const l of linhas) {
        if (casa(l, where)) {
          Object.assign(l, data);
          count++;
        }
      }
      return { count };
    }),
  };
  return { linhas, tabela, prisma: { diagnostico_Execucoes: tabela } as any };
}

/** Linha E1 já gravada (padrão: pessoa/morador 3 no condomínio 1, 3 dias atrás, correção aplicada, problema 'foto'). */
function e1(extra: Partial<Record<string, any>> = {}) {
  return {
    id: 'e1'.padEnd(32, '0'),
    id_condominio: 1,
    ficha: 'pessoa',
    alvo_tipo: 'morador',
    alvo_id: 3,
    alvo_rotulo: 'João - 101',
    solicitante_tipo: 'porteiro',
    solicitante_id: 5,
    id_conversa: 77,
    verificacoes: '[]',
    achados: '[]',
    correcoes: JSON.stringify([{ id: 'x.reenviar', codigo: 'reenviar', titulo: 'R', autonomia: 'confirmar', soSindico: false, estado: 'aplicada' }]),
    resolveu: null,
    duracao_ms: 10,
    criada_em: new Date(AGORA.getTime() - 3 * DIA),
    origem: 'chat',
    id_ocorrencia: null,
    problemas: 'foto',
    voltou_em: null,
    voltou_execucao: null,
    ...extra,
  };
}

function servicoCom(prisma: any, verificacoes: Verificacao[] = [{ codigo: 'foto', titulo: 'Foto', estado: 'problema', texto: 'x' }]) {
  const servico = new DiagnosticoService(prisma, { registrar: jest.fn(async () => undefined) } as any);
  const ficha: Ficha = {
    id: 'pessoa',
    alvos: ['morador', 'portaria'],
    conferir: async () => ({ rotulo: 'João - 101', verificacoes, achados: ['a'], correcoes: [] }),
  };
  servico.registrar(ficha);
  const fichaAparelhos: Ficha = {
    id: 'aparelhos',
    alvos: ['portaria', 'aparelho'],
    conferir: async () => ({ rotulo: 'Portaria', verificacoes, achados: [], correcoes: [] }),
  };
  servico.registrar(fichaAparelhos);
  return servico;
}

const ctx = (extra: Partial<ContextoFicha> = {}): ContextoFicha => ({ idCondominio: 1, quem: porteiro, idConversa: 77, ...extra });
const morador3: Alvo = { tipo: 'morador', id: 3 };

/** Deixa as promessas soltas (void marcarVoltas) terminarem. */
async function esvaziar(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe('tipos: codigoBase e problemasDe', () => {
  it('codigoBase tira o id do aparelho', () => {
    expect(codigoBase('online:12')).toBe('online');
    expect(codigoBase('foto')).toBe('foto');
  });

  it('problemasDe: só estado problema, na ordem, sem repetir', () => {
    const v: Verificacao[] = [
      { codigo: 'cadastro', titulo: '', estado: 'ok', texto: '' },
      { codigo: 'foto', titulo: '', estado: 'problema', texto: '' },
      { codigo: 'idade', titulo: '', estado: 'alerta', texto: '' },
      { codigo: 'gravacao', titulo: '', estado: 'problema', texto: '' },
      { codigo: 'foto', titulo: '', estado: 'problema', texto: '' },
      { codigo: 'online:12', titulo: '', estado: 'problema', texto: '' },
      { codigo: 'agente', titulo: '', estado: 'nao_verificado', texto: '' },
    ];
    expect(problemasDe(v)).toBe('foto,gravacao,online:12');
    expect(problemasDe([])).toBe('');
  });

  it('problemasDe não passa de 500 caracteres e não corta código no meio', () => {
    const v: Verificacao[] = Array.from({ length: 200 }, (_, i) => ({
      codigo: `online:${1000 + i}`, titulo: '', estado: 'problema' as const, texto: '',
    }));
    const p = problemasDe(v);
    expect(p.length).toBeLessThanOrEqual(500);
    for (const c of p.split(',')) expect(c).toMatch(/^online:\d{4}$/);
  });
});

describe('DiagnosticoService: origem, chamado, problemas e "voltou"', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  it('executar grava origem, id_ocorrencia e problemas (só estado problema, sem repetir)', async () => {
    const { tabela, prisma } = banco();
    const servico = servicoCom(prisma, [
      { codigo: 'foto', titulo: 'F', estado: 'problema', texto: '' },
      { codigo: 'cadastro', titulo: 'C', estado: 'ok', texto: '' },
      { codigo: 'foto', titulo: 'F', estado: 'problema', texto: '' },
      { codigo: 'gravacao', titulo: 'G', estado: 'problema', texto: '' },
    ]);
    await servico.executar('pessoa', ctx({ origem: 'chamado', idOcorrencia: 44, idConversa: null }), morador3);
    expect(tabela.create.mock.calls[0][0].data).toMatchObject({ origem: 'chamado', id_ocorrencia: 44, problemas: 'foto,gravacao' });
  });

  it('origem padrão: chat com conversa; nulo sem conversa', async () => {
    const { tabela, prisma } = banco();
    const servico = servicoCom(prisma);
    await servico.executar('pessoa', ctx(), morador3);
    await servico.executar('pessoa', ctx({ idConversa: null }), morador3);
    expect(tabela.create.mock.calls[0][0].data).toMatchObject({ origem: 'chat', id_ocorrencia: null });
    expect(tabela.create.mock.calls[1][0].data.origem).toBeNull();
  });

  it('voltou: E1 com correção aplicada e E2 do mesmo alvo com o mesmo código em 3 dias → E1.voltou_em', async () => {
    const { linhas, prisma } = banco([e1()]);
    const servico = servicoCom(prisma);
    const ex = await servico.executar('pessoa', ctx(), morador3);
    await esvaziar();
    const velha = linhas.find((l) => l.id === e1().id);
    expect(velha.voltou_em).toEqual(AGORA);
    expect(velha.voltou_execucao).toBe(ex.id);
  });

  it('voltou: E1 com resolveu=1 (sem correção aplicada) → marca', async () => {
    const { linhas, prisma } = banco([e1({ resolveu: 1, correcoes: '[]' })]);
    const servico = servicoCom(prisma);
    await servico.executar('pessoa', ctx(), morador3);
    await esvaziar();
    expect(linhas[0].voltou_em).toEqual(AGORA);
  });

  it('voltou: basta um código em comum entre os problemas de E1 e E2', async () => {
    const { linhas, prisma } = banco([e1({ problemas: 'consentimento,foto' })]);
    const servico = servicoCom(prisma, [
      { codigo: 'foto', titulo: 'F', estado: 'problema', texto: '' },
      { codigo: 'gravacao', titulo: 'G', estado: 'problema', texto: '' },
    ]);
    await servico.executar('pessoa', ctx(), morador3);
    await esvaziar();
    expect(linhas[0].voltou_em).toEqual(AGORA);
  });

  const naoMarca: Array<[string, Record<string, any>, Alvo?, string?]> = [
    ['E1 de 8 dias atrás', { criada_em: new Date(AGORA.getTime() - 8 * DIA) }],
    ['outro alvo', { alvo_id: 4 }],
    ['outra ficha', { ficha: 'app' }],
    ['outro condomínio', { id_condominio: 2 }],
    ['problema diferente', { problemas: 'gravacao' }],
    ['E1 sem correção aplicada e sem resolveu', { correcoes: JSON.stringify([{ codigo: 'r', estado: 'oferecida' }]) }],
    ['E1 com resolveu=0 e sem correção aplicada', { resolveu: 0, correcoes: '[]' }],
    ['E1 sem problemas (linha antiga)', { problemas: null }],
    ['E1 já marcada como voltou', { voltou_em: new Date(AGORA.getTime() - DIA), voltou_execucao: 'z' }],
  ];
  it.each(naoMarca)('não marca: %s', async (_nome, extra) => {
    const { linhas, prisma } = banco([e1(extra)]);
    const servico = servicoCom(prisma);
    await servico.executar('pessoa', ctx(), morador3);
    await esvaziar();
    const velha = linhas.find((l) => l.id === e1().id);
    expect(velha.voltou_execucao ?? null).toBe(extra.voltou_execucao ?? null);
    if (!extra.voltou_em) expect(velha.voltou_em).toBeNull();
  });

  it('não marca quando E2 não tem problema', async () => {
    const { linhas, prisma } = banco([e1()]);
    const servico = servicoCom(prisma, [{ codigo: 'foto', titulo: 'F', estado: 'ok', texto: '' }]);
    await servico.executar('pessoa', ctx(), morador3);
    await esvaziar();
    expect(linhas[0].voltou_em).toBeNull();
  });

  it('portaria (alvo_id nulo) casa só com alvo_id nulo', async () => {
    const portariaE1 = e1({ id: 'p1'.padEnd(32, '0'), ficha: 'aparelhos', alvo_tipo: 'portaria', alvo_id: null, problemas: 'agente' });
    const aparelhoE1 = e1({ id: 'p2'.padEnd(32, '0'), ficha: 'aparelhos', alvo_tipo: 'portaria', alvo_id: 9, problemas: 'agente' });
    const { linhas, prisma } = banco([portariaE1, aparelhoE1]);
    const servico = servicoCom(prisma, [{ codigo: 'agente', titulo: 'A', estado: 'problema', texto: '' }]);
    await servico.executar('aparelhos', ctx(), { tipo: 'portaria', id: null });
    await esvaziar();
    expect(linhas.find((l) => l.id === portariaE1.id).voltou_em).toEqual(AGORA);
    expect(linhas.find((l) => l.id === aparelhoE1.id).voltou_em).toBeNull();
  });

  it('marcarVoltas que lança não derruba executar', async () => {
    const { prisma } = banco();
    const servico = servicoCom(prisma);
    jest.spyOn(servico, 'marcarVoltas').mockImplementation(() => Promise.reject(new Error('banco caiu')));
    await expect(servico.executar('pessoa', ctx(), morador3)).resolves.toMatchObject({ ficha: 'pessoa' });
    await esvaziar();
  });

  it('marcarVoltas nunca lança: erro do banco vira 0', async () => {
    const { prisma, tabela } = banco();
    tabela.findMany.mockRejectedValueOnce(new Error('timeout'));
    const servico = servicoCom(prisma);
    await expect(
      servico.marcarVoltas({ id: 'n', idCondominio: 1, ficha: 'pessoa', alvo: morador3, problemas: 'foto', criadaEm: AGORA }),
    ).resolves.toBe(0);
  });

  it('dadaComoResolvida: resolveu=1 ou correção aplicada', () => {
    const { prisma } = banco();
    const servico = servicoCom(prisma);
    expect(servico.dadaComoResolvida({ resolveu: 1, correcoes: '[]' })).toBe(true);
    expect(servico.dadaComoResolvida({ resolveu: null, correcoes: JSON.stringify([{ estado: 'aplicada' }]) })).toBe(true);
    expect(servico.dadaComoResolvida({ resolveu: null, correcoes: JSON.stringify([{ estado: 'falhou' }]) })).toBe(false);
    expect(servico.dadaComoResolvida({ resolveu: null, correcoes: 'lixo' })).toBe(false);
  });

  describe('correção de envio não é resolução (revisão R10)', () => {
    const aplicada = (codigo: string) =>
      JSON.stringify([{ id: `x.${codigo}`, codigo, titulo: 'T', autonomia: 'confirmar', soSindico: false, estado: 'aplicada' }]);

    it('E1 com pedir_foto_app aplicada + E2 com foto ruim → não marca voltou', async () => {
      const { linhas, prisma } = banco([e1({ correcoes: aplicada('pedir_foto_app') })]);
      const servico = servicoCom(prisma);
      await servico.executar('pessoa', ctx(), morador3);
      await esvaziar();
      expect(linhas[0].voltou_em).toBeNull();
    });

    it.each(['pedir_foto_app', 'lembrar_biometria', 'enviar_link_senha', 'push_teste', 'push_teste_unidade', 'reenviar_aviso', 'avisar_sindico'])(
      'só %s aplicada: não está dada como resolvida; com resolveu=1 está',
      (codigo) => {
        const servico = servicoCom(banco().prisma);
        expect(servico.dadaComoResolvida({ resolveu: null, correcoes: aplicada(codigo) })).toBe(false);
        expect(servico.dadaComoResolvida({ resolveu: 1, correcoes: aplicada(codigo) })).toBe(true);
      },
    );

    it('envio + correção de verdade aplicada: conta como resolvida (código com id também)', () => {
      const servico = servicoCom(banco().prisma);
      const ambas = JSON.stringify([
        { codigo: 'pedir_foto_app', estado: 'aplicada' },
        { codigo: 'acertar_relogio:12', estado: 'aplicada' },
      ]);
      expect(servico.dadaComoResolvida({ resolveu: null, correcoes: ambas })).toBe(true);
    });

    it('marcarVoltaDoPainel também ignora E1 cuja única aplicada é envio', async () => {
      const { linhas, prisma } = banco([e1({ correcoes: aplicada('lembrar_biometria'), problemas: 'consentimento' })]);
      const servico = servicoCom(prisma);
      await expect(servico.marcarVoltaDoPainel(1, 'pessoa', morador3, 'consentimento', AGORA)).resolves.toBe(0);
      expect(linhas[0].voltou_em).toBeNull();
    });

    it('a busca das candidatas pega as 50 mais novas (orderBy criada_em desc)', async () => {
      const { prisma, tabela } = banco([e1()]);
      const servico = servicoCom(prisma);
      await servico.marcarVoltaDoPainel(1, 'pessoa', morador3, 'foto', AGORA);
      expect(tabela.findMany.mock.calls[0][0]).toMatchObject({ take: 50, orderBy: { criada_em: 'desc' } });
    });
  });

  describe('marcarVoltaDoPainel (varredura)', () => {
    it('marca E1 resolvida dos últimos 7 dias com o código, sem voltou_execucao', async () => {
      const { linhas, prisma } = banco([e1({ problemas: 'foto,gravacao' })]);
      const servico = servicoCom(prisma);
      await expect(servico.marcarVoltaDoPainel(1, 'pessoa', morador3, 'gravacao', AGORA)).resolves.toBe(1);
      expect(linhas[0].voltou_em).toEqual(AGORA);
      expect(linhas[0].voltou_execucao).toBeNull();
    });

    it('não marca outro código, outro condomínio, E1 velha ou E1 não resolvida', async () => {
      const { linhas, prisma } = banco([
        e1({ id: 'a'.padEnd(32, '0'), problemas: 'consentimento' }),
        e1({ id: 'b'.padEnd(32, '0'), id_condominio: 2 }),
        e1({ id: 'c'.padEnd(32, '0'), criada_em: new Date(AGORA.getTime() - 8 * DIA) }),
        e1({ id: 'd'.padEnd(32, '0'), correcoes: '[]' }),
      ]);
      const servico = servicoCom(prisma);
      await expect(servico.marcarVoltaDoPainel(1, 'pessoa', morador3, 'foto', AGORA)).resolves.toBe(0);
      for (const l of linhas) expect(l.voltou_em).toBeNull();
    });

    it('casa código com id do aparelho exatamente (online:12 ≠ online:13)', async () => {
      const { linhas, prisma } = banco([
        e1({ ficha: 'aparelhos', alvo_tipo: 'portaria', alvo_id: null, problemas: 'online:12' }),
      ]);
      const servico = servicoCom(prisma);
      await expect(servico.marcarVoltaDoPainel(1, 'aparelhos', { tipo: 'portaria', id: null }, 'online:13', AGORA)).resolves.toBe(0);
      await expect(servico.marcarVoltaDoPainel(1, 'aparelhos', { tipo: 'portaria', id: null }, 'online:12', AGORA)).resolves.toBe(1);
      expect(linhas[0].voltou_em).toEqual(AGORA);
    });
  });

  describe('anexarConversa', () => {
    async function comExecucao() {
      const { linhas, prisma, tabela } = banco();
      const servico = servicoCom(prisma);
      const ex = await servico.executar('pessoa', { idCondominio: 1, quem: porteiro, origem: 'painel' }, morador3);
      await esvaziar();
      return { linhas, servico, ex, tabela };
    }

    it('anexa à conversa de quem criou, no mesmo condomínio, em até 15 min', async () => {
      const { servico, ex, linhas } = await comExecucao();
      jest.setSystemTime(AGORA.getTime() + 14 * 60_000);
      const r = await servico.anexarConversa(ex.id, 1, 88, porteiro);
      expect(r).not.toBeNull();
      expect(linhas[0].id_conversa).toBe(88);
    });

    const recusas: Array<[string, (s: DiagnosticoService, id: string) => Promise<any>]> = [
      ['outro quem (mesmo tipo)', (s, id) => s.anexarConversa(id, 1, 88, outroPorteiro)],
      ['outro quem (mesmo id, outro tipo)', (s, id) => s.anexarConversa(id, 1, 88, sindico)],
      ['outro condomínio', (s, id) => s.anexarConversa(id, 2, 88, porteiro)],
      ['mais de 15 min', (s, id) => { jest.setSystemTime(AGORA.getTime() + 15 * 60_000 + 1000); return s.anexarConversa(id, 1, 88, porteiro); }],
      ['já anexada', async (s, id) => { await s.anexarConversa(id, 1, 88, porteiro); return s.anexarConversa(id, 1, 89, porteiro); }],
    ];
    it.each(recusas)('%s → null', async (_nome, chamar) => {
      const { servico, ex, linhas } = await comExecucao();
      await expect(chamar(servico, ex.id)).resolves.toBeNull();
      expect([null, 88]).toContain(linhas[0].id_conversa);
    });

    it('execucaoAnexavel só lê: mesma regra do anexar, sem gravar a conversa', async () => {
      const { servico, ex, linhas, tabela } = await comExecucao();
      const antes = tabela.updateMany.mock.calls.length;
      await expect(servico.execucaoAnexavel(ex.id, 1, porteiro)).resolves.toMatchObject({ id: ex.id, ficha: 'pessoa' });
      await expect(servico.execucaoAnexavel(ex.id, 1, outroPorteiro)).resolves.toBeNull();
      await expect(servico.execucaoAnexavel(ex.id, 2, porteiro)).resolves.toBeNull();
      await expect(servico.execucaoAnexavel('xyz', 1, porteiro)).resolves.toBeNull();
      jest.setSystemTime(AGORA.getTime() + 15 * 60_000 + 1000);
      await expect(servico.execucaoAnexavel(ex.id, 1, porteiro)).resolves.toBeNull();
      expect(tabela.updateMany.mock.calls.length).toBe(antes);
      expect(linhas[0].id_conversa ?? null).toBeNull();
    });

    it('o where do updateMany tem condomínio, conversa nula, quem e o prazo de 15 min', async () => {
      const { servico, ex, tabela } = await comExecucao();
      await servico.anexarConversa(ex.id, 1, 88, porteiro);
      const where = tabela.updateMany.mock.calls.at(-1)![0].where;
      expect(where).toMatchObject({ id: ex.id, id_condominio: 1, id_conversa: null, solicitante_tipo: 'porteiro', solicitante_id: 5 });
      expect(where.criada_em.gte).toEqual(new Date(AGORA.getTime() - 15 * 60_000));
    });

    it('devolve a execução com as correções do JSON', async () => {
      const { linhas, prisma } = banco();
      const servico = new DiagnosticoService(prisma, { registrar: jest.fn() } as any);
      servico.registrar({
        id: 'pessoa',
        alvos: ['morador'],
        conferir: async () => ({
          rotulo: 'João - 101',
          verificacoes: [{ codigo: 'gravacao', titulo: 'Gravação', estado: 'problema', texto: 'erro', detalhe: 'técnico' }],
          achados: ['Rosto com erro'],
          correcoes: [{ codigo: 'regravar_rosto', titulo: 'Regravar', autonomia: 'sozinha', executar: async () => ({ ok: true, texto: 'ok' }) }],
        }),
      });
      const ex = await servico.executar('pessoa', { idCondominio: 1, quem: porteiro, origem: 'painel' }, morador3);
      const r = await servico.anexarConversa(ex.id, 1, 88, porteiro);
      expect(r).toEqual({
        id: ex.id,
        ficha: 'pessoa',
        rotulo: 'João - 101',
        verificacoes: [{ codigo: 'gravacao', titulo: 'Gravação', estado: 'problema', texto: 'erro' }],
        achados: ['Rosto com erro'],
        correcoes: [expect.objectContaining({ id: `${ex.id}.regravar_rosto`, codigo: 'regravar_rosto', autonomia: 'sozinha', estado: 'oferecida' })],
        duracaoMs: linhas[0].duracao_ms,
      });
      expect(JSON.stringify(r)).not.toContain('técnico');
    });
  });

  describe('marcarResolvidaPorChamado', () => {
    it('marca resolveu=1 só nas linhas do chamado, do condomínio, com resolveu nulo', async () => {
      const { linhas, prisma, tabela } = banco([
        e1({ id: 'a'.padEnd(32, '0'), id_ocorrencia: 10, resolveu: null }),
        e1({ id: 'b'.padEnd(32, '0'), id_ocorrencia: 10, resolveu: 0 }),
        e1({ id: 'c'.padEnd(32, '0'), id_ocorrencia: 10, id_condominio: 2, resolveu: null }),
        e1({ id: 'd'.padEnd(32, '0'), id_ocorrencia: 11, resolveu: null }),
      ]);
      const servico = servicoCom(prisma);
      await expect(servico.marcarResolvidaPorChamado([10], 1)).resolves.toBe(1);
      expect(linhas.map((l) => l.resolveu)).toEqual([1, 0, null, null]);
      expect(tabela.updateMany.mock.calls[0][0]).toEqual({
        where: { id_ocorrencia: { in: [10] }, id_condominio: 1, resolveu: null },
        data: { resolveu: 1 },
      });
    });

    it('lista vazia não consulta o banco', async () => {
      const { prisma, tabela } = banco();
      const servico = servicoCom(prisma);
      await expect(servico.marcarResolvidaPorChamado([], 1)).resolves.toBe(0);
      expect(tabela.updateMany).not.toHaveBeenCalled();
    });
  });
});
