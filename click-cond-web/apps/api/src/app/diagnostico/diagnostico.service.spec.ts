import { ForbiddenException, Logger } from '@nestjs/common';
import { DiagnosticoService, TEXTO_PRECISA_CONFIRMAR } from './diagnostico.service';
import { ContextoFicha, Ficha, QuemAge } from './diagnostico.tipos';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const porteiro: QuemAge = { tipo: 'porteiro', id: 5, nome: 'Zé' };
const sindico: QuemAge = { tipo: 'sindico', id: 9, nome: 'Ana' };
const ctx = (quem: QuemAge = porteiro, idCondominio = 1): ContextoFicha => ({ idCondominio, quem, idConversa: 77 });
const alvo = { tipo: 'morador' as const, id: 3 };

function montar(executar = jest.fn(async () => ({ ok: true, texto: 'Reenviado.' }))) {
  const tabela = {
    create: jest.fn(async ({ data }: any) => data),
    updateMany: jest.fn(async () => ({ count: 1 })),
  };
  const prisma: any = { diagnostico_Execucoes: tabela };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const servico = new DiagnosticoService(prisma, auditoria);
  const ficha: Ficha = {
    id: 'pessoa',
    alvos: ['morador'],
    conferir: async () => ({
      rotulo: 'João - 101',
      verificacoes: [{ codigo: 'v1', titulo: 'V', estado: 'problema', texto: 'x' }],
      achados: ['a'],
      correcoes: [
        { codigo: 'reenviar', titulo: 'Reenviar', autonomia: 'confirmar', executar },
        { codigo: 'so_sind', titulo: 'Só síndico', autonomia: 'confirmar', soSindico: true, executar },
        { codigo: 'guia', titulo: 'Guia', autonomia: 'guia', roteiroId: 'r1', executar },
      ],
    }),
  };
  servico.registrar(ficha);
  return { tabela, auditoria, servico, executar };
}

