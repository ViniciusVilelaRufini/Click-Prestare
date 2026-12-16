import { ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { SuporteConversasController } from './suporte-conversas.controller';
import { SuporteConversasService } from './suporte-conversas.service';
import { DiagnosticoService } from '../diagnostico/diagnostico.service';
import type { Execucao, QuemAge } from '../diagnostico/diagnostico.tipos';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const outroPorteiro: any = { ...porteiro, sub: 6, nome: 'Bia' };
const sindico: any = { sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico', user: { id: 9, typeAccess: 'Sindico' } };
const morador: any = { sub: 11, nome: 'Zé', id_condominio: 3, typeAccess: 'Morador', user: { id: 11, typeAccess: 'Morador' } };

/**
 * Serviço de conversas real (prisma falso em memória) + motor real com uma ficha falsa: o fluxo do Resolver de ponta a
 * ponta — execução do painel → POST conversas/diagnostico → botão da correção na conversa.
 */
function montar() {
  const execucoes: any[] = [];
  const conversas: any[] = [];
  const mensagens: any[] = [];
  const casa = (l: any, w: any): boolean =>
    Object.entries(w ?? {}).every(([k, c]: [string, any]) => {
      if (c === null) return l[k] === null || l[k] === undefined;
      if (c && typeof c === 'object' && 'gte' in c) return l[k] >= c.gte;
      if (c && typeof c === 'object' && 'in' in c) return c.in.includes(l[k]);
      return l[k] === c;
    });
  const prisma: any = {
    diagnostico_Execucoes: {
      create: jest.fn(async ({ data }: any) => { execucoes.push({ ...data, criada_em: new Date(), id_conversa: data.id_conversa ?? null }); return data; }),
      findFirst: jest.fn(async ({ where }: any) => execucoes.find((l) => casa(l, where)) ?? null),
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const ls = execucoes.filter((l) => casa(l, where));
        ls.forEach((l) => Object.assign(l, data));
        return { count: ls.length };
      }),
    },
    suporte_Conversas: {
      create: jest.fn(async ({ data }: any) => { const c = { id: conversas.length + 1, ia_ativa: 1, arquivada_em: null, ...data }; conversas.push(c); return c; }),
      findFirst: jest.fn(async ({ where }: any) => conversas.find((c) => casa(c, where)) ?? null),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    suporte_Mensagens: {
      create: jest.fn(async ({ data }: any) => { const m = { id: mensagens.length + 1, ...data }; mensagens.push(m); return m; }),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const diagnostico = new DiagnosticoService(prisma, auditoria);
  const executar = jest.fn(async () => ({ ok: true, texto: 'Pedido enviado ao morador.' }));
  diagnostico.registrar({
    id: 'pessoa', alvos: ['morador'],
    conferir: async () => ({
      rotulo: 'Zé — 101',
      verificacoes: [{ codigo: 'foto', titulo: 'Foto', estado: 'problema', texto: 'Foto escura.' }],
      achados: ['A foto está escura.'],
      correcoes: [{ codigo: 'pedir_foto_app', titulo: 'Pedir foto nova', autonomia: 'confirmar', executar }],
    }),
  });
  const servico = new SuporteConversasService(prisma, { emitirPorteiro: jest.fn(), emitToCondominio: jest.fn() } as any, diagnostico);
  const respondedor = jest.fn();
  servico.definirRespondedor(respondedor, () => true);
  const ctrl = new SuporteConversasController(servico, auditoria, diagnostico);
  const painel = (quem: QuemAge = { tipo: 'porteiro', id: 5, nome: 'Carlos' }, idCondominio = 3): Promise<Execucao> =>
    diagnostico.executar('pessoa', { idCondominio, quem, origem: 'painel' }, { tipo: 'morador', id: 7 });
  return { ctrl, servico, diagnostico, execucoes, conversas, mensagens, auditoria, executar, respondedor, painel, prisma };
}

describe('POST condominios/:id/suporte/conversas/diagnostico (R6)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('abre a conversa com o diagnóstico, anexa a execução, audita a abertura e não dispara a IA', async () => {
    const m = montar();
    const ex = await m.painel();
    const r = await m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, porteiro);
    expect(r).toEqual({ id_conversa: 1 });
    expect(m.execucoes[0].id_conversa).toBe(1);
    expect(m.mensagens.map((x) => [x.autor_tipo, x.tipo])).toEqual([['porteiro', 'texto'], ['ia', 'diagnostico']]);
    expect(m.mensagens[0].texto).toBe('Resolver pelo painel Saúde: Zé — 101');
    expect(JSON.parse(m.mensagens[1].dados).execucao.id).toBe(ex.id);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
      acao: 'SUPORTE_REMOTO', modulo: 'suporte-conversa', entidade_id: 1, descricao: 'Portaria abriu o diagnóstico do painel Saúde com o suporte da Prestare',
    }));
    jest.runAllTimers();
    expect(m.respondedor).not.toHaveBeenCalled();
  });

  it('depois de anexar, POST correcoes/:id da conversa funciona (execucaoOu404 passa)', async () => {
    const m = montar();
    const ex = await m.painel();
    const { id_conversa } = await m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, porteiro);
    const r = await m.ctrl.corrigir(3, id_conversa, ex.correcoes[0].id, porteiro);
    expect(r).toMatchObject({ ok: true, estado: 'aplicada' });
    expect(m.executar).toHaveBeenCalledTimes(1);
    await expect(m.ctrl.resolveu(3, id_conversa, ex.id, { resolveu: true }, porteiro)).resolves.toEqual({ ok: true });
  });

  it.each([
    ['de outro porteiro', outroPorteiro, 3, 0],
    ['de outro condomínio', porteiro, 4, 0],
    ['vencida (mais de 15 min)', porteiro, 3, 15 * 60_000 + 1000],
  ])('execução %s → 404 e nenhuma conversa criada', async (_n, user, idCond, avanco) => {
    const m = montar();
    const ex = await m.painel();
    jest.setSystemTime(AGORA.getTime() + (avanco as number));
    const u = idCond === 4 ? { ...user, id_condominio: 4 } : user;
    await expect(m.ctrl.abrirComDiagnostico(idCond as number, { idExecucao: ex.id }, u)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.conversas).toHaveLength(0);
    expect(m.mensagens).toHaveLength(0);
  });

  it('execução de outro tipo de quem (síndico com o mesmo id) → 404', async () => {
    const m = montar();
    const ex = await m.painel({ tipo: 'porteiro', id: 9, nome: 'X' });
    await expect(m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, sindico)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.conversas).toHaveLength(0);
  });

  it('síndico: a execução dele vira a conversa dele', async () => {
    const m = montar();
    const ex = await m.painel({ tipo: 'sindico', id: 9, nome: 'Marta' });
    await expect(m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, sindico)).resolves.toEqual({ id_conversa: 1 });
    expect(m.conversas[0]).toMatchObject({ aberta_por_tipo: 'sindico', aberta_por_id: 9 });
  });

  it('clique duplo: o segundo pedido dá 404 e não duplica as mensagens', async () => {
    const m = montar();
    const ex = await m.painel();
    await m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, porteiro);
    await expect(m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.mensagens).toHaveLength(2);
  });

  it('idExecucao ausente ou inválido → 404', async () => {
    const m = montar();
    await expect(m.ctrl.abrirComDiagnostico(3, {}, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    await expect(m.ctrl.abrirComDiagnostico(3, { idExecucao: 42 as any }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('morador → 403', async () => {
    const m = montar();
    const ex = await m.painel();
    await expect(m.ctrl.abrirComDiagnostico(3, { idExecucao: ex.id }, morador)).rejects.toBeInstanceOf(ForbiddenException);
    expect(m.conversas).toHaveLength(0);
  });

  it('Throttle de 20/min', () => {
    const fn = SuporteConversasController.prototype.abrirComDiagnostico;
    const chaves = Reflect.getMetadataKeys(fn);
    expect(chaves.filter((k) => String(k).startsWith('THROTTLER:LIMIT')).map((k) => Reflect.getMetadata(k, fn))).toContain(20);
  });
});
