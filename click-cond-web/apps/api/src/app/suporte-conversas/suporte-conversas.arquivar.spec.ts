import { ConflictException, NotFoundException } from '@nestjs/common';
import { SuporteConversasController } from './suporte-conversas.controller';
import { SuporteConversasService } from './suporte-conversas.service';

const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const quem = { tipo: 'funcionario_portaria' as const, id: 5, nome: 'Carlos' };

/** Prisma falso com estado: um conversa e suas mensagens. */
function montar(inicial: any = {}) {
  const conv: any = { id: 1, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, aberta_por_nome: 'Carlos',
    status: 'aberta', ia_ativa: 1, contexto: null, arquivada_em: null, limpa_ate_id: null, ...inicial };
  const msgs: any[] = [
    { id: 10, id_conversa: 1, autor_tipo: 'porteiro', tipo: 'texto', texto: 'oi', dados: null },
    { id: 11, id_conversa: 1, autor_tipo: 'ia', tipo: 'texto', texto: 'olá', dados: null },
    { id: 12, id_conversa: 1, autor_tipo: 'porteiro', tipo: 'texto', texto: 'ajuda', dados: null },
  ];
  const casa = (where: any) => where.id === undefined || where.id === conv.id;
  const prisma: any = {
    suporte_Conversas: {
      findFirst: jest.fn(async ({ where }: any) => (casa(where) ? { ...conv } : null)),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (where.arquivada_em === null && conv.arquivada_em) return { count: 0 };
        Object.assign(conv, data);
        return { count: 1 };
      }),
      findMany: jest.fn(async (): Promise<any[]> => []),
    },
    suporte_Mensagens: {
      create: jest.fn(async ({ data }: any) => { const m = { id: 20 + msgs.length, ...data }; msgs.push(m); return m; }),
      findFirst: jest.fn(async () => msgs.reduce((a, m) => (m.id > (a?.id ?? 0) ? m : a), null as any)),
      findMany: jest.fn(async ({ where, orderBy }: any) => {
        const g = where.id?.gt ?? 0;
        const l = msgs.filter((m) => m.id > g);
        return orderBy?.id === 'desc' ? [...l].reverse() : l;
      }),
      count: jest.fn(async () => 0),
    },
  };
  return { conv, msgs, prisma, servico: new SuporteConversasService(prisma) };
}

