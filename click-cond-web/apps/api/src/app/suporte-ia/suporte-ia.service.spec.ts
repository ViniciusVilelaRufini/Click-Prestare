import { ForbiddenException, Logger } from '@nestjs/common';
import {
  AQUECER_RAG_MS, MAX_RESPOSTAS_IA, MAX_VOLTAS_DIAGNOSTICO, SuporteIaService, TETO_DIAGNOSTICO_MS, TETO_MS, TEXTO_FALHA_IA,
  TEXTO_FALHA_TEMPORARIA_IA, TEXTO_LIMITE_IA, TEXTO_VERIFICACOES, resumoTecnico, textoSimples,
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
  const diagnostico: any = {
    executar: jest.fn(async () => execucao()),
    corrigir: jest.fn(async () => ({ ok: true, texto: 'Regravei o rosto no facial da entrada.', estado: 'aplicada' })),
    consultar: jest.fn((id: string) => execucao().correcoes.find((c: any) => c.id === id) ?? null),
  };
  const busca: any = { buscar: jest.fn(async () => [{ tipo: 'morador', id: 812, rotulo: 'Ana Souza — morador, A 204' }]) };
  const servico = new SuporteIaService(conversas, ia, suporte, rag, diagnostico, busca);
  return { conversas, ia, suporte, rag, diagnostico, busca, servico };
}

