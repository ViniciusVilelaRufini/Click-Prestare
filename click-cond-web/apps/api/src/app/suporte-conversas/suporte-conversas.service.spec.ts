import { BadRequestException, HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { nomeDoLockMysql } from '../common/lock-distribuido';
import { SuporteConversasService } from './suporte-conversas.service';

const AGORA = new Date('2026-12-15T12:00:00.000Z');
const DIA_MS = 86_400_000;

function montar() {
  const conversas = {
    create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
    findFirst: jest.fn(async (): Promise<any> => null),
    findMany: jest.fn(async (): Promise<any[]> => []),
    updateMany: jest.fn(async (): Promise<any> => ({ count: 1 })),
    update: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
    deleteMany: jest.fn(async (): Promise<any> => ({ count: 0 })),
  };
  const mensagens = {
    create: jest.fn(async ({ data }: any) => ({ id: 10, ...data })),
    findMany: jest.fn(async (): Promise<any[]> => []),
    count: jest.fn(async (): Promise<number> => 0),
    updateMany: jest.fn(async (): Promise<any> => ({ count: 0 })),
    groupBy: jest.fn(async (): Promise<any[]> => []),
  };
  const prisma: any = { suporte_Conversas: conversas, suporte_Mensagens: mensagens };
  return { conversas, mensagens, prisma, servico: new SuporteConversasService(prisma) };
}

const porteiro = { tipo: 'funcionario_portaria' as const, id: 5, nome: 'Carlos' };
const primeira = { texto: 'Preciso de ajuda', contexto: { rota: '/portaria' } };
const op = { id: 7, nome: 'Ana' };

describe('SuporteConversasService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  describe('abrirOuAtual', () => {
    it('sem conversa aberta cria conversa aberta e a 1a mensagem do autor', async () => {
      const { conversas, mensagens, servico } = montar();
      const r = await servico.abrirOuAtual(3, porteiro, primeira);
      expect(r.nova).toBe(true);
      expect(conversas.create.mock.calls[0][0].data).toMatchObject({
        id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, aberta_por_nome: 'Carlos', status: 'aberta',
      });
      expect(JSON.parse(conversas.create.mock.calls[0][0].data.contexto)).toEqual({ rota: '/portaria' });
      expect(mensagens.create.mock.calls[0][0].data).toMatchObject({
        id_conversa: 1, autor_tipo: 'porteiro', autor_id: 5, autor_nome: 'Carlos', tipo: 'texto', texto: 'Preciso de ajuda',
      });
    });

    it('com conversa aberta ou em atendimento do mesmo abridor devolve a existente e acrescenta a mensagem', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue({ id: 42, status: 'em_atendimento', contexto: null });
      const r = await servico.abrirOuAtual(3, porteiro, primeira);
      expect(r.nova).toBe(false);
      expect(r.conversa.id).toBe(42);
      expect(conversas.create).not.toHaveBeenCalled();
      expect(conversas.findFirst.mock.calls[0][0].where).toMatchObject({
        id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: { in: ['aberta', 'em_atendimento'] },
      });
      expect(mensagens.create.mock.calls[0][0].data).toMatchObject({ id_conversa: 42, texto: 'Preciso de ajuda' });
    });

    it('outro condomínio ou outro porteiro procura em outra chave', async () => {
      const { conversas, servico } = montar();
      await servico.abrirOuAtual(3, porteiro, primeira);
      await servico.abrirOuAtual(4, porteiro, primeira);
      await servico.abrirOuAtual(3, { ...porteiro, id: 6 }, primeira);
      const wheres = conversas.findFirst.mock.calls.map((c: any) => c[0].where);
      expect(wheres[0]).toMatchObject({ id_condominio: 3, aberta_por_id: 5 });
      expect(wheres[1]).toMatchObject({ id_condominio: 4, aberta_por_id: 5 });
      expect(wheres[2]).toMatchObject({ id_condominio: 3, aberta_por_id: 6 });
      expect(conversas.create).toHaveBeenCalledTimes(3);
    });

    it('resolvida não conta: a próxima abertura cria outra (a busca só olha aberta/em_atendimento)', async () => {
      const { conversas, servico } = montar();
      const r = await servico.abrirOuAtual(3, porteiro, primeira);
      expect(r.nova).toBe(true);
      expect(conversas.findFirst.mock.calls[0][0].where.status).toEqual({ in: ['aberta', 'em_atendimento'] });
    });

    it('síndico grava autor_tipo sindico', async () => {
      const { mensagens, servico } = montar();
      await servico.abrirOuAtual(3, { tipo: 'sindico', id: 9, nome: 'Marta' }, primeira);
      expect(mensagens.create.mock.calls[0][0].data.autor_tipo).toBe('sindico');
    });

    describe('sob lock (duas abas ao mesmo tempo)', () => {
      function comTransacao(obtem: boolean) {
        const m = montar();
        const queryRaw = jest.fn(async () => [{ ok: obtem ? 1 : 0 }]);
        m.prisma.$transaction = jest.fn(async (fn: any) => fn({ $queryRaw: queryRaw }));
        return { ...m, queryRaw };
      }

      it('usa o lock por condomínio, tipo e id de quem abriu', async () => {
        const { servico, queryRaw } = comTransacao(true);
        await servico.abrirOuAtual(3, porteiro, primeira);
        const chamada: any[] = (queryRaw.mock.calls as any[][])[0];
        expect(chamada[1]).toBe(nomeDoLockMysql('suporte-conversa:3:funcionario_portaria:5'));
      });

      it('429 de dentro do lock é propagado uma vez, sem mensagem duplicada', async () => {
        const { conversas, mensagens, servico } = comTransacao(true);
        conversas.findFirst.mockResolvedValue({ id: 42, status: 'aberta', contexto: null });
        mensagens.count.mockResolvedValue(20);
        const erro: any = await servico.abrirOuAtual(3, porteiro, primeira).catch(e => e);
        expect(erro).toBeInstanceOf(HttpException);
        expect(erro.getStatus()).toBe(429);
        expect(mensagens.count).toHaveBeenCalledTimes(1);
        expect(mensagens.create).not.toHaveBeenCalled();
      });

      it('erro do banco no create é propagado (não vira 503)', async () => {
        const { conversas, servico } = comTransacao(true);
        conversas.create.mockRejectedValue(new Error('db caiu'));
        await expect(servico.abrirOuAtual(3, porteiro, primeira)).rejects.toThrow('db caiu');
      });

      it('sem o lock, devolve a conversa existente sem criar outra', async () => {
        const { conversas, servico } = comTransacao(false);
        conversas.findFirst.mockResolvedValue({ id: 42, status: 'aberta', contexto: null });
        const r = await servico.abrirOuAtual(3, porteiro, primeira);
        expect(r).toMatchObject({ nova: false, conversa: { id: 42 } });
        expect(conversas.create).not.toHaveBeenCalled();
      });

      it('sem o lock e sem conversa, falha com 503', async () => {
        const { servico } = comTransacao(false);
        await expect(servico.abrirOuAtual(3, porteiro, primeira)).rejects.toBeInstanceOf(ServiceUnavailableException);
      });
    });

    it('contexto acima de 8 KB é cortado (erros primeiro) antes de gravar', async () => {
      const { conversas, servico } = montar();
      const erros = Array.from({ length: 30 }, (_, i) => `erro ${i} ` + 'x'.repeat(400));
      await servico.abrirOuAtual(3, porteiro, {
        texto: 'oi',
        contexto: { rota: '/portaria', versao_console: '1.2', navegador: 'Chrome ' + 'n'.repeat(3000), erros, agente_online: true },
      });
      const gravado = conversas.create.mock.calls[0][0].data.contexto as string;
      expect(Buffer.byteLength(gravado, 'utf8')).toBeLessThanOrEqual(8192);
      const obj = JSON.parse(gravado);
      expect(obj.rota).toBe('/portaria');
      expect(obj.agente_online).toBe(true);
      expect(obj.erros.length).toBeLessThan(20);
      expect(obj.erros[0].length).toBeLessThanOrEqual(300);
    });

    it('contexto guarda só as chaves conhecidas', async () => {
      const { conversas, servico } = montar();
      await servico.abrirOuAtual(3, porteiro, { texto: 'oi', contexto: { rota: '/x', token: 'segredo', erros: ['a'] } });
      expect(JSON.parse(conversas.create.mock.calls[0][0].data.contexto)).toEqual({ rota: '/x', erros: ['a'] });
    });

    it('texto vazio ou longo demais é 400 e nada é criado', async () => {
      const { conversas, servico } = montar();
      await expect(servico.abrirOuAtual(3, porteiro, { texto: '  ', contexto: {} })).rejects.toBeInstanceOf(BadRequestException);
      expect(conversas.create).not.toHaveBeenCalled();
    });
  });

  describe('atual', () => {
    it('procura aberta/em_atendimento do abridor, a mais antiga primeiro', async () => {
      const { conversas, servico } = montar();
      conversas.findFirst.mockResolvedValue({ id: 3, contexto: '{"rota":"/x"}' });
      const c = await servico.atual(3, porteiro);
      expect(c?.contexto).toEqual({ rota: '/x' });
      expect(conversas.findFirst.mock.calls[0][0]).toMatchObject({ orderBy: { id: 'asc' } });
    });
    it('sem conversa devolve null', async () => {
      const { servico } = montar();
      expect(await servico.atual(3, porteiro)).toBeNull();
    });
    it('sem aberta, devolve a resolvida há < 24 h com resposta da operadora não lida pelo console', async () => {
      const { conversas, servico } = montar();
      conversas.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 8, status: 'resolvida', contexto: null });
      const c = await servico.atual(3, porteiro);
      expect(c?.id).toBe(8);
      const q = conversas.findFirst.mock.calls[1][0];
      expect(q.where).toMatchObject({
        id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'resolvida',
        resolvida_em: { gte: new Date(AGORA.getTime() - DIA_MS) },
        mensagens: { some: { autor_tipo: 'operadora', lida_em: null } },
      });
      expect(q.orderBy).toEqual({ id: 'desc' });
    });
    it('com aberta, nem consulta a resolvida', async () => {
      const { conversas, servico } = montar();
      conversas.findFirst.mockResolvedValue({ id: 3, contexto: null });
      await servico.atual(3, porteiro);
      expect(conversas.findFirst).toHaveBeenCalledTimes(1);
    });
  });

  describe('retenção (onModuleInit)', () => {
    it('warm-up de 3 min e depois tick de 1 h (o lock com intervalo de 6 h limita a execução)', async () => {
      const { servico } = montar();
      const limpar = jest.spyOn(servico, 'limparAntigas').mockResolvedValue(0);
      servico.onModuleInit();
      await jest.advanceTimersByTimeAsync(3 * 60_000 - 1000);
      expect(limpar).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(2000);
      expect(limpar).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(3600_000);
      expect(limpar.mock.calls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('mensagens', () => {
    it('ordena por id, máx. 200, e filtra depois de', async () => {
      const { mensagens, servico } = montar();
      await servico.mensagens(5, 30);
      expect(mensagens.findMany.mock.calls[0][0]).toMatchObject({
        where: { id_conversa: 5, id: { gt: 30 } }, orderBy: { id: 'asc' }, take: 200,
      });
    });
    it('sem depoisDe não filtra por id e devolve as 200 MAIS RECENTES em ordem cronológica', async () => {
      const { mensagens, servico } = montar();
      mensagens.findMany.mockResolvedValue([{ id: 9 }, { id: 8 }, { id: 7 }]);
      const r = await servico.mensagens(5);
      expect(mensagens.findMany.mock.calls[0][0]).toMatchObject({ where: { id_conversa: 5 }, orderBy: { id: 'desc' }, take: 200 });
      expect(r.map((m: any) => m.id)).toEqual([7, 8, 9]);
    });
  });

  describe('enviar', () => {
    beforeEach(() => undefined);
    function conversaAberta(m: ReturnType<typeof montar>, status = 'aberta') {
      m.conversas.findFirst.mockResolvedValue({ id: 1, status });
    }

    it.each(['   ', 'a'.repeat(2001)])('texto inválido (%#) é 400', async (texto) => {
      const m = montar();
      conversaAberta(m);
      await expect(m.servico.enviar(1, { tipo: 'porteiro', id: 5, nome: 'C' }, texto)).rejects.toThrow('mensagem vazia ou longa demais');
      expect(m.mensagens.create).not.toHaveBeenCalled();
    });

    it('aceita 2000 caracteres e grava o texto aparado', async () => {
      const m = montar();
      conversaAberta(m);
      await m.servico.enviar(1, { tipo: 'porteiro', id: 5, nome: 'C' }, `  ${'a'.repeat(2000)}  `);
      expect(m.mensagens.create.mock.calls[0][0].data.texto).toHaveLength(2000);
    });

    it('a 21a mensagem em 60 s é 429', async () => {
      const m = montar();
      conversaAberta(m);
      m.mensagens.count.mockResolvedValue(20);
      const erro: any = await m.servico.enviar(1, { tipo: 'porteiro', id: 5, nome: 'C' }, 'oi').catch(e => e);
      expect(erro).toBeInstanceOf(HttpException);
      expect(erro.getStatus()).toBe(429);
      expect(m.mensagens.count.mock.calls[0][0].where).toMatchObject({
        id_conversa: 1, autor_tipo: { in: ['porteiro', 'sindico'] }, criada_em: { gt: new Date(AGORA.getTime() - 60_000) },
      });
      expect(m.mensagens.create).not.toHaveBeenCalled();
    });

    it('o limite da operadora conta só as mensagens da operadora', async () => {
      const m = montar();
      conversaAberta(m);
      await m.servico.enviar(1, { tipo: 'operadora', id: 7, nome: 'Ana' }, 'oi');
      expect(m.mensagens.count.mock.calls[0][0].where.autor_tipo).toBe('operadora');
    });

    it('a 20a ainda passa', async () => {
      const m = montar();
      conversaAberta(m);
      m.mensagens.count.mockResolvedValue(19);
      await expect(m.servico.enviar(1, { tipo: 'porteiro', id: 5, nome: 'C' }, 'oi')).resolves.toBeDefined();
    });

    it('conversa resolvida é 400', async () => {
      const m = montar();
      conversaAberta(m, 'resolvida');
      await expect(m.servico.enviar(1, { tipo: 'porteiro', id: 5, nome: 'C' }, 'oi')).rejects.toThrow('conversa resolvida');
      expect(m.mensagens.create).not.toHaveBeenCalled();
    });

    it('operadora em conversa aberta não muda o status; só atualiza atualizada_em', async () => {
      const m = montar();
      conversaAberta(m);
      await m.servico.enviar(1, { tipo: 'operadora', id: 7, nome: 'Ana' }, 'Já vejo');
      // Resposta humana desliga a IA de suporte (status segue 'aberta').
      expect(m.conversas.updateMany.mock.calls[0][0].data).toEqual({ atualizada_em: AGORA, ia_ativa: 0 });
      expect(m.mensagens.create.mock.calls[0][0].data).toMatchObject({ autor_tipo: 'operadora', tipo: 'texto' });
    });
  });

  describe('marcarLidas', () => {
    it('console marca as da operadora; operadora marca as do porteiro/síndico', async () => {
      const m = montar();
      await m.servico.marcarLidas(1, 'console');
      await m.servico.marcarLidas(1, 'operadora');
      expect(m.mensagens.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id_conversa: 1, lida_em: null, autor_tipo: { in: ['operadora', 'sistema', 'ia'] } }, data: { lida_em: AGORA },
      });
      expect(m.mensagens.updateMany.mock.calls[1][0]).toMatchObject({
        where: { id_conversa: 1, lida_em: null, autor_tipo: { in: ['porteiro', 'sindico'] } },
      });
    });
  });

  describe('assumir e resolver', () => {
    it('assumir vira em_atendimento com o atendente', async () => {
      const m = montar();
      m.conversas.findFirst.mockResolvedValue({ id: 1, status: 'em_atendimento', contexto: null });
      await m.servico.assumir(1, op);
      expect(m.conversas.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 1, status: { in: ['aberta', 'em_atendimento'] } },
        data: { status: 'em_atendimento', atendente_id: 7, atendente_nome: 'Ana' },
      });
    });

    it('assumir conversa resolvida/inexistente é 400', async () => {
      const m = montar();
      m.conversas.updateMany.mockResolvedValue({ count: 0 });
      await expect(m.servico.assumir(1, op)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('resolver grava status, data, causa e como_resolveu', async () => {
      const m = montar();
      m.conversas.findFirst.mockResolvedValue({ id: 1, status: 'resolvida', contexto: null });
      await m.servico.resolver(1, op, { causa: 'agente_local', como_resolveu: '  Reiniciei o agente  ' });
      expect(m.conversas.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 1, status: { in: ['aberta', 'em_atendimento'] } },
        data: { status: 'resolvida', resolvida_em: AGORA, causa: 'agente_local', como_resolveu: 'Reiniciei o agente', atendente_id: 7 },
      });
    });

    it.each([
      ['sem causa', { causa: undefined, como_resolveu: 'Reiniciei' }],
      ['causa fora da lista', { causa: 'qualquer', como_resolveu: 'Reiniciei' }],
      ['como_resolveu curto', { causa: 'outro', como_resolveu: 'ok' }],
      ['como_resolveu longo', { causa: 'outro', como_resolveu: 'a'.repeat(501) }],
    ])('resolver %s é 400 e nada muda', async (_n, r: any) => {
      const m = montar();
      await expect(m.servico.resolver(1, op, r)).rejects.toBeInstanceOf(BadRequestException);
      expect(m.conversas.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('listarParaCrm', () => {
    const t = (min: number) => new Date(AGORA.getTime() - min * 60_000);
    const linha = (id: number, status: string, min: number, extra: any = {}) => ({
      id, status, atualizada_em: t(min), condominio: { nome: 'N' + id }, aberta_por_nome: 'x', aberta_por_tipo: 'sindico', contexto: null, ...extra,
    });

    it('abertas primeiro (na consulta), depois resolvidas, com não lidas e esperando desde', async () => {
      const m = montar();
      m.conversas.findMany
        .mockResolvedValueOnce([linha(3, 'em_atendimento', 5), linha(2, 'aberta', 30, { contexto: '{"rota":"/portaria"}' })])
        .mockResolvedValueOnce([linha(1, 'resolvida', 1)]);
      m.mensagens.groupBy.mockResolvedValue([{ id_conversa: 2, _count: { _all: 3 }, _min: { criada_em: t(40) } }]);
      const lista = await m.servico.listarParaCrm({});
      expect(lista.map(c => c.id)).toEqual([3, 2, 1]);
      expect(lista.find(c => c.id === 2)).toMatchObject({ condominio_nome: 'N2', rota: '/portaria', nao_lidas: 3, esperando_desde: t(40) });
      expect(lista.find(c => c.id === 1)!.nao_lidas).toBe(0);
      const q = m.conversas.findMany.mock.calls.map((c: any) => c[0]);
      expect(q[0]).toMatchObject({ where: { status: { in: ['aberta', 'em_atendimento'] } }, orderBy: { atualizada_em: 'desc' }, take: 100 });
      expect(q[1]).toMatchObject({ where: { status: 'resolvida' }, take: 98 });
    });

    it('o limite corta resolvidas, nunca abertas', async () => {
      const m = montar();
      m.conversas.findMany.mockResolvedValueOnce([linha(1, 'aberta', 90), linha(2, 'aberta', 80)]);
      const lista = await m.servico.listarParaCrm({ limite: 2 });
      expect(lista.map(c => c.id)).toEqual([2, 1]);
      expect(m.conversas.findMany).toHaveBeenCalledTimes(1);
    });

    it('filtra por abertas e por resolvidas', async () => {
      const m = montar();
      await m.servico.listarParaCrm({ status: 'abertas', limite: 10 });
      await m.servico.listarParaCrm({ status: 'resolvidas' });
      const q = m.conversas.findMany.mock.calls.map((c: any) => c[0]);
      expect(q).toHaveLength(2);
      expect(q[0]).toMatchObject({ where: { status: { in: ['aberta', 'em_atendimento'] } }, take: 10 });
      expect(q[1].where.status).toBe('resolvida');
    });
  });

  describe('contagem', () => {
    it('conta conversas abertas e mensagens não lidas (do porteiro/síndico) nelas', async () => {
      const m = montar();
      (m.conversas as any).count = jest.fn(async () => 4);
      m.mensagens.count.mockResolvedValue(9);
      await expect(m.servico.contagem()).resolves.toEqual({ abertas: 4, nao_lidas: 9 });
      expect((m.conversas as any).count.mock.calls[0][0]).toEqual({ where: { status: { in: ['aberta', 'em_atendimento'] } } });
      expect(m.mensagens.count.mock.calls[0][0]).toEqual({
        where: { lida_em: null, autor_tipo: { in: ['porteiro', 'sindico'] }, conversa: { status: { in: ['aberta', 'em_atendimento'] } } },
      });
    });
  });

  describe('limparAntigas', () => {
    it('apaga só resolvida_em < agora - 180 dias', async () => {
      const m = montar();
      m.conversas.deleteMany.mockResolvedValue({ count: 4 });
      const n = await m.servico.limparAntigas(AGORA);
      expect(n).toBe(4);
      expect(m.conversas.deleteMany.mock.calls[0][0]).toEqual({
        where: { resolvida_em: { lt: new Date(AGORA.getTime() - 180 * DIA_MS) } },
      });
    });
  });

  describe('desligarIa (IA de suporte desligada ou sem configuração)', () => {
    it('marca ia_ativa=0 só se ainda estava ligada e avisa o console', async () => {
      const { conversas, prisma } = montar();
      const realtime: any = { emitirPorteiro: jest.fn(), emitToCondominio: jest.fn() };
      const servico = new SuporteConversasService(prisma, realtime);
      conversas.findFirst.mockResolvedValue({ id: 42, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'aberta', ia_ativa: 0 });

      await expect(servico.desligarIa(42)).resolves.toBe(true);

      expect(conversas.updateMany).toHaveBeenCalledWith({ where: { id: 42, ia_ativa: 1 }, data: { ia_ativa: 0 } });
      expect(realtime.emitirPorteiro).toHaveBeenCalledWith(5, 'suporte:mensagem', { id_conversa: 42 });
    });

    it('já desligada: não muda nada nem avisa (uma vez só)', async () => {
      const { conversas, prisma } = montar();
      const realtime: any = { emitirPorteiro: jest.fn(), emitToCondominio: jest.fn() };
      const servico = new SuporteConversasService(prisma, realtime);
      conversas.updateMany.mockResolvedValue({ count: 0 });

      await expect(servico.desligarIa(42)).resolves.toBe(false);

      expect(conversas.findFirst).not.toHaveBeenCalled();
      expect(realtime.emitirPorteiro).not.toHaveBeenCalled();
    });
  });
});