describe('arquivar / limpar / arquivadas (service)', () => {
  it('arquivar grava resolvida + arquivada_em, desliga a IA e deixa a mensagem de sistema', async () => {
    const { conv, msgs, servico } = montar();
    const r = await servico.arquivar(1);
    expect(conv).toMatchObject({ status: 'resolvida', ia_ativa: 0, como_resolveu: 'Arquivada pela portaria' });
    expect(conv.arquivada_em).toBeInstanceOf(Date);
    expect(conv.resolvida_em).toBeInstanceOf(Date);
    expect(msgs.at(-1)).toMatchObject({ autor_tipo: 'sistema', texto: 'Conversa arquivada pela portaria' });
    expect(r.mensagem).not.toBeNull();
  });

  it('arquivar duas vezes é idempotente: não grava outra mensagem', async () => {
    const { msgs, servico } = montar();
    await servico.arquivar(1);
    const n = msgs.length;
    const r2 = await servico.arquivar(1);
    expect(msgs).toHaveLength(n);
    expect(r2.mensagem).toBeNull();
  });

  it('a resposta da IA em curso é descartada depois de arquivar (gravarDaIa não grava)', async () => {
    const { msgs, servico } = montar();
    await servico.arquivar(1);
    const n = msgs.length;
    await expect(servico.gravarDaIa(1, { texto: 'resposta tardia' })).resolves.toBeNull();
    expect(msgs).toHaveLength(n);
  });

  it('em atendimento: arquivar também encerra', async () => {
    const { conv, servico } = montar({ status: 'em_atendimento', ia_ativa: 0 });
    await servico.arquivar(1);
    expect(conv.status).toBe('resolvida');
  });

  it('conversa já resolvida pela operadora: só ganha arquivada_em e mantém como_resolveu', async () => {
    const { conv, servico } = montar({ status: 'resolvida', como_resolveu: 'Reiniciei o agente' });
    await servico.arquivar(1);
    expect(conv.como_resolveu).toBe('Reiniciei o agente');
    expect(conv.arquivada_em).toBeInstanceOf(Date);
  });

  it('arquivar condiciona o update ao status lido (corrida com o "resolver" da operadora)', async () => {
    const { prisma, servico } = montar();
    await servico.arquivar(1);
    expect(prisma.suporte_Conversas.updateMany.mock.calls[0][0].where).toEqual({ id: 1, arquivada_em: null, status: 'aberta' });
  });

  it('a operadora resolve entre a leitura e o update: relê e arquiva mantendo o como_resolveu dela', async () => {
    const { conv, prisma, servico } = montar();
    const orig = prisma.suporte_Conversas.updateMany.getMockImplementation();
    let primeira = true;
    prisma.suporte_Conversas.updateMany.mockImplementation(async (arg: any) => {
      if (primeira) {
        primeira = false;
        // A operadora encerrou no meio: o where com status 'aberta' não casa mais.
        Object.assign(conv, { status: 'resolvida', como_resolveu: 'Reiniciei o agente', resolvida_em: new Date(0) });
        return { count: 0 };
      }
      if (arg.where.status && arg.where.status !== conv.status) return { count: 0 };
      return orig(arg);
    });
    const r = await servico.arquivar(1);
    expect(conv.como_resolveu).toBe('Reiniciei o agente');
    expect(conv.resolvida_em).toEqual(new Date(0));
    expect(conv.arquivada_em).toBeInstanceOf(Date);
    expect(r.mensagem).not.toBeNull();
  });

  it('enviar em conversa arquivada → 409', async () => {
    const { servico } = montar();
    await servico.arquivar(1);
    await expect(servico.enviar(1, { tipo: 'porteiro', id: 5, nome: 'Carlos' }, 'oi')).rejects.toBeInstanceOf(ConflictException);
  });

  it('limpar guarda o id da última mensagem; o console não vê o que veio antes, a IA/CRM veem tudo', async () => {
    const { conv, servico } = montar();
    const r = await servico.limpar(1);
    expect(r).toEqual({ limpa_ate_id: 12 });
    expect(conv.limpa_ate_id).toBe(12);
    expect(await servico.mensagens(1, undefined, { limpaAteId: 12 })).toEqual([]);
    expect((await servico.mensagens(1)).map((m) => m.id)).toEqual([10, 11, 12]);
  });

  it('limpar: mensagem nova depois aparece no console, com ou sem cursor', async () => {
    const { msgs, servico } = montar({ limpa_ate_id: 11 });
    expect((await servico.mensagens(1, undefined, { limpaAteId: 11 })).map((m) => m.id)).toEqual([12]);
    expect((await servico.mensagens(1, 5, { limpaAteId: 11 })).map((m) => m.id)).toEqual([12]);
    expect(msgs).toHaveLength(3);
  });

  it('a próxima mensagem depois de arquivar abre conversa nova (a busca só olha aberta/em_atendimento)', async () => {
    const { prisma, servico } = montar();
    await servico.arquivar(1);
    // Busca por conversa ativa respeita o filtro de status: a arquivada (resolvida) não casa.
    prisma.suporte_Conversas.findFirst = jest.fn(async ({ where }: any) => (where.status?.in ? null : { id: 1 }));
    prisma.suporte_Conversas.create = jest.fn(async ({ data }: any) => ({ id: 2, ...data }));
    prisma.$transaction = jest.fn(async (fn: any) => fn({ $queryRaw: jest.fn(async () => [{ ok: 1 }]) }));
    const r = await servico.abrirOuAtual(3, quem, { texto: 'de novo', contexto: {} });
    expect(r.nova).toBe(true);
    expect(r.conversa.id).toBe(2);
    expect(prisma.suporte_Conversas.findFirst.mock.calls[0][0].where.status).toEqual({ in: ['aberta', 'em_atendimento'] });
  });

  it('contarArquivadas conta as arquivadas do abridor (no máximo 20, como a lista)', async () => {
    const { prisma, servico } = montar();
    prisma.suporte_Conversas.count = jest.fn(async () => 3);
    await expect(servico.contarArquivadas(3, quem)).resolves.toBe(3);
    expect(prisma.suporte_Conversas.count.mock.calls[0][0].where).toEqual({
      id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, arquivada_em: { not: null },
    });
    prisma.suporte_Conversas.count = jest.fn(async () => 57);
    await expect(servico.contarArquivadas(3, quem)).resolves.toBe(20);
  });

  it('arquivadas: filtra por abridor, 20 últimas, resumo = 1a mensagem do porteiro até 80', async () => {
    const { prisma, servico } = montar();
    prisma.suporte_Conversas.findMany.mockResolvedValue([
      { id: 4, criada_em: new Date(1), arquivada_em: new Date(2), mensagens: [{ texto: 'x'.repeat(200) }] },
      { id: 3, criada_em: new Date(1), arquivada_em: new Date(2), mensagens: [] },
    ]);
    const r = await servico.arquivadas(3, quem);
    const arg = prisma.suporte_Conversas.findMany.mock.calls[0][0];
    expect(arg.where).toMatchObject({ id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, arquivada_em: { not: null } });
    expect(arg.take).toBe(20);
    expect(r[0].resumo).toHaveLength(80);
    expect(r[1].resumo).toBe('');
    expect(Object.keys(r[0]).sort()).toEqual(['arquivada_em', 'criada_em', 'id', 'resumo']);
  });
});

