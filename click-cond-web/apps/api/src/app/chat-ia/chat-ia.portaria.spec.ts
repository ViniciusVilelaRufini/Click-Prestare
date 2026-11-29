import { ChatIaService, PORTARIA_PRAZO_MS, PORTARIA_SEM_INFORMACAO } from './chat-ia.service';
import { RecusaDoModeloError } from './bedrock.client';

/**
 * Portaria virtual (`perguntar_condominio`): a IA de voz do portão pergunta pela rota interna
 * `ia/pergunta` e a resposta vira fala para um visitante desconhecido. Por isso:
 *  - só trechos de `documento` (ata cita moradores, votos e cobranças — fica de fora);
 *  - nomes de pessoas do condomínio saem dos trechos antes do modelo e da fala depois dele;
 *  - sem trecho, sem modelo: a frase padrão;
 *  - erro ou demora nunca chega ao visitante (frase padrão em até 6 s) e a chamada é cancelada;
 *  - caminho curto do IaClient (gerarCurto), nada no Chat_Ia_Historico.
 */
describe('ChatIaService.responderPortaria — portaria virtual', () => {
  const TEXTO_DOC = '[Regimento interno] Mudanças só de segunda a sábado, das 8h às 18h.';
  const TEXTO_ATA = '[Ata de outubro] Joaquim Pereira, do 106, está devendo R$ 1.200,00.';

  function montar(opcoes: { linhas?: any[]; gerar?: jest.Mock; pessoas?: Partial<Record<string, any>> } = {}) {
    const linhas = opcoes.linhas ?? [
      { source_type: 'ata', chunk_text: TEXTO_ATA, embedding: [1, 0] },
      { source_type: 'documento', chunk_text: TEXTO_DOC, embedding: [0.9, 0.1] },
    ];
    const pessoas = {
      sindicos: [{ name: 'Carlos Alberto Mendes' }],
      subsindico: { subsindico_nome: 'Marina Souza' },
      funcionarios: [{ nome: 'José Antônio Lima' }],
      porteiros: [{ nome: 'Paulo' }],
      moradores: [{ nome: 'Joaquim Pereira' }],
      ...opcoes.pessoas,
    };
    const prisma: any = {
      isConnected: true,
      rag_Embeddings: {
        // Respeita o filtro de fonte, como o banco faria.
        findMany: jest.fn(async (a: any) =>
          linhas
            .filter((l) => !a?.where?.source_type?.in || a.where.source_type.in.includes(l.source_type))
            .map((l) => ({ chunk_text: l.chunk_text, embedding: l.embedding })),
        ),
      },
      users: { findMany: jest.fn(async () => pessoas.sindicos) },
      condominios: { findUnique: jest.fn(async () => pessoas.subsindico) },
      funcionarios: { findMany: jest.fn(async () => pessoas.funcionarios) },
      funcionarios_Portaria: { findMany: jest.fn(async () => pessoas.porteiros) },
      moradores: { findMany: jest.fn(async () => pessoas.moradores) },
      chat_Ia_Historico: {
        create: jest.fn(),
        createMany: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
    };
    const gerar = opcoes.gerar ?? jest.fn(async () => 'Mudanças são de segunda a sábado, das 8h às 18h.');
    const ia: any = {
      isConfigured: true,
      embedText: jest.fn(async () => [1, 0]),
      gerarCurto: gerar,
      gerarComFerramentas: jest.fn(),
    };
    const tenant: any = { assertCondominio: jest.fn() };
    const svc = new ChatIaService(prisma, tenant, ia);
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    (svc as any).logger = logger;
    return { svc, prisma, ia, gerar, logger };
  }

  afterEach(() => jest.useRealTimers());

  it('usa só trechos de documento (ata ignorada), pelo caminho curto do IaClient', async () => {
    const { svc, prisma, ia, gerar } = montar();
    const r = await svc.responderPortaria(1, 'Qual o horário de mudança?');
    expect(r).toBe('Mudanças são de segunda a sábado, das 8h às 18h.');
    expect(prisma.rag_Embeddings.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id_condominio: 1, source_type: { in: ['documento'] } } }),
    );
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    const [instrucao, texto, opcoesIa] = gerar.mock.calls[0];
    expect(texto).toBe('Qual o horário de mudança?');
    expect(opcoesIa.signal).toBeInstanceOf(AbortSignal);
    expect(instrucao).toContain(TEXTO_DOC);
    expect(instrucao).not.toContain('Joaquim');
    expect(instrucao).not.toContain('1.200');
    expect(instrucao).toContain(
      'Responda em até duas frases, só com o que está nos trechos; nunca cite nomes de pessoas, unidades, telefones ou valores de cobrança; se não estiver nos trechos, diga que não sabe e sugira falar com a administração.',
    );
    // O embedding recebe o mesmo sinal (cancelado no prazo).
    expect(ia.embedText).toHaveBeenCalledWith('Qual o horário de mudança?', { signal: opcoesIa.signal });
  });

  it('sem trechos → frase padrão sem chamar o modelo', async () => {
    // Só ata no condomínio: para a portaria não há trecho nenhum.
    const { svc, gerar } = montar({ linhas: [{ source_type: 'ata', chunk_text: TEXTO_ATA, embedding: [1, 0] }] });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(PORTARIA_SEM_INFORMACAO).toBe('Não encontrei essa informação nos documentos do condomínio.');
    expect(gerar).not.toHaveBeenCalled();
  });

  it('trecho pouco parecido com a pergunta também não chama o modelo', async () => {
    const { svc, gerar } = montar({ linhas: [{ source_type: 'documento', chunk_text: TEXTO_DOC, embedding: [0, 1] }] });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(gerar).not.toHaveBeenCalled();
  });

  it('erro do modelo → frase padrão e logger.error (não é prazo)', async () => {
    const { svc, logger } = montar({ gerar: jest.fn(async () => Promise.reject(new Error('ThrottlingException'))) });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('ThrottlingException'));
  });

  it('erro do embedding → frase padrão, logger.error e sem modelo', async () => {
    const { svc, ia, gerar, logger } = montar();
    ia.embedText.mockRejectedValue(new Error('Bedrock fora'));
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(gerar).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Bedrock fora'));
  });

  it('modelo que passa de 6 s → frase padrão e a chamada é cancelada', async () => {
    jest.useFakeTimers();
    let sinal: AbortSignal | undefined;
    const { svc } = montar({
      gerar: jest.fn((_i: string, _t: string, o: { signal: AbortSignal }) => {
        sinal = o.signal;
        return new Promise(() => undefined);
      }),
    });
    const r = svc.responderPortaria(1, 'Qual o horário de mudança?');
    await jest.advanceTimersByTimeAsync(PORTARIA_PRAZO_MS);
    expect(PORTARIA_PRAZO_MS).toBe(6000);
    await expect(r).resolves.toBe(PORTARIA_SEM_INFORMACAO);
    expect(sinal?.aborted).toBe(true);
  });

  it('prazo estourado é aviso, não erro', async () => {
    jest.useFakeTimers();
    const { svc, logger } = montar({ gerar: jest.fn(() => new Promise(() => undefined)) });
    const r = svc.responderPortaria(1, 'Qual o horário de mudança?');
    await jest.advanceTimersByTimeAsync(PORTARIA_PRAZO_MS);
    await r;
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('prazo'));
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('embedding que passa de 6 s: o modelo nem é chamado', async () => {
    jest.useFakeTimers();
    const { svc, ia, gerar } = montar();
    ia.embedText.mockImplementation(
      (_t: string, o: { signal: AbortSignal }) =>
        new Promise((_, rejeitar) => o.signal.addEventListener('abort', () => rejeitar(new Error('abortado')))),
    );
    const r = svc.responderPortaria(1, 'Qual o horário de mudança?');
    await jest.advanceTimersByTimeAsync(PORTARIA_PRAZO_MS);
    await expect(r).resolves.toBe(PORTARIA_SEM_INFORMACAO);
    await jest.advanceTimersByTimeAsync(10);
    expect(gerar).not.toHaveBeenCalled();
  });

  it('modelo que recusa (stop_reason refusal) → "Para isso, fale com a administração." e só aviso no log', async () => {
    const { svc, logger } = montar({ gerar: jest.fn(async () => Promise.reject(new RecusaDoModeloError())) });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe('Para isso, fale com a administração.');
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('recus'));
  });

  it('modelo sem texto → frase padrão', async () => {
    const { svc } = montar({ gerar: jest.fn(async () => '   ') });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
  });

  it('pergunta vazia → frase padrão sem gastar embedding; pergunta longa é cortada em 200 caracteres', async () => {
    const { svc, ia, gerar } = montar();
    expect(await svc.responderPortaria(1, '   ')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(ia.embedText).not.toHaveBeenCalled();

    await svc.responderPortaria(1, 'a'.repeat(500));
    expect(ia.embedText.mock.calls[0][0]).toBe('a'.repeat(200));
    expect(gerar.mock.calls[0][1]).toBe('a'.repeat(200));
  });

  it('a fala sai sem marcação; a frase com telefone vira "fale com a administração"', async () => {
    const { svc } = montar({
      gerar: jest.fn(async () => '**Mudanças** de segunda a sábado.\n\nLigue (11) 3333-4444 para agendar.'),
    });
    const r = await svc.responderPortaria(1, 'Qual o horário de mudança?');
    expect(r).toBe('Mudanças de segunda a sábado. Para isso, fale com a administração.');
    expect(r).not.toMatch(/\d{4}/);
  });

  it('regimento que cita o síndico pelo nome: o nome não chega ao modelo nem à fala', async () => {
    const regimento = '[Regimento interno] O síndico Carlos Alberto Mendes autoriza mudanças, das 8h às 18h. Fale com José Lima na zeladoria.';
    const { svc, gerar } = montar({
      linhas: [{ source_type: 'documento', chunk_text: regimento, embedding: [1, 0] }],
      // Mesmo que o modelo repita o nome (do jeito curto, sem acento), a fala não leva.
      gerar: jest.fn(async () => 'As mudanças são das 8h às 18h. Quem autoriza é o síndico Carlos Mendes; a zeladoria fica com Jose Lima.'),
    });
    const r = await svc.responderPortaria(1, 'Quem autoriza mudança?');
    const instrucao = gerar.mock.calls[0][0] as string;
    expect(instrucao).not.toMatch(/Carlos|Mendes|José|Lima/);
    expect(instrucao).toContain('O síndico (nome omitido) autoriza mudanças');
    expect(r).toBe('As mudanças são das 8h às 18h. Para isso, fale com a administração.');
  });

  it('nome de uma palavra só (porteiro "Paulo") não é filtrado — fica com a instrução', async () => {
    const { svc } = montar({ gerar: jest.fn(async () => 'Mudanças com o Paulo.') });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe('Mudanças com o Paulo.');
  });

  it('sem conseguir ler os nomes do condomínio → frase padrão (na dúvida, não fala)', async () => {
    const { svc, prisma, gerar } = montar();
    prisma.moradores.findMany.mockRejectedValue(new Error('banco fora'));
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(gerar).not.toHaveBeenCalled();
  });

  it('não grava histórico', async () => {
    const { svc, prisma } = montar();
    await svc.responderPortaria(1, 'Qual o horário de mudança?');
    await new Promise((r) => setImmediate(r));
    expect(prisma.chat_Ia_Historico.create).not.toHaveBeenCalled();
    expect(prisma.chat_Ia_Historico.createMany).not.toHaveBeenCalled();
    expect(prisma.chat_Ia_Historico.findFirst).not.toHaveBeenCalled();
    expect(prisma.chat_Ia_Historico.findMany).not.toHaveBeenCalled();
  });

  it('IA não configurada → frase padrão', async () => {
    const { svc, ia, gerar } = montar();
    ia.isConfigured = false;
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(gerar).not.toHaveBeenCalled();
  });

  it('o chat do app continua lendo atas e documentos (sem filtro de fonte nem sinal)', async () => {
    const { svc, prisma, ia } = montar();
    await (svc as any).buscarTrechos(1, 'Qual o horário de mudança?');
    expect(prisma.rag_Embeddings.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id_condominio: 1 } }));
    expect(ia.embedText.mock.calls[0]).toEqual(['Qual o horário de mudança?']);
  });
});
