import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { nomeDoLockMysql } from '../common/lock-distribuido';
import { SuportePedidosService } from './suporte-pedidos.service';

const AGORA = new Date('2026-12-15T12:00:00.000Z');

function montar() {
  const tabela = {
    create: jest.fn(async ({ data }: any) => ({ ...data })),
    findFirst: jest.fn(async (): Promise<any> => null),
    findMany: jest.fn(async (): Promise<any[]> => []),
    findUnique: jest.fn(async (): Promise<any> => null),
    updateMany: jest.fn(async (): Promise<any> => ({ count: 1 })),
    deleteMany: jest.fn(async (): Promise<any> => ({ count: 0 })),
  };
  const prisma: any = { suporte_Pedidos: tabela };
  prisma.facial_Devices = { findFirst: jest.fn(async (): Promise<any> => ({ nome: 'Portão Social' })) };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  return { tabela, auditoria, servico: new SuportePedidosService(prisma, auditoria) };
}

const solicitante = { tipo: 'operadora' as const, id: 7, nome: 'Ana' };

describe('SuportePedidosService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    jest.useFakeTimers({ now: AGORA });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('criar', () => {
    it('grava pendente, expira em 120 s e usa id hex de 32', async () => {
      const { tabela, servico } = montar();
      const { pedido, reaproveitado } = await servico.criar({
        idCondominio: 1, acao: 'agente.registros', args: { linhas: 10 }, solicitante, canal: 'crm',
      });
      expect(reaproveitado).toBe(false);
      const data = tabela.create.mock.calls[0][0].data;
      expect(data.status).toBe('pendente');
      expect(data.id).toMatch(/^[0-9a-f]{32}$/);
      expect(data.expira_em.getTime() - data.criado_em.getTime()).toBe(120_000);
      expect(data.args).toBe('{"linhas":10}');
      expect(data.solicitante_nome).toBe('Ana');
      expect(pedido.args).toEqual({ linhas: 10 });
    });

    it('devolve o pedido em curso igual, sem criar outro', async () => {
      const { tabela, servico } = montar();
      tabela.findFirst.mockResolvedValue({ id: 'abc', args: null, resultado: null, status: 'entregue' });
      const r = await servico.criar({ idCondominio: 1, acao: 'agente.reiniciar', solicitante, canal: 'crm' });
      expect(r.reaproveitado).toBe(true);
      expect(r.pedido.id).toBe('abc');
      expect(tabela.create).not.toHaveBeenCalled();
      expect(tabela.findFirst.mock.calls[0][0].where).toMatchObject({
        id_condominio: 1, acao: 'agente.reiniciar', id_device: null, status: { in: ['pendente', 'entregue'] },
      });
    });
  });

  describe('criar sob lock', () => {
    function comTransacao(obtem: boolean) {
      const { tabela, servico } = montar();
      const queryRaw = jest.fn(async () => [{ ok: obtem ? 1 : 0 }]);
      const prisma: any = (servico as any).prisma;
      prisma.$transaction = jest.fn(async (fn: any) => fn({ $queryRaw: queryRaw }));
      return { tabela, servico, queryRaw };
    }

    it('usa o lock por condomínio, ação e aparelho', async () => {
      const { servico, queryRaw } = comTransacao(true);
      await servico.criar({ idCondominio: 3, acao: 'agente.reiniciar', idDevice: 9, solicitante, canal: 'crm' });
      const chamada: any[] = (queryRaw.mock.calls as any[][])[0];
      expect(chamada[1]).toBe(nomeDoLockMysql('suporte:criar:3:agente.reiniciar:9'));
    });

    it('sem o lock, devolve o pedido em curso sem criar', async () => {
      const { tabela, servico } = comTransacao(false);
      tabela.findFirst.mockResolvedValue({ id: 'abc', args: null, resultado: null });
      const r = await servico.criar({ idCondominio: 1, acao: 'agente.reiniciar', solicitante, canal: 'crm' });
      expect(r).toMatchObject({ reaproveitado: true, pedido: { id: 'abc' } });
      expect(tabela.create).not.toHaveBeenCalled();
    });

    it('erro real do banco dentro do lock propaga (não vira 503)', async () => {
      const { tabela, servico } = comTransacao(true);
      tabela.create.mockRejectedValue(new Error('db caiu'));
      await expect(servico.criar({ idCondominio: 1, acao: 'agente.reiniciar', solicitante, canal: 'crm' }))
        .rejects.toThrow('db caiu');
    });

    it('sem o lock e sem pedido em curso, falha com 503', async () => {
      const { servico } = comTransacao(false);
      await expect(servico.criar({ idCondominio: 1, acao: 'agente.reiniciar', solicitante, canal: 'crm' }))
        .rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('pegarParaAgente', () => {
    it('entrega só quem ganhou o updateMany e calcula ttl_ms', async () => {
      const { tabela, servico } = montar();
      tabela.findMany.mockResolvedValue([
        { id: 'a', acao: 'agente.registros', args: '{"linhas":5}' },
        { id: 'b', acao: 'agente.reiniciar', args: null },
        { id: 'c', acao: 'agente.fila_ver', args: null },
      ]);
      tabela.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });
      const r = await servico.pegarParaAgente(1);
      expect(r).toEqual([
        { id: 'a', acao: 'agente.registros', args: { linhas: 5 }, ttl_ms: 57_000 },
        { id: 'c', acao: 'agente.fila_ver', args: null, ttl_ms: 57_000 },
      ]);
      expect(tabela.updateMany.mock.calls[0][0]).toEqual({
        where: { id: 'a', status: 'pendente' },
        data: { status: 'entregue', entregue_em: AGORA, expira_em: new Date(AGORA.getTime() + 60_000) },
      });
      expect(tabela.updateMany.mock.calls[1][0].data.expira_em).toEqual(new Date(AGORA.getTime() + 360_000));
    });

    it('só busca ações de executor agente', async () => {
      const { tabela, servico } = montar();
      await servico.pegarParaAgente(1, 2);
      const args = tabela.findMany.mock.calls[0][0];
      expect(args.take).toBe(2);
      expect(args.where.status).toBe('pendente');
      const acoes: string[] = args.where.acao.in;
      expect(acoes).toEqual(expect.arrayContaining(['agente.registros', 'agente.reiniciar', 'agente.fila_ver']));
      expect(acoes).not.toContain('aparelho.ping');
      expect(acoes).not.toContain('agente.estado');
    });
  });

  describe('registrarResultado', () => {
    it('false quando não está entregue ou é de outro condomínio (nada atualizado)', async () => {
      const { tabela, servico } = montar();
      tabela.updateMany.mockResolvedValue({ count: 0 });
      expect(await servico.registrarResultado(2, 'x', { ok: true })).toBe(false);
      expect(tabela.updateMany.mock.calls[0][0].where).toEqual({ id: 'x', id_condominio: 2, status: 'entregue' });
    });

    it('pedido expirado: false e a condição exige status entregue', async () => {
      const { tabela, servico } = montar();
      tabela.updateMany.mockResolvedValue({ count: 0 });
      expect(await servico.registrarResultado(1, 'exp', { ok: true })).toBe(false);
      expect(tabela.updateMany.mock.calls[0][0].where.status).toBe('entregue');
    });

    it('resultado acima de 1 MB vira falhou, sem resultado', async () => {
      const { tabela, servico } = montar();
      await servico.registrarResultado(1, 'x', { ok: true, dados: 'a'.repeat(1_048_576) });
      expect(tabela.updateMany.mock.calls[0][0].data).toMatchObject({
        status: 'falhou', resultado: null, erro: 'resultado grande demais',
      });
      await servico.concluir('y', { ok: true, dados: 'a'.repeat(1_048_576) });
      expect(tabela.updateMany.mock.calls[1][0].data.erro).toBe('resultado grande demais');
    });

    it('ok grava concluido com resultado em JSON', async () => {
      const { tabela, servico } = montar();
      expect(await servico.registrarResultado(1, 'x', { ok: true, dados: { n: 1 } })).toBe(true);
      const data = tabela.updateMany.mock.calls[0][0].data;
      expect(data).toMatchObject({ status: 'concluido', resultado: '{"n":1}', concluido_em: AGORA });
    });

    it('falha grava falhou com erro cortado em 500', async () => {
      const { tabela, servico } = montar();
      await servico.registrarResultado(1, 'x', { ok: false, erro: 'e'.repeat(900) });
      const data = tabela.updateMany.mock.calls[0][0].data;
      expect(data.status).toBe('falhou');
      expect(data.erro).toHaveLength(500);
    });
  });

  describe('concluir', () => {
    it('grava o resultado sem exigir condomínio', async () => {
      const { tabela, servico } = montar();
      await servico.concluir('x', { ok: true, dados: [1] });
      const arg = tabela.updateMany.mock.calls[0][0];
      expect(arg.where).toEqual({ id: 'x', status: { in: ['pendente', 'entregue'] } });
      expect(arg.data).toMatchObject({ status: 'concluido', resultado: '[1]' });
    });
  });

  describe('obter e listar', () => {
    it('obter parseia args/resultado e respeita o condomínio', async () => {
      const { tabela, servico } = montar();
      tabela.findFirst.mockResolvedValue({ id: 'x', args: '{"a":1}', resultado: '{"b":2}' });
      const p = await servico.obter(1, 'x');
      expect(p).toMatchObject({ args: { a: 1 }, resultado: { b: 2 } });
      expect(tabela.findFirst.mock.calls[0][0].where).toEqual({ id: 'x', id_condominio: 1 });
    });

    it('listar ordena do mais novo e limita', async () => {
      const { tabela, servico } = montar();
      tabela.findMany.mockResolvedValue([{ id: 'x', args: null }]);
      const lista = await servico.listar(1, 10);
      expect(lista).toHaveLength(1);
      expect(lista[0].resultado).toBeNull();
      expect(tabela.findMany.mock.calls[0][0].select.resultado).toBeUndefined();
      expect(tabela.findMany.mock.calls[0][0]).toMatchObject({
        where: { id_condominio: 1 }, orderBy: { criado_em: 'desc' }, take: 10,
      });
    });
  });

  describe('aberturaIncertaRecente', () => {
    it('procura falhou+incerto concluído nos últimos 30 s do aparelho', async () => {
      const { tabela, servico } = montar();
      tabela.findFirst.mockResolvedValue({ id: 'a' });
      expect(await servico.aberturaIncertaRecente(1, 20)).toBe(true);
      const w = tabela.findFirst.mock.calls[0][0].where;
      expect(w).toMatchObject({ id_condominio: 1, id_device: 20, acao: 'aparelho.abrir_porta_teste', status: 'falhou' });
      expect(w.concluido_em.gt).toEqual(new Date(AGORA.getTime() - 30_000));
      tabela.findFirst.mockResolvedValue(null);
      expect(await servico.aberturaIncertaRecente(1, 20)).toBe(false);
    });
  });

  describe('retenção agendada', () => {
    it('limpar roda via warm-up de 3 min e depois a cada 1 h (lock com intervalo de 6 h)', async () => {
      const { servico } = montar();
      const limpar = jest.spyOn(servico, 'limpar').mockResolvedValue(undefined);
      servico.onModuleInit();
      await jest.advanceTimersByTimeAsync(3 * 60_000 + 10);
      expect(limpar).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(3600_000);
      expect(limpar.mock.calls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('expirarVencidos', () => {
    it('pendente vira "agente offline" e entregue vira "sem resposta do agente"', async () => {
      const { tabela, servico } = montar();
      tabela.updateMany.mockResolvedValueOnce({ count: 2 }).mockResolvedValueOnce({ count: 1 });
      expect(await servico.expirarVencidos(AGORA)).toBe(3);
      const [pend, entr] = tabela.updateMany.mock.calls.map((c: any) => c[0]);
      expect(pend.where).toEqual({ status: 'pendente', expira_em: { lt: AGORA } });
      expect(pend.data).toMatchObject({ status: 'expirado', erro: 'agente offline' });
      expect(entr.where).toEqual({ status: 'entregue', expira_em: { lt: AGORA } });
      expect(entr.data).toMatchObject({ status: 'expirado', erro: 'sem resposta do agente' });
    });
  });

  describe('limpar', () => {
    it('apaga com mais de 90 dias e descarta resultado de registros com mais de 7', async () => {
      const { tabela, servico } = montar();
      await servico.limpar(AGORA);
      expect(tabela.deleteMany).toHaveBeenCalledWith({
        where: { criado_em: { lt: new Date(AGORA.getTime() - 90 * 86_400_000) } },
      });
      expect(tabela.updateMany).toHaveBeenCalledWith({
        where: {
          acao: { in: ['agente.registros', 'conferencia.ver', 'conferencia.corrigir'] },
          criado_em: { lt: new Date(AGORA.getTime() - 7 * 86_400_000) },
          resultado: { not: null },
        },
        data: { resultado: null, erro: 'descartado' },
      });
    });
  });

  describe('auditoria da conclusão e marcarEntregue', () => {
    const linha = (extra: any = {}) => ({
      id: 'p1', id_condominio: 1, id_device: 20, acao: 'aparelho.ping', status: 'concluido', erro: null,
      solicitante_id: 7, solicitante_nome: 'Ana', ...extra,
    });
    it.each(['registrarResultado', 'concluir'])('%s vencedor audita uma vez', async metodo => {
      const { tabela, servico, auditoria } = montar();
      tabela.findFirst.mockResolvedValue(linha());
      if (metodo === 'concluir') await servico.concluir('p1', { ok: true });
      else await servico.registrarResultado(1, 'p1', { ok: true });
      expect(auditoria.registrar).toHaveBeenCalledTimes(1);
      expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
        acao: 'SUPORTE_REMOTO', modulo: 'suporte-remoto', id_condominio: 1, entidade_id: 20, autor_id: 7, autor_tipo: 'crm_admin',
        usuario_nome: 'Ana', descricao: 'Suporte Prestare testou a conexão do aparelho Portão Social',
        detalhes: { pedido: 'p1', acao: 'aparelho.ping', id_device: 20, ok: true },
      }));
    });
    it.each(['registrarResultado', 'concluir'])('%s perdedor (count 0) não audita', async metodo => {
      const { tabela, servico, auditoria } = montar();
      tabela.updateMany.mockResolvedValue({ count: 0 });
      const r = metodo === 'concluir' ? await servico.concluir('p1', { ok: true }) : await servico.registrarResultado(1, 'p1', { ok: true });
      expect(r).toBe(false);
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });
    it('falha vira frase com o motivo', async () => {
      const { tabela, servico, auditoria } = montar();
      tabela.findFirst.mockResolvedValue(linha({ status: 'falhou', erro: 'sem resposta', acao: 'agente.reiniciar', id_device: null }));
      await servico.registrarResultado(1, 'p1', { ok: false, erro: 'sem resposta' });
      expect(auditoria.registrar.mock.calls[0][0].descricao).toBe('Suporte Prestare pediu o reinício do agente (falhou: sem resposta)');
    });
    it('conferencia.corrigir audita com as contagens do resultado', async () => {
      const { tabela, servico, auditoria } = montar();
      tabela.findFirst.mockResolvedValue(linha({ acao: 'conferencia.corrigir', resultado: JSON.stringify({ regravadas: 3, removidas: 2 }) }));
      await servico.concluir('p1', { ok: true, dados: { regravadas: 3, removidas: 2 } });
      expect(auditoria.registrar.mock.calls[0][0].descricao).toBe('Suporte Prestare corrigiu os cadastros do aparelho Portão Social (3 regravados, 2 removidos)');
    });
    it('conferencia.corrigir que falhou no meio audita o erro com as contagens', async () => {
      const { tabela, servico, auditoria } = montar();
      tabela.findFirst.mockResolvedValue(linha({
        acao: 'conferencia.corrigir', status: 'falhou', erro: 'falha ao remover as sobras',
        resultado: JSON.stringify({ regravadas: 4, removidas: 0, revogadas: 1 }),
      }));
      await servico.concluir('p1', { ok: false, erro: 'falha ao remover as sobras', dados: { regravadas: 4, removidas: 0, revogadas: 1 } });
      expect(auditoria.registrar.mock.calls[0][0].descricao)
        .toBe('Suporte Prestare pediu a correção dos cadastros do aparelho Portão Social (falhou: falha ao remover as sobras; 4 regravados, 0 removidos, 1 revogados)');
    });
    it('marcarEntregue move pendente para entregue com o prazo da ação', async () => {
      const { tabela, servico } = montar();
      tabela.findFirst.mockResolvedValue({ id: 'p1', acao: 'rede.procurar' });
      expect(await servico.marcarEntregue('p1')).toBe(true);
      const arg = tabela.updateMany.mock.calls[0][0];
      expect(arg.where).toEqual({ id: 'p1', status: 'pendente' });
      expect(arg.data.status).toBe('entregue');
      expect(arg.data.expira_em.getTime() - arg.data.entregue_em.getTime()).toBe(300_000);
    });
  });
});