/** Execução do motor (já sem CPF/telefone/e-mail). */
const execucao = (o: any = {}) => ({
  id: 'e1',
  ficha: 'pessoa',
  rotulo: 'Ana Souza — A 204',
  verificacoes: [
    { codigo: 'foto', titulo: 'Foto do cadastro', estado: 'problema', texto: 'A foto está de lado.', detalhe: 'yaw 41' },
    { codigo: 'rosto', titulo: 'Rosto no facial', estado: 'ok', texto: 'Gravado no facial da entrada.' },
  ],
  achados: ['A foto está de lado; o facial não reconhece.'],
  correcoes: [
    { id: 'e1.regravar_rosto', codigo: 'regravar_rosto', titulo: 'Regravar o rosto no facial', autonomia: 'sozinha', soSindico: false, estado: 'oferecida' },
    { id: 'e1.pedir_foto', codigo: 'pedir_foto', titulo: 'Pedir foto nova pelo app', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' },
    { id: 'e1.foto_no_balcao', codigo: 'foto_no_balcao', titulo: 'Tirar a foto agora (passo a passo)', autonomia: 'guia', soSindico: false, roteiroId: 'cadastrar-foto-facial-morador', estado: 'oferecida' },
    { id: 'e1.destravar', codigo: 'destravar', titulo: 'Destravar o login', autonomia: 'confirmar', soSindico: true, estado: 'oferecida' },
    { id: 'e1.escalar', codigo: 'escalar', titulo: 'Chamar um atendente', autonomia: 'escalar', soSindico: false, estado: 'oferecida' },
  ],
  duracaoMs: 120,
  ...o,
});
/**
 * Resultado da i-ésima ferramenta que voltou ao modelo antes da chamada `n` (o array `contents` é o mesmo em
 * todas as chamadas e cresce: a n-ésima resposta de ferramenta é o n-ésimo turno com functionResponse).
 */
const resultadoNaChamada = (ia: any, n: number, i = 0) => {
  const calls = ia.gerarComFerramentas.mock.calls;
  const contents = calls[calls.length - 1][0];
  const respostas = contents.filter((c: any) => c.parts?.[0]?.functionResponse);
  return respostas[n - 1].parts[i].functionResponse.response.result;
};
const CTX_IA = { idCondominio: 3, quem: { tipo: 'ia', id: null, nome: 'Assistente Prestare' }, idConversa: 42 };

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
    expect(conversas.definirRespondedor).toHaveBeenCalledWith(expect.any(Function), expect.any(Function));
    servico.onModuleDestroy();
  });

  it('informa às conversas se a IA está ligada (SUPORTE_IA e configuração)', () => {
    const { servico, conversas, ia } = montar();
    servico.onModuleInit();
    const ligada = conversas.definirRespondedor.mock.calls[0][1] as () => boolean;
    expect(ligada()).toBe(true);
    process.env['SUPORTE_IA'] = '0';
    expect(ligada()).toBe(false);
    delete process.env['SUPORTE_IA'];
    ia.isConfigured = false;
    expect(ligada()).toBe(false);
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
    expect(ferramentas.map((f: any) => f.name).sort()).toEqual([
      'buscar', 'chamar_atendente', 'corrigir', 'diagnosticar', 'estado_portaria', 'iniciar_guia',
    ]);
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

describe('SuporteIaService — buscar, diagnosticar e corrigir', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('buscar → diagnosticar: quem age é a IA, o modelo recebe o resumo e a mensagem diagnostico vem depois do texto', async () => {
    const { servico, conversas, ia, busca, diagnostico } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'A Ana do 204 não consegue entrar')]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Ana 204' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]))
      .mockResolvedValueOnce(resposta('A foto da Ana está de lado. Clique em Pedir foto nova pelo app.'));
    await expect(servico.responder(42)).resolves.toBe('respondeu');

    expect(busca.buscar).toHaveBeenCalledWith(3, 'Ana 204', undefined);
    expect(resultadoNaChamada(ia, 1)).toEqual({ candidatos: [{ tipo: 'morador', id: 812, rotulo: 'Ana Souza — morador, A 204' }] });
    expect(diagnostico.executar).toHaveBeenCalledWith('pessoa', CTX_IA, { tipo: 'morador', id: 812 });
    expect(resultadoNaChamada(ia, 2)).toEqual({
      rotulo: 'Ana Souza — A 204',
      verificacoes: [
        { titulo: 'Foto do cadastro', estado: 'problema', texto: 'A foto está de lado.' },
        { titulo: 'Rosto no facial', estado: 'ok', texto: 'Gravado no facial da entrada.' },
      ],
      achados: ['A foto está de lado; o facial não reconhece.'],
      correcoes: [
        { id: 'e1.regravar_rosto', titulo: 'Regravar o rosto no facial', autonomia: 'sozinha' },
        { id: 'e1.pedir_foto', titulo: 'Pedir foto nova pelo app', autonomia: 'confirmar' },
        { id: 'e1.foto_no_balcao', titulo: 'Tirar a foto agora (passo a passo)', autonomia: 'guia' },
        { id: 'e1.destravar', titulo: 'Destravar o login', autonomia: 'confirmar', so_sindico: true },
        { id: 'e1.escalar', titulo: 'Chamar um atendente', autonomia: 'escalar' },
      ],
    });

    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(2);
    expect(conversas.gravarDaIa.mock.calls[0][1]).toEqual({
      texto: 'A foto da Ana está de lado. Clique em Pedir foto nova pelo app.', tipo: 'texto', dados: null,
    });
    const [id2, m2] = conversas.gravarDaIa.mock.calls[1];
    expect(id2).toBe(42);
    expect(m2).toEqual({ texto: expect.stringContaining('Ana Souza'), tipo: 'diagnostico', dados: { execucao: execucao() } });
    expect(conversas.avisarConsole).toHaveBeenCalledTimes(1);
  });

  it('diagnosticar com tipo trocado (visitante) e id de candidato pessoa → usa o tipo do candidato; tipo certo segue igual', async () => {
    const { servico, ia, busca, diagnostico } = montar();
    busca.buscar.mockResolvedValue([{ tipo: 'pessoa', id: 2000043, rotulo: 'Vinícius Vilela Rufini — visitante' }]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Vinícius' } }]))
      .mockResolvedValueOnce(resposta('', [
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'visitante', alvo_id: 2000043 } },
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'pessoa', alvo_id: 2000043 } },
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'visitante', alvo_id: 555 } },
      ]))
      .mockResolvedValueOnce(resposta('Pronto.'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenNthCalledWith(1, 'pessoa', CTX_IA, { tipo: 'pessoa', id: 2000043 });
    expect(diagnostico.executar).toHaveBeenNthCalledWith(2, 'pessoa', CTX_IA, { tipo: 'pessoa', id: 2000043 });
    // id que não veio do buscar: não mexe no tipo.
    expect(diagnostico.executar).toHaveBeenNthCalledWith(3, 'pessoa', CTX_IA, { tipo: 'visitante', id: 555 });
    expect(ia.gerarComFerramentas.mock.calls[0][1].find((f: any) => f.name === 'diagnosticar').description)
      .toMatch(/exatamente o tipo e o id do candidato devolvido por buscar/);
  });

  it('buscar com mais de um candidato avisa para perguntar qual; tipo repassado; nada encontrado também avisa', async () => {
    const { servico, ia, busca } = montar();
    busca.buscar
      .mockResolvedValueOnce([
        { tipo: 'morador', id: 1, rotulo: 'Ana Souza — morador, A 204' },
        { tipo: 'visitante', id: 2, rotulo: 'Ana Lima — visitante, B 101' },
      ])
      .mockResolvedValueOnce([]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Ana' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Zuleica', tipo: 'visitante' } }]))
      .mockResolvedValueOnce(resposta('Achei duas Anas: a do A 204 ou a do B 101?'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 1)).toMatchObject({ candidatos: [{ id: 1 }, { id: 2 }], aviso: expect.stringMatching(/pergunte/i) });
    expect(busca.buscar).toHaveBeenLastCalledWith(3, 'Zuleica', 'visitante');
    expect(resultadoNaChamada(ia, 2)).toMatchObject({ candidatos: [], aviso: expect.any(String) });
  });

  it('o PIN 123456 não abre: buscar (pessoa) → diagnosticar convite; o prompt não manda repetir o PIN', async () => {
    const { servico, conversas, ia, busca, diagnostico } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'O PIN 123456 não abre')]);
    busca.buscar.mockResolvedValue([{ tipo: 'pessoa', id: 77, rotulo: 'Carlos — visitante, A 106' }]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: '123456' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'convite', alvo_tipo: 'pessoa', alvo_id: 77 } }]))
      .mockResolvedValueOnce(resposta('O convite venceu.'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenCalledWith('convite', CTX_IA, { tipo: 'pessoa', id: 77 });
    const instrucao: string = ia.gerarComFerramentas.mock.calls[0][2];
    expect(instrucao).toMatch(/PIN, QR ou convite.*ficha convite/);
    expect(instrucao).toMatch(/nunca repita o PIN inteiro/i);
  });

  it('morador do 106 não recebeu aviso da encomenda: diagnosticar entrega; tipo errado vira o do candidato', async () => {
    const { servico, conversas, ia, busca, diagnostico } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'o morador do 106 não recebeu aviso da encomenda')]);
    busca.buscar.mockResolvedValue([{ tipo: 'encomenda', id: 9, rotulo: 'Encomenda — A 106' }]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: '106' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'entrega', alvo_tipo: 'delivery', alvo_id: 9 } }]))
      .mockResolvedValueOnce(resposta('Reenviei o aviso.'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenCalledWith('entrega', CTX_IA, { tipo: 'encomenda', id: 9 });
    expect(ia.gerarComFerramentas.mock.calls[0][2]).toMatch(/encomenda ou delivery.*ficha entrega/);
  });

  it('id de candidato cujo tipo a ficha não atende: erro ao modelo e a ficha não roda', async () => {
    const { servico, ia, busca, diagnostico } = montar();
    busca.buscar.mockResolvedValue([{ tipo: 'encomenda', id: 9, rotulo: 'Encomenda — A 106' }]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: '106' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'login', alvo_tipo: 'porteiro', alvo_id: 9 } }]))
      .mockResolvedValueOnce(resposta('ok'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 2).erro).toMatch(/candidato é encomenda; a ficha login atende porteiro/);
    expect(diagnostico.executar).not.toHaveBeenCalled();
  });

  it('o morador Ana do 204 não recebe notificação: buscar → diagnosticar app', async () => {
    const { servico, conversas, ia, diagnostico } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'o morador Ana do 204 não recebe notificação')]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Ana 204', tipo: 'morador' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'app', alvo_tipo: 'morador', alvo_id: 812 } }]))
      .mockResolvedValueOnce(resposta('Veja o botão.'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenCalledWith('app', CTX_IA, { tipo: 'morador', id: 812 });
    const prompt = ia.gerarComFerramentas.mock.calls[0][2];
    expect(prompt).toMatch(/não recebe notificação.*ficha app/);
    expect(prompt).toMatch(/Configurações > Reconhecimento facial/);
    expect(prompt).toMatch(/app atualizado, em Configurações > Reconhecimento facial; se a opção não aparecer.*chame um atendente/);
    expect(prompt).toMatch(/síndico também pode \(Moradores > abrir o morador > Revogar Biometria\)/);
    expect(prompt).toMatch(/nunca diga que enviou antes do botão/);
    expect(prompt).toMatch(/Nunca cite nome de outros moradores da unidade nem de visitantes/);
  });

  it('o interfone do A 106 não toca: buscar tipo unidade → diagnosticar interfone', async () => {
    const { servico, conversas, ia, busca, diagnostico } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'o interfone do A 106 não toca')]);
    busca.buscar.mockResolvedValue([{ tipo: 'unidade', id: 7, rotulo: 'Unidade A 106' }]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'A 106', tipo: 'unidade' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'interfone', alvo_tipo: 'unidade', alvo_id: 7 } }]))
      .mockResolvedValueOnce(resposta('Veja o botão.'));
    await servico.responder(42);
    expect(busca.buscar).toHaveBeenCalledWith(3, 'A 106', 'unidade');
    expect(diagnostico.executar).toHaveBeenCalledWith('interfone', CTX_IA, { tipo: 'unidade', id: 7 });
    expect(ia.gerarComFerramentas.mock.calls[0][2]).toMatch(/interfone que não toca.*ficha interfone/);
  });

  it('enums e ALVOS_POR_FICHA contêm as fichas e alvos novos', async () => {
    const { servico, ia } = montar();
    await servico.responder(42);
    const decls = ia.gerarComFerramentas.mock.calls[0][1];
    const buscar = decls.find((f: any) => f.name === 'buscar');
    const diag = decls.find((f: any) => f.name === 'diagnosticar');
    expect(buscar.parameters.properties.tipo.enum).toEqual(expect.arrayContaining(['unidade', 'funcionario']));
    expect(diag.parameters.properties.ficha.enum).toEqual(expect.arrayContaining(['app', 'interfone']));
    expect(diag.parameters.properties.alvo_tipo.enum).toEqual(expect.arrayContaining(['unidade', 'funcionario']));
    expect(diag.description).toMatch(/Ficha app/);
    expect(diag.description).toMatch(/Ficha interfone/);
  });

  it('ALVOS_POR_FICHA: app aceita morador e funcionario; interfone, unidade e morador; o resto é recusado', async () => {
    const { servico, ia, diagnostico } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'diagnosticar', args: { ficha: 'app', alvo_tipo: 'funcionario', alvo_id: 5 } },
        { name: 'diagnosticar', args: { ficha: 'app', alvo_tipo: 'unidade', alvo_id: 5 } },
        { name: 'diagnosticar', args: { ficha: 'interfone', alvo_tipo: 'funcionario', alvo_id: 5 } },
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'unidade', alvo_id: 5 } },
      ]))
      .mockResolvedValueOnce(resposta('ok'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenCalledTimes(1);
    expect(diagnostico.executar).toHaveBeenCalledWith('app', CTX_IA, { tipo: 'funcionario', id: 5 });
    expect(resultadoNaChamada(ia, 1, 1).erro).toMatch(/app atende só: morador, funcionario/);
    expect(resultadoNaChamada(ia, 1, 2).erro).toMatch(/interfone atende só: unidade, morador/);
    expect(resultadoNaChamada(ia, 1, 3).erro).toMatch(/pessoa atende só/);
  });

  it('corrigir de push_teste pela IA → precisa do botão, sem chamar o motor', async () => {
    const { servico, ia, diagnostico } = montar();
    diagnostico.consultar.mockImplementation((id: string) =>
      id === 'e2.push_teste'
        ? { id, codigo: 'push_teste', titulo: 'Enviar aviso de teste', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' }
        : id === 'e2.avisar_sindico'
          ? { id, codigo: 'avisar_sindico', titulo: 'Avisar o síndico', autonomia: 'confirmar', soSindico: false, estado: 'oferecida' }
          : null);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'corrigir', args: { id_correcao: 'e2.push_teste' } },
        { name: 'corrigir', args: { id_correcao: 'e2.avisar_sindico' } },
      ]))
      .mockResolvedValueOnce(resposta('Clique em Enviar aviso de teste.'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 1, 0)).toEqual({ erro: 'precisa do botão de confirmação', aviso: 'diga ao porteiro para clicar no botão' });
    expect(resultadoNaChamada(ia, 1, 1).erro).toBe('precisa do botão de confirmação');
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('remapeamento: candidato morador usado com a ficha interfone vale como morador; unidade com id igual ao de um morador respeita o tipo pedido', async () => {
    const { servico, conversas, ia, busca, diagnostico } = montar();
    conversas.mensagens.mockResolvedValue([msg(1, 'porteiro', 'a autorização não chega no celular da Ana')]);
    busca.buscar.mockResolvedValue([{ tipo: 'morador', id: 812, rotulo: 'Ana Souza — morador, A 204' }]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Ana' } }]))
      .mockResolvedValueOnce(resposta('', [
        { name: 'diagnosticar', args: { ficha: 'interfone', alvo_tipo: 'unidade', alvo_id: 812 } },
        { name: 'diagnosticar', args: { ficha: 'interfone', alvo_tipo: 'morador', alvo_id: 812 } },
      ]))
      .mockResolvedValueOnce(resposta('ok'));
    await servico.responder(42);
    // tipo unidade trocado pelo modelo, id é de candidato morador → vira morador
    expect(diagnostico.executar).toHaveBeenNthCalledWith(1, 'interfone', CTX_IA, { tipo: 'morador', id: 812 });
    expect(diagnostico.executar).toHaveBeenNthCalledWith(2, 'interfone', CTX_IA, { tipo: 'morador', id: 812 });

    // mesmo id para morador e unidade: o tipo pedido (unidade) é mantido, sem remapear
    busca.buscar.mockResolvedValue([{ tipo: 'unidade', id: 9, rotulo: 'Unidade A 106' }, { tipo: 'morador', id: 9, rotulo: 'Beto — morador, A 106' }]);
    diagnostico.executar.mockClear();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'A 106' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'interfone', alvo_tipo: 'unidade', alvo_id: 9 } }]))
      .mockResolvedValueOnce(resposta('ok'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenCalledWith('interfone', CTX_IA, { tipo: 'unidade', id: 9 });
  });

  it('a descrição do buscar cita encomenda, delivery e porteiro', async () => {
    const { servico, ia } = montar();
    await servico.responder(42);
    const decl = ia.gerarComFerramentas.mock.calls[0][1].find((f: any) => f.name === 'buscar');
    expect(decl.parameters.properties.tipo.description).toMatch(/encomenda, delivery ou porteiro/);
    expect(ia.gerarComFerramentas.mock.calls[0][2]).toMatch(/Para encomenda, delivery ou porteiro, chame buscar com o tipo/);
  });

  it('porteiro que não entra no sistema: ficha login com alvo porteiro', async () => {
    const { servico, ia, diagnostico } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'login', alvo_tipo: 'porteiro', alvo_id: 5 } }]))
      .mockResolvedValueOnce(resposta('ok'));
    await servico.responder(42);
    expect(diagnostico.executar).toHaveBeenCalledWith('login', CTX_IA, { tipo: 'porteiro', id: 5 });
    expect(ia.gerarComFerramentas.mock.calls[0][2]).toMatch(/não consegue entrar no sistema.*ficha login/);
  });

  it('dois candidatos → não diagnostica sem alvo_id: diagnosticar exige alvo_id (só portaria vai sem)', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    const decl = (await (async () => {
      await servico.responder(42);
      return ia.gerarComFerramentas.mock.calls[0][1].find((f: any) => f.name === 'diagnosticar');
    })());
    expect(decl.parameters.properties.alvo_id).toBeDefined();
    expect(decl.parameters.properties.ficha.enum).toEqual(['pessoa', 'aparelhos', 'convite', 'entrega', 'login', 'app', 'interfone']);
    for (const t of ['encomenda', 'delivery', 'porteiro']) expect(decl.parameters.properties.alvo_tipo.enum).toContain(t);

    ia.gerarComFerramentas.mockReset();
    conversas.gravarDaIa.mockClear();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador' } },
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 'abc' } },
        { name: 'diagnosticar', args: { ficha: 'aparelhos', alvo_tipo: 'portaria' } },
      ]))
      .mockResolvedValueOnce(resposta('Qual das duas Anas?'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 1, 0).erro).toMatch(/alvo_id/);
    expect(resultadoNaChamada(ia, 1, 1).erro).toMatch(/alvo_id/);
    expect(diagnostico.executar).toHaveBeenCalledTimes(1);
    expect(diagnostico.executar).toHaveBeenCalledWith('aparelhos', CTX_IA, { tipo: 'portaria', id: null });
  });

  it('corrigir de confirmar (ou só síndico) pela IA é recusado sem chamar o motor', async () => {
    const { servico, ia, diagnostico } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'corrigir', args: { id_correcao: 'e1.pedir_foto' } },
        { name: 'corrigir', args: { id_correcao: 'e1.destravar' } },
      ]))
      .mockResolvedValueOnce(resposta('Clique em Pedir foto nova pelo app.'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 1, 0)).toEqual({ erro: 'precisa do botão de confirmação', aviso: 'diga ao porteiro para clicar no botão' });
    expect(resultadoNaChamada(ia, 1, 1).erro).toBe('precisa do botão de confirmação');
    expect(resultadoNaChamada(ia, 1, 1).aviso).toMatch(/síndico/);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('corrigir de sozinha roda no motor com quem age = IA e devolve o resultado ao modelo', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } }]))
      .mockResolvedValueOnce(resposta('Regravei a foto da Ana no facial da entrada; peça para ela tentar em 1 minuto.'));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(diagnostico.consultar).toHaveBeenCalledWith('e1.regravar_rosto', 3);
    expect(diagnostico.corrigir).toHaveBeenCalledWith('e1.regravar_rosto', CTX_IA);
    expect(resultadoNaChamada(ia, 1)).toEqual({ ok: true, texto: 'Regravei o rosto no facial da entrada.', estado: 'aplicada' });
    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(1);
  });

  it('corrigir: id expirado/de outro condomínio, escalar e motor que recusa viram erro para o modelo', async () => {
    const { servico, ia, diagnostico } = montar();
    diagnostico.corrigir.mockRejectedValueOnce(new ForbiddenException('Essa correção precisa de confirmação de uma pessoa.'));
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'corrigir', args: { id_correcao: 'zz.regravar_rosto' } },
        { name: 'corrigir', args: { id_correcao: 'e1.escalar' } },
        { name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } },
      ]))
      .mockResolvedValueOnce(resposta('Vou chamar um atendente.'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 1, 0).erro).toMatch(/expirou|não existe/);
    expect(resultadoNaChamada(ia, 1, 1).erro).toBeTruthy();
    expect(resultadoNaChamada(ia, 1, 1).aviso).toMatch(/chamar_atendente/);
    expect(resultadoNaChamada(ia, 1, 2).erro).toMatch(/confirmação de uma pessoa/);
    expect(diagnostico.corrigir).toHaveBeenCalledTimes(1);
  });

  it('corrigir de guia inicia o roteiro como iniciar_guia (mensagem guia) e respeita o guia já na tela', async () => {
    let m = montar();
    m.ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.foto_no_balcao' } }]))
      .mockResolvedValueOnce(resposta('Vou te mostrar como tirar a foto no balcão.'));
    await m.servico.responder(42);
    expect(m.diagnostico.corrigir).not.toHaveBeenCalled();
    expect(resultadoNaChamada(m.ia, 1)).toMatchObject({ ok: true, roteiro_id: 'cadastrar-foto-facial-morador' });
    expect(m.conversas.gravarDaIa).toHaveBeenCalledWith(42, {
      texto: 'Vou te mostrar como tirar a foto no balcão.', tipo: 'guia', dados: { roteiro_id: 'cadastrar-foto-facial-morador' },
    });

    m = montar();
    m.conversas.mensagens.mockResolvedValue([
      msg(1, 'porteiro', 'como tiro a foto?'),
      msg(2, 'ia', 'Está na tela.', { tipo: 'guia', dados: { roteiro_id: 'cadastrar-foto-facial-morador' } }),
      msg(3, 'porteiro', 'e depois?'),
    ]);
    m.ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.foto_no_balcao' } }]))
      .mockResolvedValueOnce(resposta('Depois clique em Salvar.'));
    await m.servico.responder(42);
    expect(resultadoNaChamada(m.ia, 1).erro).toMatch(/já está na tela/);
    expect(m.conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: 'Depois clique em Salvar.', tipo: 'texto', dados: null });
  });

  it('corrigir de guia com roteiro só do síndico, numa conversa do porteiro, é recusado', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    diagnostico.consultar.mockReturnValue({ id: 'e1.x', codigo: 'x', titulo: 'X', autonomia: 'guia', soSindico: false, roteiroId: 'vincular-sindico-como-morador', estado: 'oferecida' });
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.x' } }]))
      .mockResolvedValueOnce(resposta('Isso é com o síndico.'));
    await servico.responder(42);
    expect(resultadoNaChamada(ia, 1).erro).toMatch(/síndico/);
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: 'Isso é com o síndico.', tipo: 'texto', dados: null });
  });

  it('duas execuções no turno: uma mensagem diagnostico por execução, na ordem, depois do texto; correção aplicada aparece no estado', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    const ex1 = execucao();
    const ex2 = execucao({ id: 'e2', ficha: 'aparelhos', rotulo: 'Aparelhos da portaria', correcoes: [] });
    diagnostico.executar.mockResolvedValueOnce(ex1).mockResolvedValueOnce(ex2);
    diagnostico.corrigir.mockImplementationOnce(async () => {
      ex1.correcoes[0].estado = 'aplicada'; // o motor muta a correção pública da execução
      return { ok: true, texto: 'Regravei.', estado: 'aplicada' };
    });
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } },
        { name: 'diagnosticar', args: { ficha: 'aparelhos', alvo_tipo: 'portaria' } },
      ]))
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } }]))
      .mockResolvedValueOnce(resposta('Regravei a foto da Ana.'));
    await servico.responder(42);
    const tipos = conversas.gravarDaIa.mock.calls.map((c: any) => c[1].tipo);
    expect(tipos).toEqual(['texto', 'diagnostico', 'diagnostico']);
    expect(conversas.gravarDaIa.mock.calls[1][1].dados.execucao.id).toBe('e1');
    expect(conversas.gravarDaIa.mock.calls[1][1].dados.execucao.correcoes[0].estado).toBe('aplicada');
    expect(conversas.gravarDaIa.mock.calls[2][1].dados.execucao.id).toBe('e2');
  });

  it('operadora assumiu: o texto não grava e nenhuma mensagem diagnostico é gravada depois', async () => {
    const { servico, ia, conversas } = montar();
    conversas.gravarDaIa.mockResolvedValue(null);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]))
      .mockResolvedValueOnce(resposta('A foto está de lado.'));
    await expect(servico.responder(42)).resolves.toBe('descartada');
    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(1);
    expect(conversas.avisarConsole).not.toHaveBeenCalled();
  });

  it('chamar_atendente sem frase final depois de diagnosticar: o diagnóstico fica anexado à conversa', async () => {
    const { servico, ia, conversas } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'chamar_atendente', args: { motivo: 'nada explica' } }]))
      .mockResolvedValueOnce(resposta(''));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(conversas.gravarDaIa).toHaveBeenCalledTimes(1);
    expect(conversas.gravarDaIa.mock.calls[0][1].tipo).toBe('diagnostico');
    expect(conversas.pedirAtendente).toHaveBeenCalledWith(42);
    expect(conversas.gravarDaIa.mock.invocationCallOrder[0]).toBeLessThan(conversas.pedirAtendente.mock.invocationCallOrder[0]);
  });

  it('mensagem diagnostico anterior entra no histórico com o resumo e os ids das correções', async () => {
    const { servico, ia, conversas } = montar();
    conversas.mensagens.mockResolvedValue([
      msg(1, 'porteiro', 'a Ana do 204 não entra'),
      msg(2, 'ia', 'A foto está de lado.'),
      msg(3, 'ia', 'O que verifiquei: Ana Souza — A 204', { tipo: 'diagnostico', dados: { execucao: execucao() } }),
      msg(4, 'porteiro', 'pode regravar'),
    ]);
    await servico.responder(42);
    const contents = ia.gerarComFerramentas.mock.calls[0][0];
    expect(contents.map((c: any) => c.role)).toEqual(['user', 'model', 'user']);
    expect(contents[1].parts[0].text).toContain('e1.regravar_rosto');
    expect(contents[1].parts[0].text).toContain('sozinha');
    expect(contents[1].parts[0].text).not.toContain('yaw 41');
  });

  it('prompt: pode citar nome e unidade de quem é diagnosticado; continua proibindo CPF, telefone, e-mail e senha', async () => {
    const { servico, ia } = montar();
    await servico.responder(42);
    const instrucao: string = ia.gerarComFerramentas.mock.calls[0][2];
    expect(instrucao).toMatch(/nome e a unidade da pessoa que está sendo diagnosticada/);
    expect(instrucao).toMatch(/CPF, telefone, e-mail/);
    expect(instrucao).toMatch(/senha/);
    expect(instrucao).not.toContain('nome, CPF, telefone, unidade de alguém');
    expect(instrucao).toMatch(/mais de um candidato/);
    expect(instrucao).toContain('diagnosticar');
  });

  it(`teto do turno sobe para ${TETO_DIAGNOSTICO_MS / 1000} s quando o modelo chama diagnosticar`, async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { servico, ia, diagnostico } = montar();
      diagnostico.executar.mockImplementation(() => new Promise((r) => setTimeout(() => r(execucao()), 30_000)));
      ia.gerarComFerramentas
        .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]))
        .mockResolvedValueOnce(resposta('A foto está de lado.'));
      const p = servico.responder(42);
      await jest.advanceTimersByTimeAsync(30_000);
      await expect(p).resolves.toBe('respondeu');
      expect(diagnostico.executar).toHaveBeenCalledTimes(1);
      expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it(`com diagnosticar o turno ainda estoura em ${TETO_DIAGNOSTICO_MS / 1000} s; sem ele, segue o teto de ${TETO_MS / 1000} s`, async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      let m = montar();
      m.diagnostico.executar.mockImplementation(() => new Promise(() => undefined));
      m.ia.gerarComFerramentas.mockResolvedValueOnce(
        resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]),
      );
      let fim: string | null = null;
      m.servico.responder(42).then((r) => (fim = r));
      await jest.advanceTimersByTimeAsync(TETO_DIAGNOSTICO_MS - 1);
      expect(fim).toBeNull();
      await jest.advanceTimersByTimeAsync(1);
      expect(fim).toBe('falha');

      m = montar();
      m.ia.gerarComFerramentas.mockImplementation(() => new Promise((r) => setTimeout(() => r(resposta('tarde')), 25_000)));
      fim = null;
      m.servico.responder(42).then((r) => (fim = r));
      await jest.advanceTimersByTimeAsync(TETO_MS);
      expect(fim).toBe('falha');
    } finally {
      jest.useRealTimers();
    }
  });

  it('depois que o teto estoura, a próxima ferramenta do mesmo turno não roda (correção não sai atrasada)', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { servico, ia, diagnostico } = montar();
      diagnostico.executar.mockImplementation(() => new Promise((r) => setTimeout(() => r(execucao()), 60_000)));
      ia.gerarComFerramentas.mockResolvedValueOnce(resposta('', [
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } },
        { name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } },
      ]));
      let fim: string | null = null;
      servico.responder(42).then((r) => (fim = r));
      await jest.advanceTimersByTimeAsync(TETO_DIAGNOSTICO_MS);
      expect(fim).toBe('falha');
      await jest.advanceTimersByTimeAsync(60_000);
      expect(diagnostico.corrigir).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('cabe buscar → diagnosticar pessoa → diagnosticar aparelhos → corrigir → frase (turno de diagnóstico tem até 7 voltas)', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    diagnostico.executar
      .mockResolvedValueOnce(execucao())
      .mockResolvedValueOnce(execucao({ id: 'e2', ficha: 'aparelhos', rotulo: 'Portaria', correcoes: [] }));
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'buscar', args: { texto: 'Ana 204' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'aparelhos', alvo_tipo: 'portaria' } }]))
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } }]))
      .mockResolvedValueOnce(resposta('Regravei o rosto da Ana; os aparelhos estão online.'));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(5);
    expect(conversas.gravarDaIa.mock.calls.map((c: any) => c[1].tipo)).toEqual(['texto', 'diagnostico', 'diagnostico']);
    expect(conversas.gravarDaIa.mock.calls[0][1].texto).toBe('Regravei o rosto da Ana; os aparelhos estão online.');
  });

  it(`estouro de ${MAX_VOLTAS_DIAGNOSTICO} voltas num turno de diagnóstico: última chamada só para a frase; ferramentas pedidas nela não rodam`, async () => {
    const { servico, ia, busca, conversas } = montar();
    ia.gerarComFerramentas.mockImplementation(async (contents: any[]) => {
      const n = ia.gerarComFerramentas.mock.calls.length;
      if (n === 1) return resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]);
      if (n <= MAX_VOLTAS_DIAGNOSTICO) return resposta('', [{ name: 'buscar', args: { texto: 'Ana' } }]);
      const ultimo = contents[contents.length - 1];
      expect(ultimo.parts[ultimo.parts.length - 1].text).toMatch(/só com texto/);
      return resposta('A foto da Ana está de lado.', [{ name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } }]);
    });
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(MAX_VOLTAS_DIAGNOSTICO + 1);
    expect(busca.buscar).toHaveBeenCalledTimes(MAX_VOLTAS_DIAGNOSTICO - 1);
    expect(conversas.gravarDaIa.mock.calls.map((c: any) => [c[1].tipo, c[1].texto])).toEqual([
      ['texto', 'A foto da Ana está de lado.'],
      ['diagnostico', 'O que verifiquei: Ana Souza — A 204'],
    ]);
  });

  it('estouro de voltas: frase final vazia ou com erro vira o texto fixo e os diagnósticos são gravados', async () => {
    for (const final of [async () => resposta('', [{ name: 'buscar', args: { texto: 'x' } }]), async () => { throw new Error('Bedrock 503'); }]) {
      const { servico, ia, conversas } = montar();
      ia.gerarComFerramentas.mockImplementation(async () => {
        const n = ia.gerarComFerramentas.mock.calls.length;
        if (n === 1) return resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]);
        if (n <= MAX_VOLTAS_DIAGNOSTICO) return resposta('', [{ name: 'buscar', args: { texto: 'Ana' } }]);
        return final();
      });
      await expect(servico.responder(42)).resolves.toBe('respondeu');
      expect(conversas.gravarDaIa.mock.calls.map((c: any) => [c[1].tipo, c[1].texto])).toEqual([
        ['texto', TEXTO_VERIFICACOES],
        ['diagnostico', 'O que verifiquei: Ana Souza — A 204'],
      ]);
    }
  });

  it('estouro de voltas sem nada feito (só buscar) continua sendo falha', async () => {
    const { servico, ia, conversas } = montar();
    ia.gerarComFerramentas.mockResolvedValue(resposta('', [{ name: 'buscar', args: { texto: 'Ana' } }]));
    await expect(servico.responder(42)).resolves.toBe('falha');
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: TEXTO_FALHA_TEMPORARIA_IA, tipo: 'texto', dados: null });
  });

  it('teto estourado depois de diagnosticar: grava o texto fixo e os diagnósticos em vez de descartar', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { servico, ia, conversas } = montar();
      ia.gerarComFerramentas
        .mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } }]))
        .mockImplementationOnce(() => new Promise(() => undefined));
      let fim: string | null = null;
      servico.responder(42).then((r) => (fim = r));
      await jest.advanceTimersByTimeAsync(TETO_DIAGNOSTICO_MS);
      expect(fim).toBe('respondeu');
      expect(conversas.gravarDaIa.mock.calls.map((c: any) => [c[1].tipo, c[1].texto])).toEqual([
        ['texto', TEXTO_VERIFICACOES],
        ['diagnostico', 'O que verifiquei: Ana Souza — A 204'],
      ]);
      expect(conversas.gravarDaIa.mock.calls[1][1].dados).toEqual({ execucao: execucao() });
      expect(conversas.avisarConsole).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('erro do modelo depois de uma correção aplicada: grava o resultado da correção (e não conta como falha)', async () => {
    const { servico, ia, conversas } = montar();
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } }]))
      .mockRejectedValueOnce(new Error('Bedrock 503'))
      .mockRejectedValueOnce(new Error('Bedrock 503'));
    await expect(servico.responder(42)).resolves.toBe('respondeu');
    expect(conversas.gravarDaIa).toHaveBeenCalledWith(42, { texto: 'Regravei o rosto no facial da entrada.', tipo: 'texto', dados: null });
    // A próxima falha é a 1ª (aviso temporário), não a 2ª (transferência).
    await expect(servico.responder(42)).resolves.toBe('falha');
    expect(conversas.pedirAtendente).not.toHaveBeenCalled();
  });

  it('conversa do síndico: correção só do síndico pede para clicar no botão (não "é com o síndico")', async () => {
    const { servico, ia, conversas, diagnostico } = montar();
    conversas.porId.mockResolvedValue(conversa({ aberta_por_tipo: 'sindico' }));
    conversas.mensagens.mockResolvedValue([msg(1, 'sindico', 'destrava o login do porteiro')]);
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.destravar' } }]))
      .mockResolvedValueOnce(resposta('Clique em Destravar o login.'));
    await servico.responder(42);
    const r = resultadoNaChamada(ia, 1);
    expect(r.erro).toBe('precisa do botão de confirmação');
    expect(r.aviso).toMatch(/clicar no botão/);
    expect(r.aviso).not.toMatch(/é com o síndico/);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('erro inesperado em buscar/diagnosticar: o modelo recebe texto fixo, nunca a mensagem interna', async () => {
    const { servico, ia, busca, diagnostico } = montar();
    busca.buscar.mockRejectedValue(new Error('SELECT * FROM Moradores WHERE cpf=123'));
    diagnostico.executar.mockRejectedValue(new Error('Prisma: senha_hash invalid'));
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [
        { name: 'buscar', args: { texto: 'Ana' } },
        { name: 'diagnosticar', args: { ficha: 'pessoa', alvo_tipo: 'morador', alvo_id: 812 } },
      ]))
      .mockResolvedValueOnce(resposta('Não consegui verificar agora.'));
    await servico.responder(42);
    const tudo = JSON.stringify([resultadoNaChamada(ia, 1, 0), resultadoNaChamada(ia, 1, 1)]);
    expect(resultadoNaChamada(ia, 1, 0).erro).toBeTruthy();
    expect(resultadoNaChamada(ia, 1, 1).erro).toBeTruthy();
    expect(tudo).not.toMatch(/SELECT|cpf|Prisma|senha/);
  });

  it('prompt: problema de aparelho/facial vai para a ficha aparelhos, não para estado_portaria', async () => {
    const { servico, ia } = montar();
    await servico.responder(42);
    const instrucao: string = ia.gerarComFerramentas.mock.calls[0][2];
    expect(instrucao).not.toContain('consulte estado_portaria antes de responder');
    expect(instrucao).toMatch(/aparelho.*ficha aparelhos/);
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

describe('SuporteIaService — revisão final (arquivar no meio do turno, prompt e guia só síndico)', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('conversa arquivada no meio do turno: corrigir sozinha não aplica (relê a conversa antes)', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    // 1ª leitura (início do turno) e 2ª (antes da ferramenta): aberta; 3ª (no ramo sozinha): arquivada.
    conversas.porId
      .mockResolvedValueOnce(conversa())
      .mockResolvedValueOnce(conversa())
      .mockResolvedValue(conversa({ status: 'resolvida', ia_ativa: false, arquivada_em: new Date() }));
    ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.regravar_rosto' } }]))
      .mockResolvedValueOnce(resposta('Pronto.'));
    await servico.responder(42);
    expect(diagnostico.corrigir).not.toHaveBeenCalled();
  });

  it('conversa arquivada antes da chamada de ferramenta: nada roda, nada é gravado e ninguém é chamado', async () => {
    const { servico, ia, diagnostico, conversas } = montar();
    conversas.porId
      .mockResolvedValueOnce(conversa())
      .mockResolvedValue(conversa({ status: 'resolvida', ia_ativa: false, arquivada_em: new Date() }));
    ia.gerarComFerramentas.mockResolvedValueOnce(resposta('', [{ name: 'diagnosticar', args: { ficha: 'aparelhos', alvo_tipo: 'portaria' } }]));
    await expect(servico.responder(42)).resolves.toBe('descartada');
    expect(diagnostico.executar).not.toHaveBeenCalled();
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
    expect(conversas.gravarDaIa).not.toHaveBeenCalled();
    expect(conversas.pedirAtendente).not.toHaveBeenCalled();
  });

  it('prompt: "é com o síndico" só na conversa do porteiro; ao síndico, "clique no botão"', async () => {
    let m = montar();
    await m.servico.responder(42);
    const doPorteiro: string = m.ia.gerarComFerramentas.mock.calls[0][2];
    expect(doPorteiro).toMatch(/Correção "só síndico": diga que é com o síndico/);
    expect(doPorteiro).not.toMatch(/Correção "só síndico": diga ao síndico para clicar/);

    m = montar();
    m.conversas.porId.mockResolvedValue(conversa({ aberta_por_tipo: 'sindico' }));
    m.conversas.mensagens.mockResolvedValue([msg(1, 'sindico', 'oi')]);
    await m.servico.responder(42);
    const doSindico: string = m.ia.gerarComFerramentas.mock.calls[0][2];
    expect(doSindico).toMatch(/Correção "só síndico": diga ao síndico para clicar no botão/);
    expect(doSindico).not.toMatch(/diga que é com o síndico/);
  });

  it('guia só síndico: o síndico recebe o passo a passo; o porteiro ouve que é com o síndico', async () => {
    const guiaSind = { id: 'e1.foto_no_balcao', codigo: 'foto_no_balcao', titulo: 'Tirar a foto agora', autonomia: 'guia', soSindico: true, roteiroId: 'cadastrar-foto-facial-funcionario', estado: 'oferecida' };
    let m = montar();
    m.diagnostico.consultar.mockReturnValue(guiaSind);
    m.ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.foto_no_balcao' } }]))
      .mockResolvedValueOnce(resposta('Isso é com o síndico.'));
    await m.servico.responder(42);
    expect(resultadoNaChamada(m.ia, 1).erro).toMatch(/síndico/);
    expect(resultadoNaChamada(m.ia, 1).ok).toBeUndefined();

    m = montar();
    m.conversas.porId.mockResolvedValue(conversa({ aberta_por_tipo: 'sindico' }));
    m.conversas.mensagens.mockResolvedValue([msg(1, 'sindico', 'como tiro a foto do funcionário?')]);
    m.diagnostico.consultar.mockReturnValue(guiaSind);
    m.ia.gerarComFerramentas
      .mockResolvedValueOnce(resposta('', [{ name: 'corrigir', args: { id_correcao: 'e1.foto_no_balcao' } }]))
      .mockResolvedValueOnce(resposta('Vou te mostrar.'));
    await m.servico.responder(42);
    expect(resultadoNaChamada(m.ia, 1)).toMatchObject({ ok: true, roteiro_id: 'cadastrar-foto-facial-funcionario' });
  });
});
