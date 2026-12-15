import { Logger } from '@nestjs/common';
import {
  AQUECER_RAG_MS, MAX_RESPOSTAS_IA, SuporteIaService, TEXTO_FALHA_IA, TEXTO_FALHA_TEMPORARIA_IA, TEXTO_LIMITE_IA, resumoTecnico, textoSimples,
} from './suporte-ia.service';
import { TEXTO_ATENDENTE_CHAMADO } from '../suporte-conversas/suporte-conversas.service';

const conversa = (o: any = {}) => ({
  id: 42, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, aberta_por_nome: 'Carlos Porteiro',
  status: 'aberta', ia_ativa: true, pediu_atendente_em: null,
  contexto: { rota: '/visitantes', erros: ['GET /api/x 500'], versao_console: '1.0' }, ...o,
});
const msg = (id: number, autor_tipo: string, texto: string, o: any = {}) => ({
  id, id_conversa: 42, autor_tipo, autor_id: autor_tipo === 'ia' ? null : 5,
  autor_nome: autor_tipo === 'ia' ? 'Assistente Prestare' : 'Carlos Porteiro', tipo: 'texto', texto, dados: null, criada_em: new Date(), lida_em: null, ...o,
});
const resposta = (texto: string, chamadas: any[] = []) => ({
  texto, chamadas, partesModelo: chamadas.map((c, i) => ({ _bloco: { type: 'tool_use', id: `t${i}`, name: c.name, input: c.args } })),
});

const ESTADO_COMPLETO = {
  condominioAtivo: true,
  agente: { online: true, ultimoPollEm: '2026-12-15T11:59:00Z', versao: '2026.12.15.1', so: 'win', iniciadoEm: 'x', eventosPendentes: 3, atualizacao: null, falaSuporte: true },
  aparelhos: [
    { id: 1, nome: 'Portão social', fabricante: 'intelbras', modelo: 'SS 3530', ip: '192.168.0.20', tipo: 'facial', ativo: true, online: false, agenteConectado: false, ouvinteAtivo: false, ultimoErro: 'timeout', relogioDesvioS: 130, acoes: [{ id: 'aparelho.ping', disponivel: true }] },
  ],
  acoesAgente: [{ id: 'agente.estado', disponivel: true }],
};

function montar() {
  const conversas: any = {
    definirRespondedor: jest.fn(),
    porId: jest.fn(async () => conversa()),
    mensagens: jest.fn(async () => [msg(1, 'porteiro', 'Como cadastro um visitante?')]),
    contarDaIa: jest.fn(async () => 0),
    gravarDaIa: jest.fn(async (_id: number, m: any) => ({ id: 99, ...m })),
    pedirAtendente: jest.fn(async () => ({ conversa: conversa({ ia_ativa: false }), mensagem: { id: 100 } })),
    avisarConsole: jest.fn(),
    desligarIa: jest.fn(async () => true),
  };
  const ia: any = { isConfigured: true, gerarComFerramentas: jest.fn(async () => resposta('Claro! Vá em Visitantes.')) };
  const suporte: any = { estado: jest.fn(async () => ESTADO_COMPLETO) };
  const rag: any = { buscar: jest.fn(async () => ['Como usar > Cadastrar\nDashboard > Liberar visitante']), aquecer: jest.fn(async () => undefined) };
  const servico = new SuporteIaService(conversas, ia, suporte, rag);
  return { conversas, ia, suporte, rag, servico };
}

