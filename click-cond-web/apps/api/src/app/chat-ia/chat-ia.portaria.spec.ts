import { ChatIaService, PORTARIA_PRAZO_MS, PORTARIA_SEM_INFORMACAO } from './chat-ia.service';

/**
 * Portaria virtual (`perguntar_condominio`): a IA de voz do portão pergunta pela rota interna
 * `ia/pergunta` e a resposta vira fala para um visitante desconhecido. Por isso:
 *  - só trechos de `documento` (ata cita moradores, votos e cobranças — fica de fora);
 *  - sem trecho, sem modelo: a frase padrão;
 *  - erro ou demora do modelo nunca chega ao visitante (frase padrão em até 6 s);
 *  - nada vai para o Chat_Ia_Historico (não há usuário: quem pergunta é a chamada).
 */
describe('ChatIaService.responderPortaria — portaria virtual', () => {
  const TEXTO_DOC = '[Regimento interno] Mudanças só de segunda a sábado, das 8h às 18h.';
  const TEXTO_ATA = '[Ata de outubro] Joaquim Pereira, do 106, está devendo R$ 1.200,00.';

  function montar(opcoes: { linhas?: any[]; gerar?: jest.Mock } = {}) {
    const linhas = opcoes.linhas ?? [
      { source_type: 'ata', chunk_text: TEXTO_ATA, embedding: [1, 0] },
      { source_type: 'documento', chunk_text: TEXTO_DOC, embedding: [0.9, 0.1] },
    ];
    const prisma: any = {
      isConnected: true,
      rag_Embeddings: {
        // Respeita o filtro de fonte, como o banco faria.
        findMany: jest.fn(async (a: any) =>
          linhas
            .filter((l) => l.id_condominio === undefined || l.id_condominio === a?.where?.id_condominio)
            .filter((l) => !a?.where?.source_type?.in || a.where.source_type.in.includes(l.source_type))
            .map((l) => ({ chunk_text: l.chunk_text, embedding: l.embedding })),
        ),
      },
      chat_Ia_Historico: {
        create: jest.fn(),
        createMany: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
    };
    const gerar =
      opcoes.gerar ??
      jest.fn(async () => ({
        texto: 'Mudanças são de segunda a sábado, das 8h às 18h.',
        chamadas: [],
        partesModelo: [],
      }));
    const ia: any = {
      isConfigured: true,
      embedText: jest.fn(async () => [1, 0]),
      gerarComFerramentas: gerar,
    };
    const tenant: any = { assertCondominio: jest.fn() };
    const svc = new ChatIaService(prisma, tenant, ia);
    return { svc, prisma, ia, gerar };
  }

  afterEach(() => jest.useRealTimers());

  it('usa só trechos de documento (ata ignorada)', async () => {
    const { svc, prisma, gerar } = montar();
    const r = await svc.responderPortaria(1, 'Qual o horário de mudança?');
    expect(r).toBe('Mudanças são de segunda a sábado, das 8h às 18h.');
    expect(prisma.rag_Embeddings.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id_condominio: 1, source_type: { in: ['documento'] } } }),
    );
    const [contents, ferramentas, instrucao] = gerar.mock.calls[0];
    expect(ferramentas).toEqual([]);
    expect(instrucao).toContain(TEXTO_DOC);
    expect(instrucao).not.toContain('Joaquim');
    expect(instrucao).not.toContain('1.200');
    expect(instrucao).toContain(
      'Responda em até duas frases, só com o que está nos trechos; nunca cite nomes de pessoas, unidades, telefones ou valores de cobrança; se não estiver nos trechos, diga que não sabe e sugira falar com a administração.',
    );
    expect(contents).toEqual([{ role: 'user', parts: [{ text: 'Qual o horário de mudança?' }] }]);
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

  it('erro do modelo → frase padrão', async () => {
    const { svc } = montar({ gerar: jest.fn(async () => Promise.reject(new Error('ThrottlingException'))) });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
  });

  it('erro do embedding → frase padrão', async () => {
    const { svc, ia, gerar } = montar();
    ia.embedText.mockRejectedValue(new Error('Bedrock fora'));
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(gerar).not.toHaveBeenCalled();
  });

  it('modelo que passa de 6 s → frase padrão', async () => {
    jest.useFakeTimers();
    const { svc } = montar({ gerar: jest.fn(() => new Promise(() => undefined)) });
    const r = svc.responderPortaria(1, 'Qual o horário de mudança?');
    await jest.advanceTimersByTimeAsync(PORTARIA_PRAZO_MS);
    expect(PORTARIA_PRAZO_MS).toBe(6000);
    await expect(r).resolves.toBe(PORTARIA_SEM_INFORMACAO);
  });

  it('modelo sem texto → frase padrão', async () => {
    const { svc } = montar({ gerar: jest.fn(async () => ({ texto: '   ', chamadas: [], partesModelo: [] })) });
    expect(await svc.responderPortaria(1, 'Qual o horário de mudança?')).toBe(PORTARIA_SEM_INFORMACAO);
  });

  it('pergunta vazia → frase padrão sem gastar embedding; pergunta longa é cortada em 200 caracteres', async () => {
    const { svc, ia, gerar } = montar();
    expect(await svc.responderPortaria(1, '   ')).toBe(PORTARIA_SEM_INFORMACAO);
    expect(ia.embedText).not.toHaveBeenCalled();

    await svc.responderPortaria(1, 'a'.repeat(500));
    expect(ia.embedText).toHaveBeenCalledWith('a'.repeat(200));
    expect(gerar.mock.calls[0][0][0].parts[0].text).toBe('a'.repeat(200));
  });

  it('a fala sai sem marcação e sem número de telefone', async () => {
    const { svc } = montar({
      gerar: jest.fn(async () => ({
        texto: '**Mudanças** de segunda a sábado.\n\nFale com a administração: (11) 3333-4444.',
        chamadas: [],
        partesModelo: [],
      })),
    });
    const r = await svc.responderPortaria(1, 'Qual o horário de mudança?');
    expect(r).toBe('Mudanças de segunda a sábado. Fale com a administração: [removido].');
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

  it('o chat do app continua lendo atas e documentos (sem filtro de fonte)', async () => {
    const { svc, prisma } = montar();
    await (svc as any).buscarTrechos(1, 'Qual o horário de mudança?');
    expect(prisma.rag_Embeddings.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id_condominio: 1 } }));
  });
});
