import { ForbiddenException, Logger } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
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
});