describe('SuporteIaService', () => {
  const envAntes = process.env['SUPORTE_IA'];
  beforeAll(() => Logger.overrideLogger(false));
  afterEach(() => {
    if (envAntes === undefined) delete process.env['SUPORTE_IA'];
    else process.env['SUPORTE_IA'] = envAntes;
  });

  it('registra-se como respondedor das conversas no init', () => {
    const { servico, conversas } = montar();
    servico.onModuleInit();
    expect(conversas.definirRespondedor).toHaveBeenCalledWith(expect.any(Function));
    servico.onModuleDestroy();
  });

  it(`aquece o índice do RAG ${AQUECER_RAG_MS / 1000} s depois de subir (erro engolido); destroy cancela`, async () => {
    jest.useFakeTimers();
    try {
      const { servico, rag } = montar();
      rag.aquecer.mockRejectedValue(new Error('bedrock fora'));
      servico.onModuleInit();
      jest.advanceTimersByTime(AQUECER_RAG_MS - 1);
      expect(rag.aquecer).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(rag.aquecer).toHaveBeenCalledTimes(1);
      const outro = montar();
      outro.servico.onModuleInit();
      outro.servico.onModuleDestroy();
      jest.advanceTimersByTime(AQUECER_RAG_MS);
      expect(outro.rag.aquecer).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('modelo chamado sem thinking, com 1024 tokens e sinal de cancelamento', async () => {
    const { servico, ia } = montar();
    await servico.responder(42);
    expect(ia.gerarComFerramentas.mock.calls[0][3]).toEqual({ semThinking: true, maxTokens: 1024, signal: expect.any(AbortSignal) });
  });

  it('responde quando a conversa está aberta com a IA ativa: grava como IA e avisa o console', async () => {
    const { servico, conversas, ia } = montar();
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: 'Claro! Vá em Visitantes.', tipo: 'texto', dados: null });
    expect(conversas.avisarConsole).toHaveBeenCalled();
    expect(conversas.pedirAtendente).not.toHaveBeenCalled();
  });

  it('prompt leva contexto, roteiros e trechos da base; ferramentas declaradas', async () => {
    const { servico, ia, rag } = montar();
    await servico.responder(42);
    const [contents, ferramentas, instrucao] = ia.gerarComFerramentas.mock.calls[0];
    expect(contents).toEqual([{ role: 'user', parts: [{ text: 'Como cadastro um visitante?' }] }]);
    expect(ferramentas.map((f: any) => f.name).sort()).toEqual(['chamar_atendente', 'estado_portaria', 'iniciar_guia']);
    expect(instrucao).toContain('Assistente Prestare');
    expect(instrucao).toContain('cadastrar-visitante');
    expect(instrucao).toContain('Dashboard > Liberar visitante');
    expect(instrucao).toContain('/visitantes');
    expect(rag.buscar).toHaveBeenCalledWith(expect.stringContaining('Como cadastro um visitante?'));
  });

  it('não responde em atendimento, com a IA desligada, resolvida ou sem mensagem nova do porteiro', async () => {
    for (const c of [conversa({ status: 'em_atendimento' }), conversa({ ia_ativa: false }), conversa({ status: 'resolvida' }), null]) {
      const { servico, conversas, ia } = montar();
      conversas.porId.mockResolvedValue(c);
      await expect(servico.responder(42)).resolves.toBe('inativa');
      expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    }
    const { servico, conversas, ia } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'oi'), msg(2, 'ia', 'Olá!')]);
    await expect(servico.responder(42)).resolves.toBe('nada');
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
  });

  it('SUPORTE_IA desligado ou IA não configurada → não responde', async () => {
    process.env['SUPORTE_IA'] = '0';
    let m = montar();
    await expect(m.servico.responder(42)).resolves.toBe('desligada');
    delete process.env['SUPORTE_IA'];
    m = montar();
    m.ia.isConfigured = false;
    await expect(m.servico.responder(42)).resolves.toBe('desligada');
    expect(m.ia.gerarComFerramentas).not.toHaveBeenCalled();
    expect(m.conversas.porId).not.toHaveBeenCalled();
  });

  it('IA desligada/sem configuração: a conversa é marcada sem IA (ia_ativa=0), sem quebrar se falhar', async () => {
    process.env['SUPORTE_IA'] = '0';
    let m = montar();
    await expect(m.servico.responder(42)).resolves.toBe('desligada');
    expect(m.conversas.desligarIa).toHaveBeenCalledWith(42);
    delete process.env['SUPORTE_IA'];

    m = montar();
    m.ia.isConfigured = false;
    m.conversas.desligarIa.mockRejectedValue(new Error('banco caiu'));
    await expect(m.servico.responder(42)).resolves.toBe('desligada');
    expect(m.conversas.desligarIa).toHaveBeenCalledWith(42);

    // Com a IA ligada nada é desligado.
    m = montar();
    await m.servico.responder(42);
    expect(m.conversas.desligarIa).not.toHaveBeenCalled();
  });

  it(`depois de ${MAX_RESPOSTAS_IA} respostas não responde mais e transfere para humano`, async () => {
    const { servico, conversas, ia } = montar();
    conversas.contarDaIa.mockResolvedValue(MAX_RESPOSTAS_IA);
    await expect(servico.responder(42)).resolves.toBe('limite');
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    expect(conversas.pedirAtendente).toHaveBeenCalledWith(42, TEXTO_LIMITE_IA);
    expect(conversas.avisarConsole).toHaveBeenCalled();
  });

  it('iniciar_guia com roteiro válido grava mensagem de guia com dados.roteiro_id', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'iniciar_guia', args: { roteiro_id: 'cadastrar-visitante' } }]))
      .mockResolvedValueOnce(resposta('Vou te mostrar na tela, passo a passo.'));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, {
      texto: 'Vou te mostrar na tela, passo a passo.', tipo: 'guia', dados: { roteiro_id: 'cadastrar-visitante' },
    });
    // O resultado da ferramenta volta para o modelo como functionResponse.
    const contents2 = ia.gerarComFerramentas.mock.calls[1][0];
    expect(contents2[contents2.length - 1].parts[0].functionResponse).toMatchObject({ name: 'iniciar_guia', response: { result: { ok: true } } });
  });

  it('iniciar_guia com id inválido é ignorado (o modelo recebe erro; mensagem fica texto)', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'iniciar_guia', args: { roteiro_id: 'apagar-tudo' } }]))
      .mockResolvedValueOnce(resposta('Esse passo a passo não existe; faça assim...'));
    await servico.responder(42);
    const contents2 = ia.gerarComFerramentas.mock.calls[1][0];
    expect(contents2[contents2.length - 1].parts[0].functionResponse.response.result.erro).toBeTruthy();
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: 'Esse passo a passo não existe; faça assim...', tipo: 'texto', dados: null });
  });

  it('o mesmo roteiro iniciado na resposta anterior não recomeça na fala seguinte (o guia já está na tela)', async () => {
    const { servico, conversas, ia } = montar();
    conversas.mensagens.mockResolvedValue([
      msg(1, 'porteiro', 'Pode iniciar o guia de visitante.'),
      msg(2, 'ia', 'Pronto, está na tela.', { tipo: 'guia', dados: { roteiro_id: 'cadastrar-visitante' } }),
      msg(3, 'porteiro', 'Com o que mais você pode me ajudar?'),
    ]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'iniciar_guia', args: { roteiro_id: 'cadastrar-visitante' } }]))
      .mockResolvedValueOnce(resposta('Ajudo com encomendas, delivery e mais.'));
    await servico.responder(42);
    const contents2 = ia.gerarComFerramentas.mock.calls[1][0];
    expect(contents2[contents2.length - 1].parts[0].functionResponse.response.result.erro).toMatch(/já está na tela/);
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: 'Ajudo com encomendas, delivery e mais.', tipo: 'texto', dados: null });
  });

  it('pedir para recomeçar inicia o mesmo roteiro de novo', async () => {
    const { servico, conversas, ia } = montar();
    conversas.mensagens.mockResolvedValue([
      msg(1, 'porteiro', 'Pode iniciar o guia de visitante.'),
      msg(2, 'ia', 'Pronto.', { tipo: 'guia', dados: { roteiro_id: 'cadastrar-visitante' } }),
      msg(3, 'porteiro', 'Me mostra de novo, me perdi.'),
    ]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'iniciar_guia', args: { roteiro_id: 'cadastrar-visitante' } }]))
      .mockResolvedValueOnce(resposta('Recomecei o passo a passo.'));
    await servico.responder(42);
    expect(conversas.gravarDaIa.mock.calls[0][1]).toMatchObject({ tipo: 'guia', dados: { roteiro_id: 'cadastrar-visitante' } });
  });

  it('roteiro iniciado há duas falas pode ser iniciado de novo (o porteiro voltou a pedir)', async () => {
    const { servico, conversas, ia } = montar();
    conversas.mensagens.mockResolvedValue([
      msg(1, 'porteiro', 'Como cadastro visitante?'),
      msg(2, 'ia', 'Pronto.', { tipo: 'guia', dados: { roteiro_id: 'cadastrar-visitante' } }),
      msg(3, 'porteiro', 'E encomenda?'),
      msg(4, 'ia', 'Na tela Encomendas...'),
      msg(5, 'porteiro', 'Como cadastro visitante mesmo?'),
    ]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'iniciar_guia', args: { roteiro_id: 'cadastrar-visitante' } }]))
      .mockResolvedValueOnce(resposta('Está na tela.'));
    await servico.responder(42);
    expect(conversas.gravarDaIa.mock.calls[0][1]).toMatchObject({ tipo: 'guia' });
  });

  it('guia sem texto final ganha uma frase padrão com o título do roteiro', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'iniciar_guia', args: { roteiro_id: 'receber-encomenda' } }]))
      .mockResolvedValueOnce(resposta(''));
    await servico.responder(42);
    const [, m] = conversas.gravarDaIa.mock.calls[0];
    expect(m.tipo).toBe('guia');
    expect(m.texto).toContain('Receber uma encomenda');
  });

  it('chamar_atendente grava a resposta e depois desliga a IA chamando o atendente', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'chamar_atendente', args: { motivo: 'facial offline há 1 hora' } }]))
      .mockResolvedValueOnce(resposta('Chamei um atendente da Prestare.'));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, expect.objectContaining({ texto: 'Chamei um atendente da Prestare.' }));
    expect(conversas.pedirAtendente).toHaveBeenCalledWith(42);
    expect(conversas.gravarDaIa.mock.invocationCallOrder[0]).toBeLessThan(conversas.pedirAtendente.mock.invocationCallOrder[0]);
  });

  it('1ª falha da IA: aviso temporário e a IA continua ligada; 2ª seguida: mensagem padrão e IA desligada', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas.mockRejectedValue(new Error('Bedrock 503'));
    await expect(servico.responder(42)).resolves.toBe('falha');
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: TEXTO_FALHA_TEMPORARIA_IA, tipo: 'texto', dados: null });
    expect(conversas.pedirAtendente).not.toHaveBeenCalled();
    expect(conversas.avisarConsole).toHaveBeenCalledTimes(1);
    await expect(servico.responder(42)).resolves.toBe('falha');
    expect(conversas.pedirAtendente).toHaveBeenCalledWith(42, TEXTO_FALHA_IA);
    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(1);
  });

  it('resposta boa entre duas falhas zera a contagem', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(resposta('ok'))
      .mockRejectedValueOnce(new Error('y'));
    await servico.responder(42);
    await servico.responder(42);
    await servico.responder(42);
    expect(conversas.pedirAtendente).not.toHaveBeenCalled();
  });

  it('resposta vazia ou laço sem fim de ferramentas contam como falha', async () => {
    let m = montar();
    m.ia.gerarComFerramentas.mockResolvedValue(resposta(''));
    await expect(m.servico.responder(42)).resolves.toBe('falha');
    m = montar();
    m.ia.gerarComFerramentas.mockResolvedValue(resposta('', [{ name: 'estado_portaria', args: {} }]));
    await expect(m.servico.responder(42)).resolves.toBe('falha');
    expect(m.ia.gerarComFerramentas).toHaveBeenCalledTimes(4);
    expect(m.conversas.gravarDaIa).toHaveBeenCalledWith(42, expect.objectContaining({ texto: TEXTO_FALHA_TEMPORARIA_IA }));
  });

  it('passou do teto de tempo → aborta a chamada ao modelo e a resposta atrasada não é gravada', async () => {
    const { servico, conversas, ia } = montar();
    servico.tetoMs = 20;
    let soltar: (v: any) => void = () => undefined;
    ia.gerarComFerramentas.mockReturnValue(new Promise((r) => (soltar = r)));
    await expect(servico.responder(42)).resolves.toBe('falha');
    const sinal: AbortSignal = ia.gerarComFerramentas.mock.calls[0][3].signal;
    expect(sinal.aborted).toBe(true);
    soltar(resposta('atrasada'));
    await new Promise((r) => setImmediate(r));
    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(1);
    expect(conversas.gravarDaIa.mock.calls[0][1].texto).toBe(TEXTO_FALHA_TEMPORARIA_IA);
  });

  it('chamar_atendente sem frase final: só a mensagem de atendente chamado (não a de falha)', async () => {
    const { servico, conversas, ia } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'chamar_atendente', args: { motivo: 'portão travado' } }]))
      .mockResolvedValueOnce(resposta(''));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(conversas.gravarDaIa).not.toHaveBeenCalled();
    expect(conversas.pedirAtendente).toHaveBeenCalledWith(42);
    expect(conversas.pedirAtendente).not.toHaveBeenCalledWith(42, TEXTO_FALHA_IA);
    expect(conversas.avisarConsole).toHaveBeenCalled();
    expect(TEXTO_ATENDENTE_CHAMADO).toContain('Um atendente da Prestare foi chamado');
  });

  it('base lenta: a busca no RAG tem prazo próprio e a resposta sai sem trechos', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { servico, rag, ia } = montar();
      rag.buscar.mockReturnValue(new Promise(() => undefined));
      const p = servico.responder(42);
      await jest.advanceTimersByTimeAsync(5_000);
      await expect(p).resolves.toBe('respondeu');
      expect(ia.gerarComFerramentas.mock.calls[0][2]).toContain('(nenhum trecho encontrado)');
    } finally {
      jest.useRealTimers();
    }
  });

  it('operadora assumiu durante a resposta: nada é gravado nem desligado de novo', async () => {
    const { servico, conversas, ia } = montar();
    conversas.gravarDaIa.mockResolvedValue(null);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'chamar_atendente', args: { motivo: 'x' } }]))
      .mockResolvedValueOnce(resposta('ok'));
    await expect(servico.responder(42)).resolves.toBe('descartada');
    expect(conversas.pedirAtendente).not.toHaveBeenCalled();
    expect(conversas.avisarConsole).not.toHaveBeenCalled();
  });

  it('estado_portaria devolve só estado técnico (sem IP, ações ou pessoas) e nenhum nome vai ao modelo', async () => {
    const { servico, ia, suporte } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'estado_portaria', args: {} }]))
      .mockResolvedValueOnce(resposta('O facial do Portão social está offline.'));
    await servico.responder(42);
    expect(suporte.estado).toHaveBeenCalledWith(3);
    const [contents2, , instrucao] = ia.gerarComFerramentas.mock.calls[1];
    const resultado = contents2[contents2.length - 1].parts[0].functionResponse.response.result;
    expect(resultado).toEqual({
      agente: { online: true, versao: '2026.12.15.1', ultimo_contato: '2026-12-15T11:59:00Z', eventos_na_fila: 3 },
      aparelhos: [{ nome: 'Portão social', tipo: 'facial', fabricante: 'intelbras', ativo: true, online: false, motivo: 'aparelho sem comunicação', ultimo_erro: 'timeout', relogio_desvio_s: 130 }],
    });
    const tudo = JSON.stringify(ia.gerarComFerramentas.mock.calls) + instrucao;
    expect(tudo).not.toContain('Carlos');
    expect(tudo).not.toContain('192.168');
  });

  it('histórico: últimas 20 mensagens, porteiro = user, IA = model; mensagens seguidas do mesmo lado se juntam', async () => {
    const { servico, ia, conversas } = montar();
    const muitas = Array.from({ length: 30 }, (_, i) => msg(i + 1, i % 2 ? 'ia' : 'porteiro', `m${i + 1}`));
    muitas.push(msg(31, 'sistema', 'Atendimento encerrado'), msg(32, 'porteiro', 'mais uma'), msg(33, 'porteiro', 'e outra'));
    conversas.mensagens.mockResolvedValue(muitas);
    await servico.responder(42);
    const contents = ia.gerarComFerramentas.mock.calls[0][0];
    expect(contents[0].role).toBe('user');
    expect(contents[contents.length - 1]).toEqual({ role: 'user', parts: [{ text: 'mais uma\n\ne outra' }] });
    for (let i = 1; i < contents.length; i++) expect(contents[i].role).not.toBe(contents[i - 1].role);
    expect(JSON.stringify(contents)).not.toContain('"m13"');
  });

  it('mensagem de guia anterior entra no histórico com o roteiro', async () => {
    const { servico, ia, conversas } = montar();
    conversas.mensagens.mockResolvedValue([
      msg(1, 'porteiro', 'como recebo encomenda?'),
      msg(2, 'ia', 'Vou te mostrar.', { tipo: 'guia', dados: { roteiro_id: 'receber-encomenda' } }),
      msg(3, 'porteiro', 'não achei o botão'),
    ]);
    await servico.responder(42);
    const contents = ia.gerarComFerramentas.mock.calls[0][0];
    expect(contents[1].parts[0].text).toContain('receber-encomenda');
  });
});