describe('arquivar / limpar (controller)', () => {
  function ctrl(conversa: any) {
    const servico: any = {
      porId: jest.fn(async () => conversa),
      arquivar: jest.fn(async () => ({ conversa, mensagem: { id: 9 } })),
      limpar: jest.fn(async () => ({ limpa_ate_id: 12 })),
      arquivadas: jest.fn(async () => []),
      mensagens: jest.fn(async () => []),
      avisarConsole: jest.fn(),
    };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    return { servico, auditoria, c: new SuporteConversasController(servico, auditoria, {} as any) };
  }
  const minha = { id: 1, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, limpa_ate_id: 7 };

  it('arquivar/limpar conversa de outro abridor → 404 e nada é arquivado', async () => {
    const { c, servico } = ctrl({ ...minha, aberta_por_id: 6 });
    await expect(c.arquivar(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.limpar(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(servico.arquivar).not.toHaveBeenCalled();
    expect(servico.limpar).not.toHaveBeenCalled();
  });

  it('arquivar audita SUPORTE_REMOTO só quando arquivou de fato', async () => {
    const { c, servico, auditoria } = ctrl(minha);
    await c.arquivar(3, 1, porteiro);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'SUPORTE_REMOTO', entidade_id: 1 }));
    auditoria.registrar.mockClear();
    servico.arquivar.mockResolvedValue({ conversa: minha, mensagem: null });
    await c.arquivar(3, 1, porteiro);
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('o console lê mensagens com limpaAteId; o filtro não vaza para outros chamadores', async () => {
    const { c, servico } = ctrl(minha);
    await c.listar(3, 1, undefined, porteiro);
    expect(servico.mensagens).toHaveBeenCalledWith(1, undefined, { limpaAteId: 7 });
  });

  it('GET arquivadas usa o abridor da sessão', async () => {
    const { c, servico } = ctrl(minha);
    await c.arquivadas(3, porteiro);
    expect(servico.arquivadas).toHaveBeenCalledWith(3, expect.objectContaining({ tipo: 'funcionario_portaria', id: 5 }));
  });
});
