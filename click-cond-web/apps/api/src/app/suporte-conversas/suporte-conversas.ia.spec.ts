import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { AUTOR_IA, SuporteConversasService, TEXTO_ATENDENTE_CHAMADO } from './suporte-conversas.service';

/** Integração do chat com a IA de suporte: gatilho, liga/desliga da IA, mensagens da IA. */

const AGORA = new Date('2026-12-15T12:00:00.000Z');

function montar() {
  const conversas = {
    create: jest.fn(async ({ data }: any) => ({ id: 1, ia_ativa: 1, pediu_atendente_em: null, ...data })),
    findFirst: jest.fn(async (): Promise<any> => null),
    findMany: jest.fn(async (): Promise<any[]> => []),
    updateMany: jest.fn(async (): Promise<any> => ({ count: 1 })),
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
  const servico = new SuporteConversasService(prisma);
  const respondedor = jest.fn();
  servico.definirRespondedor(respondedor);
  return { conversas, mensagens, servico, respondedor };
}

const linha = (o: any = {}) => ({
  id: 42, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, aberta_por_nome: 'Carlos',
  status: 'aberta', contexto: null, ia_ativa: 1, pediu_atendente_em: null, ...o,
});
const porteiro = { tipo: 'funcionario_portaria' as const, id: 5, nome: 'Carlos' };
const flush = () => new Promise((r) => setImmediate(r));

describe('SuporteConversasService + IA de suporte', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('conversa expõe ia_ativa como boolean e pediu_atendente_em', async () => {
    const { conversas, servico } = montar();
    conversas.findFirst.mockResolvedValue(linha({ ia_ativa: 0, pediu_atendente_em: AGORA }));
    const c = await servico.porId(42);
    expect(c).toMatchObject({ ia_ativa: false, pediu_atendente_em: AGORA });
    conversas.findFirst.mockResolvedValue(linha());
    expect((await servico.porId(42))!.ia_ativa).toBe(true);
  });

  describe('gatilho da IA', () => {
    it('mensagem do porteiro numa conversa aberta com IA ativa dispara o respondedor (sem esperar)', async () => {
      const { conversas, servico, respondedor } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      await servico.enviar(42, { tipo: 'porteiro', id: 5, nome: 'Carlos' }, 'oi');
      await flush();
      expect(respondedor).toHaveBeenCalledWith(42);
    });

    it('não dispara em conversa em atendimento, com IA desligada, nem para mensagem da operadora', async () => {
      const { conversas, servico, respondedor } = montar();
      conversas.findFirst.mockResolvedValue(linha({ status: 'em_atendimento' }));
      await servico.enviar(42, { tipo: 'porteiro', id: 5, nome: 'Carlos' }, 'oi');
      conversas.findFirst.mockResolvedValue(linha({ ia_ativa: 0 }));
      await servico.enviar(42, { tipo: 'porteiro', id: 5, nome: 'Carlos' }, 'oi');
      conversas.findFirst.mockResolvedValue(linha());
      await servico.enviar(42, { tipo: 'operadora', id: 7, nome: 'Ana' }, 'oi');
      await flush();
      expect(respondedor).not.toHaveBeenCalled();
    });

    it('abrir conversa nova dispara o respondedor uma vez', async () => {
      const { servico, respondedor } = montar();
      const r = await servico.abrirOuAtual(3, porteiro, { texto: 'socorro', contexto: {} });
      await flush();
      expect(r.nova).toBe(true);
      expect(respondedor).toHaveBeenCalledTimes(1);
      expect(respondedor).toHaveBeenCalledWith(1);
    });

    it('respondedor que lança não derruba o envio', async () => {
      const { conversas, servico, respondedor } = montar();
      respondedor.mockImplementation(() => { throw new Error('boom'); });
      conversas.findFirst.mockResolvedValue(linha());
      await expect(servico.enviar(42, { tipo: 'porteiro', id: 5, nome: 'Carlos' }, 'oi')).resolves.toMatchObject({ id: 10 });
      await flush();
    });
  });

  it('mensagem da operadora desliga a IA', async () => {
    const { conversas, servico } = montar();
    conversas.findFirst.mockResolvedValue(linha());
    await servico.enviar(42, { tipo: 'operadora', id: 7, nome: 'Ana' }, 'Olá, sou a Ana');
    expect(conversas.updateMany.mock.calls[0][0].data).toMatchObject({ ia_ativa: 0 });
  });

  it('assumir desliga a IA', async () => {
    const { conversas, servico } = montar();
    conversas.findFirst.mockResolvedValue(linha({ status: 'em_atendimento', ia_ativa: 0 }));
    await servico.assumir(42, { id: 7, nome: 'Ana' });
    expect(conversas.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'em_atendimento', ia_ativa: 0 });
  });

  describe('pedirAtendente', () => {
    it('desliga a IA, marca pediu_atendente_em e grava a mensagem de sistema', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      const r = await servico.pedirAtendente(42, undefined, AGORA);
      expect(conversas.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 42, status: 'aberta', pediu_atendente_em: null },
        data: { ia_ativa: 0, pediu_atendente_em: AGORA },
      });
      expect(mensagens.create.mock.calls[0][0].data).toMatchObject({
        id_conversa: 42, autor_tipo: 'sistema', tipo: 'sistema', texto: TEXTO_ATENDENTE_CHAMADO,
      });
      expect(r.mensagem).not.toBeNull();
    });

    it('texto próprio (falha da IA) entra na mensagem de sistema', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      await servico.pedirAtendente(42, 'Não consegui responder agora', AGORA);
      expect(mensagens.create.mock.calls[0][0].data.texto).toBe('Não consegui responder agora');
    });

    it('segundo pedido não duplica a mensagem nem troca a hora', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha({ ia_ativa: 0, pediu_atendente_em: new Date('2026-12-15T11:00:00Z') }));
      const r = await servico.pedirAtendente(42, undefined, AGORA);
      expect(mensagens.create).not.toHaveBeenCalled();
      expect(conversas.updateMany).not.toHaveBeenCalled();
      expect(r.mensagem).toBeNull();
    });

    it('clique duplo simultâneo: quem perde o update condicional não grava mensagem', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      conversas.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      const [a, b] = await Promise.all([servico.pedirAtendente(42, undefined, AGORA), servico.pedirAtendente(42, undefined, AGORA)]);
      expect(mensagens.create).toHaveBeenCalledTimes(1);
      expect([a.mensagem, b.mensagem].filter(Boolean)).toHaveLength(1);
    });

    it('conversa já em atendimento: só desliga a IA, sem mensagem', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha({ status: 'em_atendimento' }));
      const r = await servico.pedirAtendente(42, undefined, AGORA);
      expect(mensagens.create).not.toHaveBeenCalled();
      expect(r.mensagem).toBeNull();
    });

    it('resolvida → 400; inexistente → 404', async () => {
      const { conversas, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha({ status: 'resolvida' }));
      await expect(servico.pedirAtendente(42)).rejects.toBeInstanceOf(BadRequestException);
      conversas.findFirst.mockResolvedValue(null);
      await expect(servico.pedirAtendente(42)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('gravarDaIa', () => {
    it('grava autor ia / Assistente Prestare; guia leva dados.roteiro_id', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      await servico.gravarDaIa(42, { texto: 'Vou te mostrar', tipo: 'guia', dados: { roteiro_id: 'cadastrar-visitante' } });
      const data = mensagens.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ id_conversa: 42, autor_tipo: 'ia', autor_id: null, autor_nome: AUTOR_IA, tipo: 'guia', texto: 'Vou te mostrar' });
      expect(JSON.parse(data.dados)).toEqual({ roteiro_id: 'cadastrar-visitante' });
    });

    it('não grava se a operadora assumiu ou a IA foi desligada no meio da resposta', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha({ status: 'em_atendimento' }));
      expect(await servico.gravarDaIa(42, { texto: 'x' })).toBeNull();
      conversas.findFirst.mockResolvedValue(linha({ ia_ativa: 0 }));
      expect(await servico.gravarDaIa(42, { texto: 'x' })).toBeNull();
      expect(mensagens.create).not.toHaveBeenCalled();
    });

    it('texto longo é cortado no limite da mensagem', async () => {
      const { conversas, mensagens, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      await servico.gravarDaIa(42, { texto: 'a'.repeat(5000) });
      expect(mensagens.create.mock.calls[0][0].data.texto.length).toBe(2000);
    });
  });


  describe('dados da mensagem saem como objeto', () => {
    it('mensagens(): JSON vira objeto; vazio ou inválido vira null', async () => {
      const { mensagens, servico } = montar();
      mensagens.findMany.mockResolvedValue([
        { id: 3, autor_tipo: 'ia', tipo: 'guia', dados: '{"roteiro_id":"receber-encomenda"}' },
        { id: 2, autor_tipo: 'porteiro', tipo: 'texto', dados: null },
        { id: 1, autor_tipo: 'ia', tipo: 'texto', dados: '{quebrado' },
      ]);
      const r = await servico.mensagens(42);
      expect(r.map((m) => m.dados)).toEqual([null, null, { roteiro_id: 'receber-encomenda' }]);
      mensagens.findMany.mockResolvedValue([{ id: 4, dados: '[1,2]' }]);
      expect((await servico.mensagens(42, 3))[0].dados).toBeNull();
    });

    it('gravarDaIa e enviar devolvem dados como objeto', async () => {
      const { conversas, servico } = montar();
      conversas.findFirst.mockResolvedValue(linha());
      const g = await servico.gravarDaIa(42, { texto: 'x', tipo: 'guia', dados: { roteiro_id: 'dar-baixa-saida' } });
      expect(g!.dados).toEqual({ roteiro_id: 'dar-baixa-saida' });
      const e = await servico.enviar(42, { tipo: 'porteiro', id: 5, nome: 'Carlos' }, 'oi');
      expect(e.dados).toBeNull();
    });
  });

  it('console marca como lidas também as mensagens da IA', async () => {
    const { mensagens, servico } = montar();
    await servico.marcarLidas(42, 'console');
    expect(mensagens.updateMany.mock.calls[0][0].where.autor_tipo).toEqual({ in: ['operadora', 'sistema', 'ia'] });
  });

  it('contarDaIa conta só as respostas da IA, sem as mensagens diagnostico (não gastam o teto da conversa)', async () => {
    const { mensagens, servico } = montar();
    mensagens.count.mockResolvedValue(7);
    expect(await servico.contarDaIa(42)).toBe(7);
    expect(mensagens.count.mock.calls[0][0].where).toEqual({ id_conversa: 42, autor_tipo: 'ia', tipo: { not: 'diagnostico' } });
  });

  it('lista do CRM traz ia_ativa e pediu_atendente_em', async () => {
    const { conversas, servico } = montar();
    conversas.findMany.mockResolvedValueOnce([
      { ...linha({ ia_ativa: 0, pediu_atendente_em: AGORA }), criada_em: AGORA, atualizada_em: AGORA, condominio: { nome: 'Boa Vista' } },
    ]);
    const [r] = await servico.listarParaCrm({ status: 'abertas' });
    expect(r).toMatchObject({ ia_ativa: false, pediu_atendente_em: AGORA });
  });
});
