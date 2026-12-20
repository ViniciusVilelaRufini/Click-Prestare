import { ConflictException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { SaudeService, ItemSaude, GrupoSaude, MAPA_ITEM, TipoItemSaude } from './saude.service';
import { DiagnosticoService } from './diagnostico.service';
import { Alvo, CorrecaoOferecida, Ficha, QuemAge } from './diagnostico.tipos';

const porteiro: QuemAge = { tipo: 'porteiro', id: 5, nome: 'Carlos' };

function item(tipo: TipoItemSaude, alvo: Alvo, acao?: 'aplicar' | 'conversar'): ItemSaude {
  const m = MAPA_ITEM[tipo];
  return {
    chave: `${tipo}:${alvo.tipo}:${alvo.id ?? 0}`, tipo, titulo: 'Título', texto: 'Texto', desde: null, alvo,
    ficha: m.ficha, acao: acao ?? (m.sozinha ? 'aplicar' : 'conversar'),
  };
}

/** Motor real (com prisma falso) + fichas falsas: a correção `sozinha` chama o facial de verdade (espião). */
function montar(grupos: GrupoSaude[], correcoes: (alvo: Alvo) => CorrecaoOferecida[]) {
  const linhas: any[] = [];
  const prisma: any = {
    diagnostico_Execucoes: {
      create: jest.fn(async ({ data }: any) => { linhas.push(data); return data; }),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findMany: jest.fn(async () => []),
    },
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const diagnostico = new DiagnosticoService(prisma, auditoria);
  const facial = { syncMorador: jest.fn(async () => undefined), acertarRelogio: jest.fn(async (_id: number) => undefined) };
  const ficha = (id: Ficha['id'], alvos: Ficha['alvos']): Ficha => ({
    id, alvos,
    conferir: async (_ctx, alvo) => ({
      rotulo: `Rótulo ${alvo.tipo} ${alvo.id}`,
      verificacoes: [{ codigo: 'x', titulo: 'X', estado: 'problema', texto: 't' }],
      achados: ['achado'],
      correcoes: correcoes(alvo),
    }),
  });
  diagnostico.registrar(ficha('pessoa', ['morador', 'visitante', 'pessoa', 'prestador']));
  diagnostico.registrar(ficha('aparelhos', ['aparelho', 'portaria']));
  diagnostico.registrar(ficha('convite', ['pessoa', 'visitante']));
  diagnostico.registrar(ficha('entrega', ['encomenda']));
  diagnostico.registrar(ficha('app', ['morador']));
  const executar = jest.spyOn(diagnostico, 'executar');
  const corrigir = jest.spyOn(diagnostico, 'corrigir');
  const saude = new SaudeService({} as any, {} as any, auditoria, diagnostico);
  const levantar = jest.spyOn(saude, 'levantar').mockImplementation(async () => ({
    geradoEm: 'x', ultimaVarreduraEm: null, varreduraLigada: true, grupos,
  }));
  return { saude, diagnostico, executar, corrigir, levantar, facial, linhas, auditoria };
}

describe('SaudeService.resolver (R6)', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('rosto_erro com regravar_rosto oferecido → aplicada e syncMorador chamado', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => [
      { codigo: 'regravar_rosto', titulo: 'Regravar', autonomia: 'sozinha', executar: async () => { await m.facial.syncMorador(7); return { ok: true, texto: 'Rosto enviado de novo.' }; } },
    ]);
    const r = await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro);
    expect(r).toMatchObject({ acao: 'aplicada', ok: true, texto: 'Rosto enviado de novo.' });
    expect((r as any).idExecucao).toMatch(/^[0-9a-f]{32}$/);
    expect(m.facial.syncMorador).toHaveBeenCalledWith(7);
    expect(m.levantar).toHaveBeenCalledWith(3, expect.objectContaining({ semCache: true, tipos: ['rosto_erro'] }));
    expect(m.executar).toHaveBeenCalledWith('pessoa', { idCondominio: 3, quem: porteiro, origem: 'painel' }, alvo);
    expect(m.linhas[0]).toMatchObject({ origem: 'painel', solicitante_tipo: 'porteiro', solicitante_id: 5 });
    // Auditoria SUPORTE_IA do motor, com o humano que clicou.
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'SUPORTE_IA', usuario_nome: 'Carlos' }));
  });

  it('item sumiu → 404 "Esse item já foi resolvido."', async () => {
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', { tipo: 'morador', id: 8 })] }], () => []);
    await expect(m.saude.resolver(3, { tipo: 'rosto_erro', alvo: { tipo: 'morador', id: 7 } }, porteiro)).rejects.toThrow(
      new NotFoundException('Esse item já foi resolvido.'),
    );
    expect(m.executar).not.toHaveBeenCalled();
  });

  it('grupo sem leitura agora (naoVerificado) → 503, sem rodar a ficha', async () => {
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 0, itens: [], naoVerificado: true }], () => []);
    await expect(m.saude.resolver(3, { tipo: 'rosto_erro', alvo: { tipo: 'morador', id: 7 } }, porteiro)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(m.executar).not.toHaveBeenCalled();
  });

  it('duas chamadas concorrentes no mesmo item: só uma aplica, a outra leva 409', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => [
      { codigo: 'regravar_rosto', titulo: 'Regravar', autonomia: 'sozinha', executar: async () => ({ ok: true, texto: 'ok' }) },
    ]);
    const real = m.levantar.getMockImplementation()!;
    m.levantar.mockImplementation(async (...a: any[]) => { await new Promise((r) => setTimeout(r, 20)); return (real as any)(...a); });
    const [a, b] = await Promise.allSettled([
      m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro),
      m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro),
    ]);
    const ok = [a, b].filter((x) => x.status === 'fulfilled');
    const erro = [a, b].filter((x) => x.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(erro).toHaveLength(1);
    expect(erro[0].reason).toBeInstanceOf(ConflictException);
    expect(erro[0].reason.message).toBe('Já estão resolvendo esse item.');
    expect(m.corrigir).toHaveBeenCalledTimes(1);
    // Terminou: a trava é solta e uma nova chamada passa.
    await expect(m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro)).resolves.toBeDefined();
  });

  // Revisão final: a trava dura 90 s, guarda um token do pedido e só é solta por quem a criou.
  it('trava de 90 s com token aleatório do pedido', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => []);
    const criar = jest.spyOn(m.saude.estado, 'criarSeAusente');
    await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro);
    await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro);
    expect(criar).toHaveBeenCalledTimes(2);
    const [chave, token1, ttl] = criar.mock.calls[0] as [string, string, number];
    expect(chave).toBe('saude:resolver:3:rosto_erro:rosto_erro:morador:7');
    expect(ttl).toBe(90_000);
    expect(token1).toMatch(/^[0-9a-f]{32}$/);
    expect(criar.mock.calls[1][1]).not.toBe(token1);
  });

  it('a trava que venceu e foi pega por outro pedido não é solta por quem terminou depois', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const chave = 'saude:resolver:3:rosto_erro:rosto_erro:morador:7';
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => []);
    const real = m.levantar.getMockImplementation()!;
    m.levantar.mockImplementationOnce(async (...a: any[]) => {
      // Simula a trava deste pedido vencida e tomada por outro pedido no meio do caminho.
      await m.saude.estado.remover(chave);
      expect(await m.saude.estado.criarSeAusente(chave, 'token-do-outro', 90_000)).toBe(true);
      return (real as any)(...a);
    });
    await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro);
    // A trava do outro pedido continua: um novo clique ainda leva 409.
    await expect(m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro)).rejects.toBeInstanceOf(ConflictException);
  });

  it('sem o serviço de diagnóstico → 503 (não 404)', async () => {
    const saude = new SaudeService({} as any, {} as any, {} as any, undefined);
    await expect(saude.resolver(3, { tipo: 'rosto_erro', alvo: { tipo: 'morador', id: 7 } }, porteiro)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('tipo desconhecido → 404 sem levantar', async () => {
    const m = montar([], () => []);
    await expect(m.saude.resolver(3, { tipo: 'xyz' as any, alvo: { tipo: 'morador', id: 7 } }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.levantar).not.toHaveBeenCalled();
  });

  it('foto_ruim → chat (pedir_foto_app não é aplicado)', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const enviar = jest.fn(async () => ({ ok: true, texto: 'Pedido.' }));
    const m = montar([{ tipo: 'foto_ruim', titulo: 'F', total: 1, itens: [item('foto_ruim', alvo)] }], () => [
      { codigo: 'pedir_foto_app', titulo: 'Pedir foto', autonomia: 'confirmar', executar: enviar },
    ]);
    const r = await m.saude.resolver(3, { tipo: 'foto_ruim', alvo }, porteiro);
    expect(r).toEqual({ acao: 'chat', idExecucao: expect.stringMatching(/^[0-9a-f]{32}$/), rotulo: 'Rótulo morador 7' });
    expect(enviar).not.toHaveBeenCalled();
    expect(m.corrigir).not.toHaveBeenCalled();
  });

  it('correção confirmar com o mesmo código do mapa nunca é aplicada pelo painel', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const exec = jest.fn(async () => ({ ok: true, texto: 'x' }));
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => [
      { codigo: 'regravar_rosto', titulo: 'Regravar', autonomia: 'confirmar', executar: exec },
    ]);
    const r = await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro);
    expect(r.acao).toBe('chat');
    expect(exec).not.toHaveBeenCalled();
    expect(m.corrigir).not.toHaveBeenCalled();
  });

  it('correção sozinha "só síndico" pedida pelo porteiro → chat', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const exec = jest.fn(async () => ({ ok: true, texto: 'x' }));
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => [
      { codigo: 'regravar_rosto', titulo: 'Regravar', autonomia: 'sozinha', soSindico: true, executar: exec },
    ]);
    expect((await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro)).acao).toBe('chat');
    expect(exec).not.toHaveBeenCalled();
  });

  it('relogio aplica acertar_relogio:<id> do aparelho certo', async () => {
    const alvo: Alvo = { tipo: 'aparelho', id: 12 };
    const m = montar([{ tipo: 'relogio', titulo: 'Rel', total: 2, itens: [item('relogio', { tipo: 'aparelho', id: 11 }), item('relogio', alvo)] }], () => [
      { codigo: 'acertar_relogio:11', titulo: 'Acertar 11', autonomia: 'sozinha', executar: async () => { await m.facial.acertarRelogio(11); return { ok: true, texto: '11' }; } },
      { codigo: 'acertar_relogio:12', titulo: 'Acertar 12', autonomia: 'sozinha', executar: async () => { await m.facial.acertarRelogio(12); return { ok: true, texto: 'Relógio acertado.' }; } },
    ]);
    const r = await m.saude.resolver(3, { tipo: 'relogio', alvo }, porteiro);
    expect(r).toMatchObject({ acao: 'aplicada', ok: true, texto: 'Relógio acertado.' });
    expect(m.facial.acertarRelogio).toHaveBeenCalledTimes(1);
    expect(m.facial.acertarRelogio).toHaveBeenCalledWith(12);
    expect(m.executar).toHaveBeenCalledWith('aparelhos', expect.objectContaining({ origem: 'painel' }), alvo);
  });

  it('pin_erro conflito → chat (regravar_pin oferecido não é aplicado)', async () => {
    const alvo: Alvo = { tipo: 'pessoa', id: 40 };
    const exec = jest.fn(async () => ({ ok: true, texto: 'x' }));
    const m = montar([{ tipo: 'pin_erro', titulo: 'P', total: 1, itens: [item('pin_erro', alvo, 'conversar')] }], () => [
      { codigo: 'regravar_pin', titulo: 'Regravar PIN', autonomia: 'sozinha', executar: exec },
    ]);
    expect((await m.saude.resolver(3, { tipo: 'pin_erro', alvo }, porteiro)).acao).toBe('chat');
    expect(exec).not.toHaveBeenCalled();
  });

  it('pin_erro erro → aplica regravar_pin', async () => {
    const alvo: Alvo = { tipo: 'pessoa', id: 40 };
    const exec = jest.fn(async () => ({ ok: true, texto: 'PIN gravado de novo.' }));
    const m = montar([{ tipo: 'pin_erro', titulo: 'P', total: 1, itens: [item('pin_erro', alvo, 'aplicar')] }], () => [
      { codigo: 'regravar_pin', titulo: 'Regravar PIN', autonomia: 'sozinha', executar: exec },
    ]);
    expect(await m.saude.resolver(3, { tipo: 'pin_erro', alvo }, porteiro)).toMatchObject({ acao: 'aplicada', texto: 'PIN gravado de novo.' });
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('agente_offline (alvo portaria sem id) casa a chave com id nulo', async () => {
    const alvo: Alvo = { tipo: 'portaria', id: null };
    const m = montar([{ tipo: 'agente_offline', titulo: 'A', total: 1, itens: [item('agente_offline', alvo)] }], () => []);
    const r = await m.saude.resolver(3, { tipo: 'agente_offline', alvo: { tipo: 'portaria', id: null } }, porteiro);
    expect(r.acao).toBe('chat');
    expect(m.executar).toHaveBeenCalledWith('aparelhos', expect.anything(), alvo);
  });

  it('a situação mudou (ficha não oferece mais a correção) → chat', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const m = montar([{ tipo: 'rosto_erro', titulo: 'R', total: 1, itens: [item('rosto_erro', alvo)] }], () => []);
    expect(await m.saude.resolver(3, { tipo: 'rosto_erro', alvo }, porteiro)).toMatchObject({ acao: 'chat' });
  });

  it('procura além dos 50 primeiros da lista (pede o grupo sem corte)', async () => {
    const m = montar([], () => []);
    m.levantar.mockResolvedValue({ geradoEm: 'x', ultimaVarreduraEm: null, varreduraLigada: true, grupos: [] });
    await expect(m.saude.resolver(3, { tipo: 'sem_app', alvo: { tipo: 'morador', id: 1 } }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(m.levantar).toHaveBeenCalledWith(3, { semCache: true, tipos: ['sem_app'], semCorte: true });
  });
  it('Resolver de rosto_duplicado roda a ficha pessoa e responde { acao: "chat" }', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const descartar = jest.fn(async () => ({ ok: true, texto: 'Aviso tirado.' }));
    const m = montar([{ tipo: 'rosto_duplicado', titulo: 'D', total: 1, itens: [item('rosto_duplicado', alvo)] }], () => [
      { codigo: 'descartar_duplicado:31', titulo: 'Não é a mesma pessoa (tirar o aviso)', autonomia: 'confirmar', executar: descartar },
    ]);
    expect(item('rosto_duplicado', alvo).acao).toBe('conversar');
    const r = await m.saude.resolver(3, { tipo: 'rosto_duplicado', alvo }, porteiro);
    expect(r).toEqual({ acao: 'chat', idExecucao: expect.stringMatching(/^[0-9a-f]{32}$/), rotulo: 'Rótulo morador 7' });
    expect(m.executar).toHaveBeenCalledWith('pessoa', { idCondominio: 3, quem: porteiro, origem: 'painel' }, alvo);
    expect(descartar).not.toHaveBeenCalled();
    expect(m.corrigir).not.toHaveBeenCalled();

    const pessoa: Alvo = { tipo: 'pessoa', id: 40 };
    const t = montar([{ tipo: 'rosto_trocado', titulo: 'T', total: 1, itens: [item('rosto_trocado', pessoa)] }], () => []);
    expect(await t.saude.resolver(3, { tipo: 'rosto_trocado', alvo: pessoa }, porteiro)).toMatchObject({ acao: 'chat' });
    expect(t.executar).toHaveBeenCalledWith('pessoa', expect.objectContaining({ origem: 'painel' }), pessoa);
  });

  it('17/12: "Tirar a foto" no rosto_duplicado nunca é aplicada pelo painel; no chat o porteiro confirma, ela roda e vai à auditoria', async () => {
    const alvo: Alvo = { tipo: 'morador', id: 7 };
    const tirar = jest.fn(async () => ({ ok: true, texto: 'Pronto: a foto saiu.' }));
    const confirmacao = 'A foto de Carla Dias sai do cadastro e o rosto sai dos faciais. O cadastro continua; a foto não volta.';
    const m = montar([{ tipo: 'rosto_duplicado', titulo: 'D', total: 1, itens: [item('rosto_duplicado', alvo)] }], () => [
      { codigo: 'descartar_duplicado:31', titulo: 'Não é a mesma pessoa (tirar o aviso)', autonomia: 'confirmar', executar: jest.fn() },
      { codigo: 'tirar_foto:31:pessoa:40', titulo: 'Tirar a foto de Carla Dias', autonomia: 'confirmar', confirmacao, executar: tirar },
    ]);
    const r = await m.saude.resolver(3, { tipo: 'rosto_duplicado', alvo }, porteiro);
    expect(r.acao).toBe('chat');
    expect(tirar).not.toHaveBeenCalled();
    expect(m.corrigir).not.toHaveBeenCalled();

    // O chat mostra a execução: a correção pública leva o texto da confirmação e não é "só síndico".
    const ex = await m.diagnostico.executar('pessoa', { idCondominio: 3, quem: porteiro, idConversa: 9 }, alvo);
    const c = ex.correcoes.find((x) => x.codigo === 'tirar_foto:31:pessoa:40')!;
    expect(c).toMatchObject({ autonomia: 'confirmar', soSindico: false, confirmacao, estado: 'oferecida' });
    // A IA não confirma por ninguém.
    await expect(m.diagnostico.corrigir(c.id, { idCondominio: 3, quem: { tipo: 'ia', id: null, nome: 'IA' } })).rejects.toThrow();
    expect(tirar).not.toHaveBeenCalled();
    // Sem a confirmação da caixa (aba antiga, CRM antigo): não roda (I1).
    await expect(m.diagnostico.corrigir(c.id, { idCondominio: 3, quem: porteiro })).resolves.toMatchObject({ ok: false, estado: 'oferecida' });
    expect(tirar).not.toHaveBeenCalled();
    // O porteiro (e o síndico) confirmam na caixa.
    await expect(m.diagnostico.corrigir(c.id, { idCondominio: 3, quem: porteiro, confirmado: true })).resolves.toMatchObject({ ok: true, estado: 'aplicada' });
    expect(tirar).toHaveBeenCalledWith(porteiro);
    expect(m.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
      acao: 'SUPORTE_IA', usuario_nome: 'Carlos', detalhes: expect.objectContaining({ codigo: 'tirar_foto:31:pessoa:40', alvo }),
    }));
  });
});
