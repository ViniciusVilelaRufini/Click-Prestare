import { GeminiClient } from './gemini.client';
import { BedrockClient, MODELO_PORTARIA, RecusaDoModeloError, daResposta, daRespostaConverse, paraConverse, paraFerramentas, paraJsonSchema, paraMensagens } from './bedrock.client';
import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';

describe('BedrockClient — tradução Gemini → Messages API', () => {
  it('schema com type em maiúsculas vira JSON Schema', () => {
    expect(
      paraJsonSchema({ type: 'OBJECT', properties: { data: { type: 'STRING' }, ok: { type: 'BOOLEAN' } }, required: ['data'] }),
    ).toEqual({ type: 'object', properties: { data: { type: 'string' }, ok: { type: 'boolean' } }, required: ['data'] });
  });

  it('ferramenta sem parâmetros ganha schema de objeto vazio', () => {
    expect(paraFerramentas([{ name: 'avisos', description: 'Lista avisos' }])).toEqual([
      { name: 'avisos', description: 'Lista avisos', input_schema: { type: 'object', properties: {} } },
    ]);
  });

  it('imagem e PDF anexados viram blocos image/document; texto vazio some', () => {
    const msgs = paraMensagens([
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/png', data: 'AAA' } },
          { inlineData: { mimeType: 'application/pdf', data: 'BBB' } },
          { text: '   ' },
          { text: 'leia a conta' },
        ],
      },
    ]);
    expect(msgs).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } },
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'BBB' } },
          { type: 'text', text: 'leia a conta' },
        ],
      },
    ]);
  });

  it('turno do modelo é reenviado intacto e os resultados casam com o id do tool_use na ordem', () => {
    const turnoModelo = daResposta(
      [
        { type: 'thinking', thinking: '', signature: 'sig' } as any,
        { type: 'tool_use', id: 'toolu_1', name: 'avisos', input: {} } as any,
        { type: 'tool_use', id: 'toolu_2', name: 'reservas', input: { dia: 'hoje' } } as any,
      ],
      'tool_use',
    );
    expect(turnoModelo.chamadas).toEqual([
      { name: 'avisos', args: {} },
      { name: 'reservas', args: { dia: 'hoje' } },
    ]);

    const msgs = paraMensagens([
      { role: 'user', parts: [{ text: 'o que tem hoje?' }] },
      { role: 'model', parts: turnoModelo.partesModelo },
      {
        role: 'user',
        parts: [
          { functionResponse: { name: 'avisos', response: { result: ['aviso A'] } } },
          { functionResponse: { name: 'reservas', response: { result: [] } } },
        ],
      },
    ]);

    expect(msgs[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '', signature: 'sig' },
        { type: 'tool_use', id: 'toolu_1', name: 'avisos', input: {} },
        { type: 'tool_use', id: 'toolu_2', name: 'reservas', input: { dia: 'hoje' } },
      ],
    });
    expect(msgs[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_1', content: '["aviso A"]' },
        { type: 'tool_result', tool_use_id: 'toolu_2', content: '[]' },
      ],
    });
  });

  it('histórico em texto vira user/assistant', () => {
    expect(
      paraMensagens([
        { role: 'user', parts: [{ text: 'oi' }] },
        { role: 'model', parts: [{ text: 'olá!' }] },
        { role: 'user', parts: [{ text: 'tudo bem?' }] },
      ]),
    ).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'oi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'olá!' }] },
      { role: 'user', content: [{ type: 'text', text: 'tudo bem?' }] },
    ]);
  });

  it('resposta final junta os textos; recusa não vaza o conteúdo', () => {
    const final = daResposta([{ type: 'text', text: 'Há 2 avisos. ' } as any, { type: 'text', text: 'Quer ver?' } as any], 'end_turn');
    expect(final.texto).toBe('Há 2 avisos. Quer ver?');
    expect(final.chamadas).toEqual([]);
    expect(daResposta([{ type: 'text', text: 'x' } as any], 'refusal').texto).toBe('Não posso ajudar com esse pedido.');
  });
});

