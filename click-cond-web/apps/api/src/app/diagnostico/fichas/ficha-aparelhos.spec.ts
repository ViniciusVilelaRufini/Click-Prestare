import { FichaAparelhos } from './ficha-aparelhos';
import { ContextoFicha, QuemAge } from '../diagnostico.tipos';

const ia: QuemAge = { tipo: 'ia', id: null, nome: 'IA' };
const ctx: ContextoFicha = { idCondominio: 1, quem: ia, idConversa: 9 };
const todas = ['aparelho.relogio_acertar', 'aparelho.reiniciar', 'conferencia.corrigir', 'aparelho.ping', 'aparelho.abrir_porta_teste'];

const aparelho = (o: any = {}) => ({
  id: 7, nome: 'Facial da entrada', fabricante: 'dahua', tipo: 'facial', ativo: true, online: true,
  agenteConectado: true, ouvinteAtivo: true, ultimoErro: null, relogioDesvioS: 2,
  acoes: todas.map((id) => ({ id, disponivel: true })), ...o,
});
const estado = (o: any = {}) => ({
  condominioAtivo: true,
  agente: { online: true, versao: '2026.12.15.3', eventosPendentes: 0, atualizacao: null, falaSuporte: true, ...(o.agente ?? {}) },
  aparelhos: o.aparelhos ?? [aparelho()],
  acoesAgente: [{ id: 'agente.atualizar', disponivel: true }, { id: 'agente.reiniciar', disponivel: true }],
});

function montar(est: any, versaoMaisNova: string | null = '2026.12.15.3', pedir?: jest.Mock) {
  const suporte: any = { estado: jest.fn().mockResolvedValue(est), pedir: pedir ?? jest.fn().mockResolvedValue({ id: 'p1', status: 'pendente' }) };
  const versoes: any = { getLatest: jest.fn().mockResolvedValue({ versao: versaoMaisNova, url: null, sha256: null }) };
  return { ficha: new FichaAparelhos(suporte, versoes), suporte };
}
const codigos = (r: any) => r.correcoes.map((c: any) => c.codigo);