describe('resumoTecnico', () => {
  it('motivo do aparelho offline', () => {
    const r = resumoTecnico({
      agente: { online: false, versao: null, ultimoPollEm: null, eventosPendentes: null },
      aparelhos: [
        { nome: 'A', tipo: 'facial', ativo: false, online: false },
        { nome: 'B', tipo: 'facial', ativo: true, online: false },
        { nome: 'C', tipo: 'facial', ativo: true, online: true },
      ],
    } as any);
    expect(r.aparelhos.map((a: any) => a.motivo)).toEqual(['aparelho desativado', 'agente offline', null]);
  });
});

describe('SuporteIaService — mensagens que chegam durante a resposta', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('segunda mensagem no meio: uma volta a mais, com a mensagem nova depois da resposta anterior', async () => {
    const { servico, conversas, ia } = montar();
    const historico: any[] = [msg(1, 'porteiro', 'como recebo encomenda?')];
    conversas.mensagens.mockImplementation(async () => [...historico]);
    conversas.gravarDaIa.mockImplementation(async (_id: number, m: any) => {
      const gravada = msg(historico.length + 10, 'ia', m.texto);
      historico.push(gravada);
      return gravada;
    });
    let soltar: () => void = () => undefined;
    ia.gerarComFerramentas
      .mockImplementationOnce(() => new Promise((r) => (soltar = () => r(resposta('Vá em Encomendas.')))))
      .mockResolvedValueOnce(resposta('O botão fica no alto da tela.'));

    const primeira = servico.responder(42);
    await new Promise((r) => setImmediate(r));
    // Porteiro manda outra mensagem enquanto a IA pensa (id menor que o da resposta que ainda vai ser gravada).
    historico.push(msg(2, 'porteiro', 'não achei o botão'));
    await expect(servico.responder(42)).resolves.toBe('ocupada');
    soltar();
    await expect(primeira).resolves.toBe('respondeu');

    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(2);
    const contents2 = ia.gerarComFerramentas.mock.calls[1][0];
    expect(contents2.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
    expect(contents2[2].parts[0].text).toBe('não achei o botão');
    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(2);
  });

  it('várias mensagens antes de a IA começar: uma resposta só', async () => {
    const { servico, conversas, ia } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'oi'), msg(2, 'porteiro', 'o facial parou')]);
    await Promise.all([servico.responder(42), servico.responder(42)]);
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
  });
});

describe('textoSimples (o console mostra texto puro, sem markdown)', () => {
  it('tira negrito, itálico, título e crase, mantendo o conteúdo e a lista numerada', () => {
    expect(textoSimples('O guia de **Cadastrar um visitante** já está na tela.')).toBe('O guia de Cadastrar um visitante já está na tela.');
    expect(textoSimples('Está __online__ e *sem erros*.')).toBe('Está online e sem erros.');
    expect(textoSimples('## Passos\n1. Abra `Visitantes`\n2. Clique em Novo')).toBe('Passos\n1. Abra Visitantes\n2. Clique em Novo');
    expect(textoSimples('- item um\n* item dois')).toBe('• item um\n• item dois');
  });
  it('não estraga texto comum (multiplicação, horário, e-mail com _)', () => {
    expect(textoSimples('Faça 2 * 3 tentativas às 10:30.')).toBe('Faça 2 * 3 tentativas às 10:30.');
    expect(textoSimples('suporte_prestare')).toBe('suporte_prestare');
  });
});