describe('DiagnosticoService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('alvo corrigido pela ficha vale para a execução e para a linha gravada', async () => {
    const { servico, tabela } = montar();
    servico.registrar({ id: 'aparelhos', alvos: ['morador'], conferir: async () => ({ alvo: { tipo: 'pessoa' as const, id: 99 }, rotulo: 'r', verificacoes: [], achados: [], correcoes: [] }) });
    await servico.executar('aparelhos', ctx(), alvo);
    expect(tabela.create.mock.calls[0][0].data).toMatchObject({ alvo_tipo: 'pessoa', alvo_id: 99 });
  });

  it('emite ids por execução e grava a linha', async () => {
    const { servico, tabela } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    expect(ex.id).toMatch(/^[0-9a-f]{32}$/);
    expect(ex.correcoes[0].id).toBe(`${ex.id}.reenviar`);
    expect(ex.correcoes[0].estado).toBe('oferecida');
    const data = tabela.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ id: ex.id, id_condominio: 1, ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 3, alvo_rotulo: 'João - 101', solicitante_tipo: 'porteiro', id_conversa: 77 });
    expect(JSON.parse(data.correcoes)).toHaveLength(3);
  });

  it('id vencido (15 min + 1 s) é recusado', async () => {
    const { servico, executar } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    jest.setSystemTime(AGORA.getTime() + 15 * 60_000 + 1000);
    const r = await servico.corrigir(ex.correcoes[0].id, ctx());
    expect(r.ok).toBe(false);
    expect(r.texto).toBe('Essa correção expirou; peça o diagnóstico de novo.');
    expect(executar).not.toHaveBeenCalled();
  });

  it('id desconhecido expira', async () => {
    const { servico } = montar();
    expect((await servico.corrigir('xx.reenviar', ctx())).ok).toBe(false);
  });

  it('outro condomínio -> 403', async () => {
    const { servico, executar } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    await expect(servico.corrigir(ex.correcoes[0].id, ctx(porteiro, 2))).rejects.toBeInstanceOf(ForbiddenException);
    expect(executar).not.toHaveBeenCalled();
  });

  it('porteiro + soSindico -> 403; síndico executa', async () => {
    const { servico, executar } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    await expect(servico.corrigir(ex.correcoes[1].id, ctx(porteiro))).rejects.toBeInstanceOf(ForbiddenException);
    expect(executar).not.toHaveBeenCalled();
    expect((await servico.corrigir(ex.correcoes[1].id, ctx(sindico))).ok).toBe(true);
  });

  it('I1 (20/12): correção com texto de confirmação só roda com `confirmado`; sem ele não executa nem marca falhou', async () => {
    const executar = jest.fn(async () => ({ ok: true, texto: 'Foto tirada.' }));
    const tabela = { create: jest.fn(async ({ data }: any) => data), updateMany: jest.fn(async () => ({ count: 1 })) };
    const servico = new DiagnosticoService({ diagnostico_Execucoes: tabela } as any, { registrar: jest.fn(async () => undefined) } as any);
    servico.registrar({
      id: 'pessoa', alvos: ['morador'],
      conferir: async () => ({
        rotulo: 'x', verificacoes: [], achados: [],
        correcoes: [{ codigo: 'tirar_foto:31:pessoa:40', titulo: 'Tirar a foto de Carla', autonomia: 'confirmar', confirmacao: 'A foto sai.', executar }],
      }),
    });
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const id = ex.correcoes[0].id;
    await expect(servico.corrigir(id, ctx())).resolves.toEqual({ ok: false, texto: TEXTO_PRECISA_CONFIRMAR, estado: 'oferecida' });
    await expect(servico.corrigir(id, { ...ctx(), confirmado: false })).resolves.toMatchObject({ ok: false, estado: 'oferecida' });
    expect(executar).not.toHaveBeenCalled();
    expect(tabela.updateMany).not.toHaveBeenCalled();
    await expect(servico.corrigir(id, { ...ctx(), confirmado: true })).resolves.toEqual({ ok: true, texto: 'Foto tirada.', estado: 'aplicada' });
    expect(executar).toHaveBeenCalledWith(porteiro);
  });

  it('correção sem texto de confirmação continua rodando sem `confirmado`', async () => {
    const { servico, executar } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    expect((await servico.corrigir(ex.correcoes[0].id, ctx())).ok).toBe(true);
    expect(executar).toHaveBeenCalledTimes(1);
  });

  it('clique duplo executa 1 vez', async () => {
    let liberar!: () => void;
    const executar = jest.fn(() => new Promise<{ ok: boolean; texto: string }>((res) => { liberar = () => res({ ok: true, texto: 'ok' }); }));
    const { servico } = montar(executar);
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const id = ex.correcoes[0].id;
    const a = servico.corrigir(id, ctx());
    const b = servico.corrigir(id, ctx());
    await Promise.resolve();
    liberar();
    await Promise.all([a, b]);
    const c = await servico.corrigir(id, ctx());
    expect(executar).toHaveBeenCalledTimes(1);
    expect(c.estado).toBe('aplicada');
  });

  it('guia não executa nada', async () => {
    const { servico, executar, auditoria } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const r = await servico.corrigir(ex.correcoes[2].id, ctx());
    expect(r.ok).toBe(false);
    expect(executar).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('conferir que lança vira nao_verificado e a execução existe', async () => {
    const { servico, tabela } = montar();
    servico.registrar({ id: 'aparelhos', alvos: ['morador'], conferir: async () => { throw new Error('boom'); } });
    const ex = await servico.executar('aparelhos', ctx(), alvo);
    expect(ex.verificacoes[0].estado).toBe('nao_verificado');
    expect(ex.correcoes).toEqual([]);
    expect(tabela.create).toHaveBeenCalledTimes(1);
  });

  it('teto de 30 s vira nao_verificado', async () => {
    const { servico } = montar();
    servico.registrar({ id: 'aparelhos', alvos: ['morador'], conferir: () => new Promise(() => undefined) });
    const p = servico.executar('aparelhos', ctx(), alvo);
    await jest.advanceTimersByTimeAsync(30_001);
    const ex = await p;
    expect(ex.verificacoes[0].estado).toBe('nao_verificado');
  });

  it('aplicar grava auditoria SUPORTE_IA e atualiza correcoes', async () => {
    const { servico, auditoria, tabela } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const r = await servico.corrigir(ex.correcoes[0].id, ctx());
    expect(r).toEqual({ ok: true, texto: 'Reenviado.', estado: 'aplicada' });
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
      acao: 'SUPORTE_IA', modulo: 'suporte-ia', id_condominio: 1, usuario_nome: 'Zé',
      detalhes: expect.objectContaining({ execucao: ex.id, codigo: 'reenviar', alvo }),
    }));
    const upd = tabela.updateMany.mock.calls[0] as any[];
    expect(JSON.parse(upd[0].data.correcoes)[0].estado).toBe('aplicada');
  });

  it('marcarResolveu grava 1/0 restrito ao condomínio', async () => {
    const { servico, tabela } = montar();
    await servico.marcarResolveu('abc', 1, true);
    expect(tabela.updateMany).toHaveBeenCalledWith({ where: { id: 'abc', id_condominio: 1 }, data: { resolveu: 1 } });
  });
  it('ia + soSindico -> 403; ia + confirmar -> 403 sem executor', async () => {
    const { servico, executar } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
    await expect(servico.corrigir(ex.correcoes[1].id, ctx(ia))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(servico.corrigir(ex.correcoes[0].id, ctx(ia))).rejects.toBeInstanceOf(ForbiddenException);
    expect(executar).not.toHaveBeenCalled();
  });

  it('ia nunca aplica pedir_foto_app (confirmar) -> 403', async () => {
    const executar = jest.fn(async () => ({ ok: true, texto: 'Pedido enviado.' }));
    const { servico } = montar(executar);
    servico.registrar({ id: 'aparelhos', alvos: ['morador'], conferir: async () => ({ rotulo: 'r', verificacoes: [], achados: [],
      correcoes: [{ codigo: 'pedir_foto_app', titulo: 'Pedir foto nova a Ana pelo app', autonomia: 'confirmar', executar }] }) });
    const ex = await servico.executar('aparelhos', ctx(), alvo);
    const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
    await expect(servico.corrigir(ex.correcoes[0].id, ctx(ia))).rejects.toBeInstanceOf(ForbiddenException);
    expect(executar).not.toHaveBeenCalled();
  });

  it('sistema + sozinha roda; operadora + soSindico roda', async () => {
    const executar = jest.fn(async () => ({ ok: true, texto: 'ok' }));
    const { servico } = montar(executar);
    servico.registrar({ id: 'aparelhos', alvos: ['morador'], conferir: async () => ({ rotulo: 'r', verificacoes: [], achados: [],
      correcoes: [{ codigo: 's', titulo: 'S', autonomia: 'sozinha', executar }] }) });
    const e2 = await servico.executar('aparelhos', ctx(), alvo);
    expect((await servico.corrigir(e2.correcoes[0].id, ctx({ tipo: 'sistema', id: null, nome: 'sys' }))).ok).toBe(true);
    const ex = await servico.executar('pessoa', ctx(), alvo);
    expect((await servico.corrigir(ex.correcoes[1].id, ctx({ tipo: 'operadora', id: 2, nome: 'Op' }))).ok).toBe(true);
  });

  it('auditoria que lança não muda o resultado', async () => {
    const { servico, auditoria } = montar();
    auditoria.registrar.mockRejectedValue(new Error('x'));
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const r = await servico.corrigir(ex.correcoes[0].id, ctx());
    expect(r.ok).toBe(true);
    expect(r.estado).toBe('aplicada');
  });

  it('executor que lança -> falhou, audita, e nova tentativa roda de novo', async () => {
    const executar = jest.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ ok: true, texto: 'ok' });
    const { servico, auditoria } = montar(executar);
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const r1 = await servico.corrigir(ex.correcoes[0].id, ctx());
    expect(r1).toMatchObject({ ok: false, estado: 'falhou' });
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    const r2 = await servico.corrigir(ex.correcoes[0].id, ctx());
    expect(r2).toMatchObject({ ok: true, estado: 'aplicada' });
    expect(executar).toHaveBeenCalledTimes(2);
  });

  it('marcarResolveu(false) grava 0', async () => {
    const { servico, tabela } = montar();
    await servico.marcarResolveu('abc', 1, false);
    expect(tabela.updateMany).toHaveBeenCalledWith({ where: { id: 'abc', id_condominio: 1 }, data: { resolveu: 0 } });
  });

  it('limparAntigas apaga envios antigos', async () => {
    const execucoes = { deleteMany: jest.fn(async () => ({ count: 2 })) };
    const envios = { deleteMany: jest.fn(async () => ({ count: 3 })) };
    const servico = new DiagnosticoService({ diagnostico_Execucoes: execucoes, diagnostico_Envios: envios } as any, {} as any);
    await expect(servico.limparAntigas(AGORA)).resolves.toBe(5);
    const corte: Date = (envios.deleteMany.mock.calls[0] as any)[0].where.criado_em.lt;
    expect(corte.toISOString()).toBe(new Date(AGORA.getTime() - 180 * 86_400_000).toISOString());
  });

  it('limparAntigas apaga passadas da varredura (saude_varreduras) com mais de 180 dias', async () => {
    const execucoes = { deleteMany: jest.fn(async () => ({ count: 2 })) };
    const envios = { deleteMany: jest.fn(async () => ({ count: 3 })) };
    const varreduras = { deleteMany: jest.fn(async () => ({ count: 4 })) };
    const servico = new DiagnosticoService(
      { diagnostico_Execucoes: execucoes, diagnostico_Envios: envios, saude_Varreduras: varreduras } as any,
      {} as any,
    );
    await expect(servico.limparAntigas(AGORA)).resolves.toBe(9);
    const corte: Date = (varreduras.deleteMany.mock.calls[0] as any)[0].where.iniciada_em.lt;
    expect(corte.toISOString()).toBe(new Date(AGORA.getTime() - 180 * 86_400_000).toISOString());
  });

  it('limparAntigas: falha nas passadas da varredura não impede o resto', async () => {
    const execucoes = { deleteMany: jest.fn(async () => ({ count: 2 })) };
    const envios = { deleteMany: jest.fn(async () => ({ count: 3 })) };
    const varreduras = { deleteMany: jest.fn(async () => { throw new Error('tabela ausente'); }) };
    const servico = new DiagnosticoService(
      { diagnostico_Execucoes: execucoes, diagnostico_Envios: envios, saude_Varreduras: varreduras } as any,
      {} as any,
    );
    await expect(servico.limparAntigas(AGORA)).resolves.toBe(5);
    expect(execucoes.deleteMany).toHaveBeenCalled();
    expect(envios.deleteMany).toHaveBeenCalled();
  });

  it('consultar devolve cópia da correção pública só do mesmo condomínio e dentro da validade', async () => {
    const { servico } = montar();
    const ex = await servico.executar('pessoa', ctx(), alvo);
    const c = servico.consultar(ex.correcoes[2].id, 1);
    expect(c).toMatchObject({ id: `${ex.id}.guia`, autonomia: 'guia', roteiroId: 'r1', estado: 'oferecida' });
    c!.estado = 'aplicada';
    expect(servico.consultar(ex.correcoes[2].id, 1)!.estado).toBe('oferecida');
    expect(servico.consultar(ex.correcoes[2].id, 2)).toBeNull();
    expect(servico.consultar('xx.guia', 1)).toBeNull();
    jest.setSystemTime(AGORA.getTime() + 15 * 60_000 + 1000);
    expect(servico.consultar(ex.correcoes[2].id, 1)).toBeNull();
  });

  describe('após reinício da API (correção fora da memória)', () => {
    /** Prisma falso com estado: a mesma "tabela" sobrevive à troca do serviço (o reinício). */
    function banco() {
      const linhas = new Map<string, any>();
      const tabela = {
        create: jest.fn(async ({ data }: any) => {
          linhas.set(data.id, { ...data, criada_em: new Date(Date.now()) });
          return data;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          const l = linhas.get(where.id);
          return l && (where.id_condominio === undefined || where.id_condominio === l.id_condominio) ? { ...l } : null;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const l = linhas.get(where.id);
          if (!l || l.id_condominio !== where.id_condominio) return { count: 0 };
          Object.assign(l, data);
          return { count: 1 };
        }),
      };
      return { linhas, tabela, prisma: { diagnostico_Execucoes: tabela } as any };
    }

    type Corr = { codigo: string; autonomia: 'confirmar' | 'guia'; soSindico?: boolean; titulo?: string; confirmacao?: string };
    const PADRAO: Corr[] = [
      { codigo: 'reenviar', autonomia: 'confirmar' },
      { codigo: 'so_sind', autonomia: 'confirmar', soSindico: true },
      { codigo: 'guia', autonomia: 'guia' },
    ];

    function servicoCom(prisma: any, opcoes: { correcoes?: Corr[]; executar?: jest.Mock; alvoEfetivo?: any } = {}) {
      const executar = opcoes.executar ?? jest.fn(async () => ({ ok: true, texto: 'Reenviado.' }));
      const auditoria: any = { registrar: jest.fn(async () => undefined) };
      const servico = new DiagnosticoService(prisma, auditoria);
      const conferir = jest.fn(async () => ({
        ...(opcoes.alvoEfetivo ? { alvo: opcoes.alvoEfetivo } : {}),
        rotulo: 'João - 101',
        verificacoes: [],
        achados: [],
        correcoes: (opcoes.correcoes ?? PADRAO).map((c) => ({
          codigo: c.codigo, titulo: c.titulo ?? c.codigo, autonomia: c.autonomia, soSindico: c.soSindico,
          ...(c.confirmacao ? { confirmacao: c.confirmacao } : {}),
          ...(c.autonomia === 'guia' ? { roteiroId: 'r1' } : { executar }),
        })),
      }));
      servico.registrar({ id: 'pessoa', alvos: ['morador'], conferir });
      return { servico, auditoria, conferir, executar };
    }

    async function diagnosticarEReiniciar(opcoes: Parameters<typeof servicoCom>[1] = {}) {
      const b = banco();
      const antes = servicoCom(b.prisma);
      const ex = await antes.servico.executar('pessoa', ctx(), alvo);
      // "Deploy": processo novo, memória vazia, mesmo banco.
      const depois = servicoCom(b.prisma, opcoes);
      return { ...b, ex, antes, depois };
    }

    const estadoNaLinha = (linhas: Map<string, any>, id: string, codigo: string) =>
      JSON.parse(linhas.get(id).correcoes).find((c: any) => c.codigo === codigo);

    it('aplica a correção conferindo a ficha de novo e grava o estado na linha original (sem linha nova)', async () => {
      const { ex, linhas, tabela, antes, depois } = await diagnosticarEReiniciar();
      jest.setSystemTime(AGORA.getTime() + 5 * 60_000);
      const r = await depois.servico.corrigir(ex.correcoes[0].id, ctx());
      expect(r).toEqual({ ok: true, texto: 'Reenviado.', estado: 'aplicada' });
      expect(depois.conferir).toHaveBeenCalledTimes(1);
      expect(depois.conferir).toHaveBeenCalledWith({ idCondominio: 1, quem: porteiro, idConversa: 77 }, alvo);
      expect(depois.executar).toHaveBeenCalledWith(porteiro);
      expect(antes.executar).not.toHaveBeenCalled();
      expect(tabela.create).toHaveBeenCalledTimes(1);
      expect(estadoNaLinha(linhas, ex.id, 'reenviar')).toMatchObject({ id: ex.correcoes[0].id, estado: 'aplicada', texto: 'Reenviado.' });
      expect(estadoNaLinha(linhas, ex.id, 'so_sind').estado).toBe('oferecida');
      expect(depois.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
        acao: 'SUPORTE_IA', id_condominio: 1,
        detalhes: expect.objectContaining({ execucao: ex.id, codigo: 'reenviar', alvo, reconstruida: true }),
      }));
      // Segundo clique: já está na memória, nada roda de novo.
      const r2 = await depois.servico.corrigir(ex.correcoes[0].id, ctx());
      expect(r2.estado).toBe('aplicada');
      expect(depois.conferir).toHaveBeenCalledTimes(1);
      expect(depois.executar).toHaveBeenCalledTimes(1);
      // Outra correção da mesma execução usa o mesmo JSON: a primeira continua 'aplicada' na linha.
      await depois.servico.corrigir(ex.correcoes[1].id, ctx(sindico));
      expect(estadoNaLinha(linhas, ex.id, 'reenviar').estado).toBe('aplicada');
      expect(estadoNaLinha(linhas, ex.id, 'so_sind').estado).toBe('aplicada');
    });

    it('a ficha não oferece mais a correção -> "A situação mudou"', async () => {
      const { ex, linhas, depois } = await diagnosticarEReiniciar({ correcoes: [{ codigo: 'guia', autonomia: 'guia' }] });
      const r = await depois.servico.corrigir(ex.correcoes[0].id, ctx());
      expect(r).toEqual({ ok: false, texto: 'A situação mudou; peça o diagnóstico de novo.', estado: 'oferecida' });
      expect(depois.executar).not.toHaveBeenCalled();
      expect(estadoNaLinha(linhas, ex.id, 'reenviar').estado).toBe('oferecida');
    });

    it('a ficha oferece o mesmo código com outro título no botão -> "A situação mudou"', async () => {
      const { ex, linhas, depois } = await diagnosticarEReiniciar({ correcoes: [{ codigo: 'reenviar', autonomia: 'confirmar', titulo: 'Apagar e recadastrar' }] });
      const r = await depois.servico.corrigir(ex.correcoes[0].id, ctx());
      expect(r).toEqual({ ok: false, texto: 'A situação mudou; peça o diagnóstico de novo.', estado: 'oferecida' });
      expect(depois.executar).not.toHaveBeenCalled();
      expect(estadoNaLinha(linhas, ex.id, 'reenviar').estado).toBe('oferecida');
    });

    it('a ficha passou a diagnosticar outro cadastro -> "A situação mudou"', async () => {
      const { ex, depois } = await diagnosticarEReiniciar({ alvoEfetivo: { tipo: 'pessoa', id: 99 } });
      expect((await depois.servico.corrigir(ex.correcoes[0].id, ctx())).texto).toBe('A situação mudou; peça o diagnóstico de novo.');
      expect(depois.executar).not.toHaveBeenCalled();
    });

    it('mais de 15 min, id inexistente ou código desconhecido -> expirou, sem conferir a ficha', async () => {
      const { ex, depois } = await diagnosticarEReiniciar();
      const expirou = 'Essa correção expirou; peça o diagnóstico de novo.';
      expect((await depois.servico.corrigir(`${'0'.repeat(32)}.reenviar`, ctx())).texto).toBe(expirou);
      expect((await depois.servico.corrigir(`${ex.id}.nao_existe`, ctx())).texto).toBe(expirou);
      expect((await depois.servico.corrigir('lixo', ctx())).texto).toBe(expirou);
      jest.setSystemTime(AGORA.getTime() + 15 * 60_000 + 1000);
      expect(await depois.servico.corrigir(ex.correcoes[0].id, ctx())).toEqual({ ok: false, texto: expirou, estado: 'falhou' });
      expect(depois.conferir).not.toHaveBeenCalled();
      expect(depois.executar).not.toHaveBeenCalled();
    });

    it('outro condomínio -> 403, sem conferir a ficha', async () => {
      const { ex, depois } = await diagnosticarEReiniciar();
      await expect(depois.servico.corrigir(ex.correcoes[0].id, ctx(porteiro, 2))).rejects.toBeInstanceOf(ForbiddenException);
      expect(depois.conferir).not.toHaveBeenCalled();
      expect(depois.executar).not.toHaveBeenCalled();
    });

    it('porteiro + soSindico -> 403 também na reconstrução; síndico aplica', async () => {
      const { ex, linhas, depois } = await diagnosticarEReiniciar();
      await expect(depois.servico.corrigir(ex.correcoes[1].id, ctx(porteiro))).rejects.toBeInstanceOf(ForbiddenException);
      expect(depois.conferir).not.toHaveBeenCalled();
      expect((await depois.servico.corrigir(ex.correcoes[1].id, ctx(sindico))).ok).toBe(true);
      expect(estadoNaLinha(linhas, ex.id, 'so_sind').estado).toBe('aplicada');
      // Já na memória: o porteiro continua recusado.
      await expect(depois.servico.corrigir(ex.correcoes[1].id, ctx(porteiro))).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('correção que ficou "só síndico" desde o diagnóstico recusa o porteiro', async () => {
      const { ex, depois } = await diagnosticarEReiniciar({ correcoes: [{ codigo: 'reenviar', autonomia: 'confirmar', soSindico: true }] });
      await expect(depois.servico.corrigir(ex.correcoes[0].id, ctx(porteiro))).rejects.toBeInstanceOf(ForbiddenException);
      expect(depois.executar).not.toHaveBeenCalled();
    });

    it('I1: na reconstrução, correção com confirmação sem `confirmado` responde "recarregue" sem conferir a ficha nem executar', async () => {
      const COM: Corr[] = [{ codigo: 'tirar_foto:31:pessoa:40', autonomia: 'confirmar', confirmacao: 'A foto sai.' }];
      const b = banco();
      const antes = servicoCom(b.prisma, { correcoes: COM });
      const ex = await antes.servico.executar('pessoa', ctx(), alvo);
      const depois = servicoCom(b.prisma, { correcoes: COM });
      const id = ex.correcoes[0].id;
      await expect(depois.servico.corrigir(id, ctx())).resolves.toEqual({ ok: false, texto: TEXTO_PRECISA_CONFIRMAR, estado: 'oferecida' });
      expect(depois.conferir).not.toHaveBeenCalled();
      expect(depois.executar).not.toHaveBeenCalled();
      expect(estadoNaLinha(b.linhas, ex.id, 'tirar_foto:31:pessoa:40').estado).toBe('oferecida');
      await expect(depois.servico.corrigir(id, { ...ctx(), confirmado: true })).resolves.toMatchObject({ ok: true, estado: 'aplicada' });
      expect(depois.executar).toHaveBeenCalledTimes(1);
    });

    it('já aplicada antes do reinício: responde aplicada sem conferir nem executar', async () => {
      const b = banco();
      const antes = servicoCom(b.prisma);
      const ex = await antes.servico.executar('pessoa', ctx(), alvo);
      await antes.servico.corrigir(ex.correcoes[0].id, ctx());
      const depois = servicoCom(b.prisma);
      expect(await depois.servico.corrigir(ex.correcoes[0].id, ctx())).toEqual({ ok: true, texto: 'Reenviado.', estado: 'aplicada' });
      expect(depois.conferir).not.toHaveBeenCalled();
      expect(depois.executar).not.toHaveBeenCalled();
    });

    it('clique duplo concorrente na reconstrução confere a ficha e executa uma vez só', async () => {
      let liberar!: () => void;
      const executar = jest.fn(() => new Promise<{ ok: boolean; texto: string }>((res) => { liberar = () => res({ ok: true, texto: 'ok' }); }));
      const { ex, linhas, depois } = await diagnosticarEReiniciar({ executar });
      const id = ex.correcoes[0].id;
      const a = depois.servico.corrigir(id, ctx());
      const b = depois.servico.corrigir(id, ctx());
      await jest.advanceTimersByTimeAsync(0);
      expect(executar).toHaveBeenCalledTimes(1);
      liberar();
      const [ra, rb] = await Promise.all([a, b]);
      expect([ra.texto, rb.texto].sort()).toEqual(['Essa correção já está em andamento.', 'ok']);
      expect(depois.conferir).toHaveBeenCalledTimes(1);
      expect(executar).toHaveBeenCalledTimes(1);
      expect(estadoNaLinha(linhas, ex.id, 'reenviar').estado).toBe('aplicada');
    });
  });
});