describe('BedrockClient — caminho curto da portaria virtual', () => {
  function montar() {
    const cliente = new BedrockClient();
    const create = jest.fn(async () => ({ content: [{ type: 'text', text: 'Mudanças das 8h às 18h.' }], stop_reason: 'end_turn' }));
    const send = jest.fn(async () => ({ body: new TextEncoder().encode(JSON.stringify({ embedding: [0.1, 0.2] })) }));
    (cliente as any).cliente = () => ({ messages: { create } });
    (cliente as any).bedrockRuntime = () => ({ send: jest.fn() });
    (cliente as any).bedrockRuntimeCurto = () => ({ send });
    return { cliente, create, send };
  }

  it('gerarCurto: Haiku 5.5, thinking desligado, esforço low, 300 tokens, sinal, 5 s e sem nova tentativa', async () => {
    const { cliente, create } = montar();
    const ac = new AbortController();
    const r = await cliente.gerarCurto('instrução', 'pergunta', { signal: ac.signal });
    expect(r).toBe('Mudanças das 8h às 18h.');
    const [corpo, opcoes] = (create.mock.calls[0] as unknown) as [any, any];
    expect(corpo.model).toBe(MODELO_PORTARIA);
    expect(MODELO_PORTARIA).toBe('global.anthropic.claude-haiku-5-5');
    expect(corpo.max_tokens).toBe(300);
    // No Haiku 5.5 o thinking vem ligado quando omitido e comeria os 300 tokens; `disabled` só
    // é aceito com esforço high ou abaixo — low aqui.
    expect(corpo.thinking).toEqual({ type: 'disabled' });
    expect(corpo.output_config).toEqual({ effort: 'low' });
    // Amostragem fora do padrão dá 400 no Haiku 5.5.
    expect(corpo.temperature).toBeUndefined();
    expect(corpo.top_p).toBeUndefined();
    expect(corpo.tools).toBeUndefined();
    expect(corpo.system).toBe('instrução');
    expect(corpo.messages).toEqual([{ role: 'user', content: 'pergunta' }]);
    expect(opcoes).toEqual({ signal: ac.signal, timeout: 5000, maxRetries: 0 });
  });

  it('gerarCurto: modelo leve não liberado na conta (403/404) responde pelo modelo do app e não insiste no negado', async () => {
    for (const status of [403, 404]) {
      const { cliente, create } = montar();
      create.mockRejectedValueOnce(Object.assign(new Error('not available for this account'), { status }));
      expect(await cliente.gerarCurto('instrução', 'pergunta')).toBe('Mudanças das 8h às 18h.');
      expect(await cliente.gerarCurto('instrução', 'outra')).toBe('Mudanças das 8h às 18h.');
      const modelos = (create.mock.calls as unknown as any[][]).map(([c]) => c.model);
      expect(modelos).toEqual([MODELO_PORTARIA, 'global.anthropic.claude-sonnet-4-6', 'global.anthropic.claude-sonnet-4-6']);
    }
  });

  it('gerarCurto: outra falha (429, 5xx, prazo) não troca de modelo nem repete', async () => {
    const { cliente, create } = montar();
    create.mockRejectedValueOnce(Object.assign(new Error('lento'), { status: 429 }));
    await expect(cliente.gerarCurto('instrução', 'pergunta')).rejects.toThrow('lento');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('gerarCurto com stop_reason refusal lança RecusaDoModeloError (o chamador decide a fala)', async () => {
    const { cliente, create } = montar();
    create.mockResolvedValueOnce({ content: [{ type: 'text', text: 'texto parcial' }], stop_reason: 'refusal' } as any);
    await expect(cliente.gerarCurto('instrução', 'pergunta')).rejects.toBeInstanceOf(RecusaDoModeloError);
  });

  it('embedText com sinal: cliente sem nova tentativa e abortSignal ligado ao sinal', async () => {
    const { cliente, send } = montar();
    const ac = new AbortController();
    expect(await cliente.embedText('pergunta', { signal: ac.signal })).toEqual([0.1, 0.2]);
    const [, opcoes] = (send.mock.calls[0] as unknown) as [any, any];
    expect(opcoes.abortSignal.aborted).toBe(false);
    ac.abort();
    expect(opcoes.abortSignal.aborted).toBe(true);
  });

  it('embedText sem sinal (indexação e chat do app) segue no cliente de sempre', async () => {
    const { cliente, send } = montar();
    const sendNormal = jest.fn(async () => ({ body: new TextEncoder().encode(JSON.stringify({ embedding: [1] })) }));
    (cliente as any).bedrockRuntime = () => ({ send: sendNormal });
    expect(await cliente.embedText('doc')).toEqual([1]);
    expect(send).not.toHaveBeenCalled();
    expect(sendNormal.mock.calls[0]).toHaveLength(1);
  });
});

describe('GeminiClient — caminho curto (contingência)', () => {
  const original = process.env['GEMINI_API_KEY'];
  beforeEach(() => (process.env['GEMINI_API_KEY'] = 'k'));
  afterEach(() => {
    process.env['GEMINI_API_KEY'] = original;
    jest.restoreAllMocks();
  });
  const ok = (texto: string) =>
    ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: texto }] } }] }) }) as any;

  it('gerarCurto pede thinkingBudget 0, 300 tokens e leva o sinal', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(ok('Das 8h às 18h.'));
    const ac = new AbortController();
    expect(await new GeminiClient().gerarCurto('instrução', 'pergunta', { signal: ac.signal })).toBe('Das 8h às 18h.');
    const [, init] = fetchMock.mock.calls[0] as any[];
    const corpo = JSON.parse(init.body);
    expect(corpo.generationConfig).toMatchObject({ maxOutputTokens: 300, thinkingConfig: { thinkingBudget: 0 } });
    expect(corpo.systemInstruction).toEqual({ parts: [{ text: 'instrução' }] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('modelo que recusa o thinkingConfig (400): tenta uma vez sem ele', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'thinking_budget is not supported' } as any)
      .mockResolvedValueOnce(ok('Das 8h às 18h.'));
    expect(await new GeminiClient().gerarCurto('i', 'p', { signal: new AbortController().signal })).toBe('Das 8h às 18h.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse((fetchMock.mock.calls[1] as any[])[1].body).generationConfig.thinkingConfig).toBeUndefined();
  });

  it('outro erro (500) não repete', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 500, text: async () => 'x' } as any);
    await expect(new GeminiClient().gerarCurto('i', 'p')).rejects.toThrow('HTTP 500');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('BedrockClient — gerarComFerramentas com opções (IA de suporte)', () => {
  function montar() {
    const cliente = new BedrockClient();
    const create = jest.fn(async (..._args: any[]) => ({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    (cliente as any).cliente = () => ({ messages: { create } });
    return { cliente, create };
  }

  it('sem opções: chamada de sempre (thinking adaptativo, 16k tokens, sem opções de requisição)', async () => {
    const { cliente, create } = montar();
    await cliente.gerarComFerramentas([{ role: 'user', parts: [{ text: 'oi' }] }], [], 'sys');
    expect(create.mock.calls[0]).toHaveLength(1);
    expect(create.mock.calls[0][0]).toMatchObject({ max_tokens: 16000, thinking: { type: 'adaptive' } });
  });

  it('semThinking + maxTokens + sinal: thinking desligado, teto menor, cancelável e sem nova tentativa', async () => {
    const { cliente, create } = montar();
    const ac = new AbortController();
    await cliente.gerarComFerramentas([{ role: 'user', parts: [{ text: 'oi' }] }], [], 'sys', { semThinking: true, maxTokens: 1024, signal: ac.signal });
    const [corpo, opcoes] = create.mock.calls[0];
    expect(corpo).toMatchObject({ max_tokens: 1024, thinking: { type: 'disabled' } });
    expect(opcoes).toEqual({ signal: ac.signal, maxRetries: 0 });
  });
});

describe('BedrockClient — Converse API com modelo por chamada (leitura de documento)', () => {
  function montar(resposta: any = { output: { message: { role: 'assistant', content: [{ text: '{"tipo":' }, { text: '"RG"}' }] } }, stopReason: 'end_turn' }) {
    const cliente = new BedrockClient();
    const create = jest.fn();
    const sendCurto = jest.fn(async (..._args: any[]) => resposta);
    const sendNormal = jest.fn(async (..._args: any[]) => resposta);
    (cliente as any).cliente = () => ({ messages: { create } });
    (cliente as any).bedrockRuntime = () => ({ send: sendNormal });
    (cliente as any).bedrockRuntimeCurto = () => ({ send: sendCurto });
    return { cliente, create, sendCurto, sendNormal };
  }
  const conteudo = [{ role: 'user' as const, parts: [{ text: 'Leia.' }, { inlineData: { mimeType: 'image/jpeg', data: '/9j/AAAA' } }] }];

  it('com opcoes.modelo: Converse no modelo pedido, imagem em bytes, sistema, teto e sinal; nada pela Messages API', async () => {
    const { cliente, create, sendCurto, sendNormal } = montar();
    const ac = new AbortController();
    const r = await cliente.gerarComFerramentas(conteudo, [], 'sys', {
      modelo: 'qwen.qwen3-vl-235b-a22b',
      semThinking: true,
      maxTokens: 500,
      signal: ac.signal,
    });
    expect(r).toEqual({ texto: '{"tipo":"RG"}', chamadas: [], partesModelo: [] });
    expect(create).not.toHaveBeenCalled();
    expect(sendNormal).not.toHaveBeenCalled();
    const [comando, opcoes] = sendCurto.mock.calls[0];
    expect(comando).toBeInstanceOf(ConverseCommand);
    const entrada = comando.input;
    expect(entrada.modelId).toBe('qwen.qwen3-vl-235b-a22b');
    expect(entrada.system).toEqual([{ text: 'sys' }]);
    expect(entrada.inferenceConfig).toEqual({ maxTokens: 500, temperature: 0 });
    expect(entrada.messages).toHaveLength(1);
    expect(entrada.messages[0].role).toBe('user');
    expect(entrada.messages[0].content[0]).toEqual({ text: 'Leia.' });
    const imagem = entrada.messages[0].content[1].image;
    expect(imagem.format).toBe('jpeg');
    expect(Buffer.from(imagem.source.bytes)).toEqual(Buffer.from('/9j/AAAA', 'base64'));
    expect(opcoes.abortSignal).toBe(ac.signal);
  });

  it('png e webp viram o formato certo; turno do modelo vira assistant; anexo não suportado vira texto', () => {
    const entrada = paraConverse(
      [
        { role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'iVBO' } }, { inlineData: { mimeType: 'image/webp', data: 'UklG' } }] },
        { role: 'model', parts: [{ text: 'ok' }] },
        { role: 'user', parts: [{ inlineData: { mimeType: 'application/zip', data: 'UEsD' } }, { text: '  ' }] },
      ],
      undefined,
      'm',
      {},
    );
    expect(entrada.system).toBeUndefined();
    expect(entrada.messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(entrada.messages[0].content.map((b: any) => b.image.format)).toEqual(['png', 'webp']);
    expect(entrada.messages[2].content).toEqual([{ text: '[Anexo em formato não suportado: application/zip]' }]);
  });

  it('sem sinal usa o cliente de sempre; ferramentas na Converse são recusadas', async () => {
    const { cliente, sendCurto, sendNormal } = montar();
    await cliente.gerarComFerramentas(conteudo, [], 'sys', { modelo: 'm' });
    expect(sendNormal).toHaveBeenCalledTimes(1);
    expect(sendCurto).not.toHaveBeenCalled();
    expect(sendNormal.mock.calls[0][0].input.inferenceConfig.maxTokens).toBeGreaterThan(0);
    await expect(
      cliente.gerarComFerramentas(conteudo, [{ name: 'f', description: 'd' }], 'sys', { modelo: 'm' }),
    ).rejects.toThrow();
  });

  it('resposta da Converse: só os blocos de texto (raciocínio fica de fora)', () => {
    expect(
      daRespostaConverse({ output: { message: { role: 'assistant', content: [{ reasoningContent: { reasoningText: { text: 'pensando' } } }, { text: ' {"a":1} ' }] } } } as any),
    ).toEqual({ texto: '{"a":1}', chamadas: [], partesModelo: [] });
    expect(daRespostaConverse({} as any).texto).toBe('');
  });
});
