import { Logger } from '@nestjs/common';
import { AUTOR_IA, SuporteConversasService } from './suporte-conversas.service';
import { textoDiagnostico } from '../diagnostico/texto-diagnostico';
import { textoDiagnostico as textoDaIa } from '../suporte-ia/suporte-ia.service';
import type { Execucao } from '../diagnostico/diagnostico.tipos';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const porteiro = { tipo: 'funcionario_portaria' as const, id: 5, nome: 'Carlos' };
const execucao: Execucao = {
  id: 'a'.repeat(32), ficha: 'pessoa', rotulo: 'Zé — 101',
  verificacoes: [{ codigo: 'foto', titulo: 'Foto', estado: 'problema', texto: 'Foto escura.' }],
  achados: ['A foto está escura.'],
  correcoes: [{ id: `${'a'.repeat(32)}.pedir_foto_app`, codigo: 'pedir_foto_app', titulo: 'Pedir foto', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' }],
  duracaoMs: 10,
};

function montar(existente: any = null) {
  const conversas = {
    create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
    findFirst: jest.fn(async (): Promise<any> => existente),
    updateMany: jest.fn(async (): Promise<any> => ({ count: 1 })),
  };
  let n = 10;
  const mensagens = {
    create: jest.fn(async ({ data }: any) => ({ id: n++, ...data })),
    count: jest.fn(async () => 0),
  };
  const realtime: any = { emitirPorteiro: jest.fn(), emitToCondominio: jest.fn() };
  const servico = new SuporteConversasService({ suporte_Conversas: conversas, suporte_Mensagens: mensagens } as any, realtime);
  const respondedor = jest.fn(async () => undefined);
  return { servico, conversas, mensagens, realtime, respondedor };
}

describe('SuporteConversasService.abrirComDiagnostico (R6)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('cria a conversa, grava a mensagem do porteiro e a do diagnóstico (autor ia com a IA ligada) e avisa o console', async () => {
    const m = montar();
    m.servico.definirRespondedor(m.respondedor, () => true);
    const r = await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: Zé — 101', execucao);
    expect(r.conversa.id).toBe(1);
    expect(r.nova).toBe(true);
    expect(m.conversas.create.mock.calls[0][0].data).toMatchObject({ id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'aberta' });
    const [msg1, msg2] = m.mensagens.create.mock.calls.map((c: any) => c[0].data);
    expect(msg1).toMatchObject({ id_conversa: 1, autor_tipo: 'porteiro', autor_id: 5, tipo: 'texto', texto: 'Resolver pelo painel Saúde: Zé — 101' });
    expect(msg2).toMatchObject({ id_conversa: 1, autor_tipo: 'ia', autor_nome: AUTOR_IA, tipo: 'diagnostico', texto: textoDiagnostico(execucao) });
    expect(JSON.parse(msg2.dados)).toEqual({ execucao });
    expect(m.realtime.emitirPorteiro).toHaveBeenCalledWith(5, 'suporte:mensagem', { id_conversa: 1 });
  });

  it('não dispara a IA (dispararIa não chamado)', async () => {
    const m = montar();
    m.servico.definirRespondedor(m.respondedor, () => true);
    const disparar = jest.spyOn(m.servico as any, 'dispararIa');
    await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: Zé — 101', execucao);
    jest.runAllTimers();
    expect(disparar).not.toHaveBeenCalled();
    expect(m.respondedor).not.toHaveBeenCalled();
  });

  it('IA desligada → mensagem do diagnóstico com autor sistema e a conversa fica sem IA', async () => {
    const m = montar();
    m.servico.definirRespondedor(m.respondedor, () => false);
    await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: Zé — 101', execucao);
    const msg2 = m.mensagens.create.mock.calls[1][0].data;
    expect(msg2).toMatchObject({ autor_tipo: 'sistema', tipo: 'diagnostico' });
    expect(m.conversas.create.mock.calls[0][0].data.ia_ativa).toBe(0);
  });

  it('sem respondedor registrado (IA fora do ar) → autor sistema', async () => {
    const m = montar();
    await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: Zé — 101', execucao);
    expect(m.mensagens.create.mock.calls[1][0].data).toMatchObject({ autor_tipo: 'sistema', tipo: 'diagnostico' });
  });

  it('conversa existente: reaproveita (sem criar) e só acrescenta as duas mensagens', async () => {
    const m = montar({ id: 42, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'aberta', ia_ativa: 1, contexto: null });
    m.servico.definirRespondedor(m.respondedor, () => true);
    const r = await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: Zé — 101', execucao);
    expect(r).toMatchObject({ conversa: { id: 42 }, nova: false });
    expect(m.conversas.create).not.toHaveBeenCalled();
    expect(m.mensagens.create.mock.calls.map((c: any) => [c[0].data.id_conversa, c[0].data.autor_tipo])).toEqual([[42, 'porteiro'], [42, 'ia']]);
    expect(m.conversas.updateMany).toHaveBeenCalledWith({ where: { id: 42 }, data: { atualizada_em: expect.any(Date) } });
  });

  it('conversa em atendimento humano (IA já desligada nela) → diagnóstico com autor sistema', async () => {
    const m = montar({ id: 42, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'em_atendimento', ia_ativa: 0, contexto: null });
    m.servico.definirRespondedor(m.respondedor, () => true);
    await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: Zé — 101', execucao);
    expect(m.mensagens.create.mock.calls[1][0].data).toMatchObject({ autor_tipo: 'sistema', tipo: 'diagnostico' });
  });

  it('síndico: avisa o console do condomínio', async () => {
    const m = montar();
    await m.servico.abrirComDiagnostico(3, { tipo: 'sindico', id: 9, nome: 'Marta' }, 'Resolver pelo painel Saúde: X', execucao);
    expect(m.mensagens.create.mock.calls[0][0].data).toMatchObject({ autor_tipo: 'sindico', autor_id: 9 });
    expect(m.realtime.emitToCondominio).toHaveBeenCalledWith(3, 'suporte:mensagem', { id_conversa: 1 });
  });

  it('anexar recusado (clique duplo) → 404 sem gravar mensagem; aceito → anexa antes de gravar', async () => {
    const m = montar({ id: 42, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, status: 'aberta', ia_ativa: 1, contexto: null });
    const recusa = jest.fn(async () => false);
    await expect(m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: X', execucao, recusa)).rejects.toMatchObject({ status: 404 });
    expect(recusa).toHaveBeenCalledWith(42);
    expect(m.mensagens.create).not.toHaveBeenCalled();
    const aceita = jest.fn(async () => true);
    await m.servico.abrirComDiagnostico(3, porteiro, 'Resolver pelo painel Saúde: X', execucao, aceita);
    expect(aceita).toHaveBeenCalledWith(42);
    expect(aceita.mock.invocationCallOrder[0]).toBeLessThan(m.mensagens.create.mock.invocationCallOrder[0]);
  });

  it('textoDiagnostico é a mesma função reexportada pela IA', () => {
    expect(textoDaIa).toBe(textoDiagnostico);
    expect(textoDiagnostico(execucao)).toBe('O que verifiquei: Zé — 101');
  });
});