describe('FichaAparelhos', () => {
  it('declara id e alvos', () => {
    const { ficha } = montar(estado());
    expect(ficha.id).toBe('aparelhos');
    expect(ficha.alvos).toEqual(['aparelho', 'portaria']);
  });

  it('agente offline: só escalar, com o achado do computador desligado', async () => {
    const { ficha } = montar(estado({ agente: { online: false } }));
    const r = await ficha.conferir(ctx, { tipo: 'portaria', id: null });
    expect(codigos(r)).toEqual(['escalar']);
    expect(r.achados[0]).toBe('O computador da portaria parece desligado ou sem internet; confira.');
    expect(r.verificacoes.find((v) => v.codigo === 'agente')?.estado).toBe('problema');
  });

  it('tudo certo: sem correções', async () => {
    const { ficha } = montar(estado());
    const r = await ficha.conferir(ctx, { tipo: 'portaria', id: null });
    expect(r.correcoes).toEqual([]);
    expect(r.verificacoes.some((v) => v.estado === 'problema' || v.estado === 'alerta')).toBe(false);
    expect(r.achados).toEqual([]);
  });

  it('desvio de 130 s: acertar_relogio sozinha', async () => {
    const { ficha, suporte } = montar(estado({ aparelhos: [aparelho({ relogioDesvioS: 130 })] }));
    const r = await ficha.conferir(ctx, { tipo: 'aparelho', id: 7 });
    const c = r.correcoes.find((x) => x.codigo === 'acertar_relogio:7')!;
    expect(c.autonomia).toBe('sozinha');
    expect(r.verificacoes.find((v) => v.codigo === 'relogio:7')?.estado).toBe('problema');
    await c.executar!({ tipo: 'sistema', id: null, nome: 'IA' });
    expect(suporte.pedir).toHaveBeenCalledWith(
      1, { acao: 'aparelho.relogio_acertar', idDevice: 7, confirmado: true }, { id: 0, nome: 'IA' }, { tipo: 'ia', canal: 'ia_console' },
    );
  });

  it('desvio de 60 s ou menos não é problema', async () => {
    const { ficha } = montar(estado({ aparelhos: [aparelho({ relogioDesvioS: -60 })] }));
    const r = await ficha.conferir(ctx, { tipo: 'aparelho', id: 7 });
    expect(codigos(r)).not.toContain('acertar_relogio:7');
  });

  it('relógio não medido vira nao_verificado', async () => {
    const { ficha } = montar(estado({ aparelhos: [aparelho({ relogioDesvioS: null })] }));
    const r = await ficha.conferir(ctx, { tipo: 'aparelho', id: 7 });
    expect(r.verificacoes.find((v) => v.codigo === 'relogio:7')?.estado).toBe('nao_verificado');
  });

  it('aparelho offline: reiniciar_aparelho pede confirmação', async () => {
    const { ficha, suporte } = montar(estado({ aparelhos: [aparelho({ online: false })] }));
    const r = await ficha.conferir(ctx, { tipo: 'aparelho', id: 7 });
    const c = r.correcoes.find((x) => x.codigo === 'reiniciar_aparelho:7')!;
    expect(c.autonomia).toBe('confirmar');
    await c.executar!({ tipo: 'porteiro', id: 12, nome: 'João' });
    expect(suporte.pedir).toHaveBeenCalledWith(
      1, { acao: 'aparelho.reiniciar', idDevice: 7, confirmado: true }, { id: 12, nome: 'João' }, { tipo: 'porteiro', canal: 'ia_console' },
    );
  });

  it('aparelho com erro também oferece reiniciar', async () => {
    const { ficha } = montar(estado({ aparelhos: [aparelho({ ultimoErro: 'timeout' })] }));
    const r = await ficha.conferir(ctx, { tipo: 'aparelho', id: 7 });
    expect(codigos(r)).toContain('reiniciar_aparelho:7');
  });

  it('versão atrás: atualizar_agente sozinha; reiniciar_agente confirmar', async () => {
    const { ficha, suporte } = montar(estado({ agente: { versao: '2026.12.01' } }));
    const r = await ficha.conferir(ctx, { tipo: 'portaria', id: null });
    expect(r.correcoes.find((c) => c.codigo === 'atualizar_agente')?.autonomia).toBe('sozinha');
    const res = await r.correcoes.find((c) => c.codigo === 'atualizar_agente')!.executar!(ia);
    expect(suporte.pedir.mock.calls[0][1]).toEqual({ acao: 'agente.atualizar', confirmado: true });
    expect(res.texto).toBe('Pedido enviado ao computador da portaria; o resultado aparece em instantes.');
  });

  it('conferir_cadastros só em facial com problema e a ação disponível', async () => {
    const sem = aparelho({ id: 8, ultimoErro: 'x', acoes: [{ id: 'conferencia.corrigir', disponivel: false }] });
    const { ficha } = montar(estado({ aparelhos: [aparelho({ ultimoErro: 'x' }), sem] }));
    const r = await ficha.conferir(ctx, { tipo: 'portaria', id: null });
    expect(codigos(r)).toContain('conferir_cadastros:7');
    expect(codigos(r)).not.toContain('conferir_cadastros:8');
  });

  it('nunca oferece abrir porta', async () => {
    const { ficha } = montar(estado({ agente: { versao: '2026.01.01' }, aparelhos: [aparelho({ online: false, relogioDesvioS: 500, ultimoErro: 'x' })] }));
    const r = await ficha.conferir(ctx, { tipo: 'portaria', id: null });
    expect(JSON.stringify(r)).not.toMatch(/abrir/i);
  });

  it('erro do pedir vira texto amigável', async () => {
    const pedir = jest.fn().mockRejectedValue(Object.assign(new Error('agente offline'), { status: 400 }));
    const { ficha } = montar(estado({ aparelhos: [aparelho({ online: false })] }), '2026.12.15.3', pedir);
    const r = await ficha.conferir(ctx, { tipo: 'aparelho', id: 7 });
    const res = await r.correcoes.find((c) => c.codigo === 'reiniciar_aparelho:7')!.executar!(ia);
    expect(res).toEqual({ ok: false, texto: 'Não consegui pedir isso agora: agente offline.' });
  });

  it('estado que falha vira nao_verificado, sem lançar', async () => {
    const { ficha, suporte } = montar(estado());
    suporte.estado.mockRejectedValue(new Error('boom'));
    const r = await ficha.conferir(ctx, { tipo: 'portaria', id: null });
    expect(r.verificacoes[0].estado).toBe('nao_verificado');
    expect(codigos(r)).toEqual(['escalar']);
  });
});
