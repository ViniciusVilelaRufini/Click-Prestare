import { Injectable, Logger } from '@nestjs/common';
import AnthropicBedrock from '@anthropic-ai/bedrock-sdk';
import type {
  ContentBlock,
  ContentBlockParam,
  MessageParam,
  Tool,
} from '@anthropic-ai/sdk/resources/messages';
import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
  type ContentBlock as BlocoConverse,
  type ConverseCommandInput,
  type ConverseCommandOutput,
  type ImageFormat,
} from '@aws-sdk/client-bedrock-runtime';
import { credenciaisContaPrestare } from '../common/aws-credenciais.util';
import { rastrearClienteAws } from '../common/xray';
import type {
  ChamadaFerramenta,
  ConteudoGemini,
  DeclaracaoFerramenta,
  OpcoesChamadaIa,
  OpcoesGeracaoIa,
  RespostaGemini,
} from './gemini.client';

/**
 * Assistente IA via Amazon Bedrock, tudo dentro da conta AWS da Prestare:
 *  - Claude (Anthropic) → geração e function calling
 *  - Titan Text Embeddings V2 → embeddings do RAG de atas/documentos
 *
 * Existe para o produto contar como "deployed on AWS" no Marketplace (pré-
 * requisito da FTR / selo AWS Qualified Software). Mantém a interface do
 * GeminiClient, inclusive o formato de turnos (`ConteudoGemini`): o service
 * monta a conversa uma vez só e a tradução para a Messages API fica aqui.
 *
 * Região sa-east-1 com perfil `global.`: a requisição entra em São Paulo e a
 * AWS roteia para onde houver capacidade. Os modelos 5.x ainda não estão
 * liberados para a conta (02/11/2026) — quando forem, é só trocar
 * BEDROCK_MODELO_IA, sem deploy.
 */
const REGIAO = process.env['BEDROCK_REGIAO'] || 'sa-east-1';
const MODELO = process.env['BEDROCK_MODELO_IA'] || 'global.anthropic.claude-sonnet-4-6';
const MODELO_EMBED = 'amazon.titan-embed-text-v2:0';
/** Titan v2 aceita 256, 512 ou 1024. 512 mantém o ranking em memória leve. */
export const DIMENSOES_EMBED_BEDROCK = 512;
/**
 * Inclui o raciocínio (thinking adaptativo) além da resposta. O teto do
 * Gemini era 4096 só de texto; com o thinking junto, 4096 cortaria respostas.
 */
const MAX_TOKENS = 16000;
const ESFORCO = (process.env['BEDROCK_ESFORCO_IA'] || 'medium') as 'low' | 'medium' | 'high';
/**
 * Portaria virtual (`perguntar_condominio`): resposta de duas frases que vira fala, com o
 * visitante esperando no portão. Modelo leve, sem thinking, sem nova tentativa e com prazo
 * curto — o chat do app continua no MODELO acima. Padrão: perfil global do Haiku 5.5 (AUTHORIZED
 * em sa-east-1 em 28/11; o papel do EB permite foundation-model/* e inference-profile/*).
 * Se a conta não puder usar o modelo (27/12: "not available for this account"), a chamada vai para o
 * MODELO do app e fica nele por REVER_MODELO_MS.
 */
export const MODELO_PORTARIA = process.env['IA_PORTARIA_MODELO'] || 'global.anthropic.claude-haiku-5-5';
const MAX_TOKENS_CURTO = 300;
const REVER_MODELO_MS = 60 * 60 * 1000;
/** Prazo de cada chamada do caminho curto (o serviço responde a pergunta inteira em 6 s). */
export const PRAZO_CHAMADA_CURTA_MS = 5000;

/** O Titan não tem endpoint em lote; paraleliza sem estourar a cota. */
const EMBED_CONCORRENCIA = 4;

const IMAGENS = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
/** Teto da saída na Converse quando quem chama não diz (sem thinking: só a resposta). */
const MAX_TOKENS_CONVERSE = 4096;
const FORMATO_CONVERSE: Record<string, ImageFormat> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/**
 * Converte o schema do formato do Gemini (OpenAPI, `type` em maiúsculas como
 * 'STRING') para JSON Schema, que é o que a Messages API valida.
 */
export function paraJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(paraJsonSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const saida: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(schema as Record<string, unknown>)) {
    saida[chave] = chave === 'type' && typeof valor === 'string' ? valor.toLowerCase() : paraJsonSchema(valor);
  }
  return saida;
}

export function paraFerramentas(declaracoes: DeclaracaoFerramenta[]): Tool[] {
  return declaracoes.map((d) => ({
    name: d.name,
    description: d.description,
    input_schema: (d.parameters
      ? paraJsonSchema(d.parameters)
      : { type: 'object', properties: {} }) as Tool['input_schema'],
  }));
}

function parteDoUsuario(p: any): ContentBlockParam | null {
  if (typeof p?.text === 'string') return p.text.trim() ? { type: 'text', text: p.text } : null;
  const dado = p?.inlineData;
  if (dado?.data && dado?.mimeType) {
    if (IMAGENS.has(dado.mimeType)) {
      return { type: 'image', source: { type: 'base64', media_type: dado.mimeType, data: dado.data } };
    }
    if (dado.mimeType === 'application/pdf') {
      return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: dado.data } };
    }
    return { type: 'text', text: `[Anexo em formato não suportado: ${dado.mimeType}]` };
  }
  return null;
}

/**
 * Turnos no formato do Gemini → mensagens da Messages API.
 *
 * O turno do modelo volta do service exatamente como `partesModelo` o
 * entregou (`{ _bloco }`), e assim é reenviado: com thinking ligado, o
 * tool_use precisa ir junto do bloco de raciocínio que o antecedeu, intacto.
 *
 * O Gemini casa resposta de ferramenta por nome/ordem; o Claude exige o id do
 * tool_use. O service devolve os resultados na mesma ordem das chamadas, então
 * o id sai da fila de tool_use do turno anterior.
 */
export function paraMensagens(contents: ConteudoGemini[]): MessageParam[] {
  const mensagens: MessageParam[] = [];
  let idsPendentes: string[] = [];

  for (const turno of contents) {
    if (turno.role === 'model') {
      const blocos = (turno.parts ?? [])
        .map((p: any): ContentBlockParam | null =>
          p?._bloco ? (p._bloco as ContentBlockParam) : parteDoUsuario(p),
        )
        .filter((b): b is ContentBlockParam => !!b);
      idsPendentes = blocos.filter((b) => b.type === 'tool_use').map((b: any) => b.id);
      if (blocos.length) mensagens.push({ role: 'assistant', content: blocos });
      continue;
    }

    const blocos: ContentBlockParam[] = [];
    for (const p of turno.parts ?? []) {
      if (p?.functionResponse) {
        const id = idsPendentes.shift();
        if (!id) continue;
        blocos.push({
          type: 'tool_result',
          tool_use_id: id,
          content: JSON.stringify(p.functionResponse.response?.result ?? p.functionResponse.response ?? null),
        });
        continue;
      }
      const b = parteDoUsuario(p);
      if (b) blocos.push(b);
    }
    if (blocos.length) mensagens.push({ role: 'user', content: blocos });
  }
  return mensagens;
}

function parteConverse(p: any): BlocoConverse | null {
  if (typeof p?.text === 'string') return p.text.trim() ? { text: p.text } : null;
  const dado = p?.inlineData;
  if (dado?.data && dado?.mimeType) {
    const formato = FORMATO_CONVERSE[dado.mimeType];
    if (formato) return { image: { format: formato, source: { bytes: new Uint8Array(Buffer.from(dado.data, 'base64')) } } };
    return { text: `[Anexo em formato não suportado: ${dado.mimeType}]` };
  }
  return null;
}

/**
 * Turnos no formato do Gemini → pedido da Converse API (formato neutro de modelo do Bedrock), para
 * modelo que não é da Anthropic (ex.: Qwen3-VL regional da leitura de documento). Só texto e
 * imagem (bytes); sem ferramentas e sem thinking. Temperatura 0: é extração, não conversa.
 */
export function paraConverse(
  contents: ConteudoGemini[],
  instrucaoSistema: string | undefined,
  modelo: string,
  opcoes: OpcoesGeracaoIa,
): ConverseCommandInput & { messages: NonNullable<ConverseCommandInput['messages']> } {
  const messages = contents
    .map((turno) => ({
      role: turno.role === 'model' ? ('assistant' as const) : ('user' as const),
      content: (turno.parts ?? []).map(parteConverse).filter((b): b is BlocoConverse => !!b),
    }))
    .filter((m) => m.content.length > 0);
  return {
    modelId: modelo,
    messages,
    ...(instrucaoSistema && { system: [{ text: instrucaoSistema }] }),
    inferenceConfig: { maxTokens: opcoes.maxTokens ?? MAX_TOKENS_CONVERSE, temperature: 0 },
  };
}

/** Resposta da Converse → formato do Gemini. Só os blocos de texto (raciocínio, se vier, fica de fora). */
export function daRespostaConverse(r: Pick<ConverseCommandOutput, 'output' | 'stopReason'>): RespostaGemini {
  const blocos = r?.output?.message?.content ?? [];
  const texto = blocos
    .map((b) => (typeof b?.text === 'string' ? b.text : ''))
    .join('')
    .trim();
  return { texto, chamadas: [], partesModelo: [] };
}

/** O modelo recusou responder (`stop_reason: 'refusal'`) no caminho curto (`gerarCurto`). */
export class RecusaDoModeloError extends Error {
  constructor() {
    super('o modelo recusou responder');
    this.name = 'RecusaDoModeloError';
  }
}

export function daResposta(content: ContentBlock[], stopReason: string | null): RespostaGemini {
  if (stopReason === 'refusal') {
    return { texto: 'Não posso ajudar com esse pedido.', chamadas: [], partesModelo: [] };
  }
  const texto = content
    .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  const chamadas: ChamadaFerramenta[] = content
    .filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use')
    .map((b) => ({ name: b.name, args: (b.input ?? {}) as Record<string, any> }));
  return { texto, chamadas, partesModelo: content.map((b) => ({ _bloco: b })) };
}

@Injectable()
export class BedrockClient {
  private readonly logger = new Logger(BedrockClient.name);
  private claude?: AnthropicBedrock;
  private runtime?: BedrockRuntimeClient;
  private runtimeCurto?: BedrockRuntimeClient;
  /** Até quando o caminho curto usa o MODELO do app, porque o leve foi negado à conta. */
  private curtoNegadoAte = 0;

  /** Sem chave a configurar: a permissão vem do role da instância. */
  get isConfigured(): boolean {
    return true;
  }

  private cliente(): AnthropicBedrock {
    this.claude ??= new AnthropicBedrock({
      awsRegion: REGIAO,
      providerChainResolver: async () => credenciaisContaPrestare(),
    });
    return this.claude;
  }

  private bedrockRuntime(): BedrockRuntimeClient {
    this.runtime ??= rastrearClienteAws(
      new BedrockRuntimeClient({ region: REGIAO, credentials: credenciaisContaPrestare() }),
    );
    return this.runtime;
  }

  /** Caminho curto (portaria virtual): uma tentativa só — quem tem prazo não espera o retry. */
  private bedrockRuntimeCurto(): BedrockRuntimeClient {
    this.runtimeCurto ??= rastrearClienteAws(
      new BedrockRuntimeClient({ region: REGIAO, credentials: credenciaisContaPrestare(), maxAttempts: 1 }),
    );
    return this.runtimeCurto;
  }

  /**
   * Com `opcoes.signal` (portaria virtual): cliente sem nova tentativa, abortado pelo sinal ou
   * em PRAZO_CHAMADA_CURTA_MS. Sem: indexação e chat do app, como sempre foi.
   */
  async embedText(texto: string, opcoes?: OpcoesChamadaIa): Promise<number[]> {
    const comando = new InvokeModelCommand({
      modelId: MODELO_EMBED,
      contentType: 'application/json',
      accept: 'application/json',
      body: JSON.stringify({ inputText: texto, dimensions: DIMENSOES_EMBED_BEDROCK, normalize: true }),
    });
    const r = opcoes?.signal
      ? await this.bedrockRuntimeCurto().send(comando, {
          abortSignal: AbortSignal.any([opcoes.signal, AbortSignal.timeout(PRAZO_CHAMADA_CURTA_MS)]),
        })
      : await this.bedrockRuntime().send(comando);
    const corpo = JSON.parse(new TextDecoder().decode(r.body));
    return corpo?.embedding ?? [];
  }

  async embedBatch(textos: string[]): Promise<number[][]> {
    const saida: number[][] = new Array(textos?.length ?? 0);
    for (let i = 0; i < saida.length; i += EMBED_CONCORRENCIA) {
      const lote = textos.slice(i, i + EMBED_CONCORRENCIA);
      const vetores = await Promise.all(lote.map((t) => this.embedText(t)));
      vetores.forEach((v, j) => (saida[i + j] = v));
    }
    return saida;
  }

  async gerarComFerramentas(
    contents: ConteudoGemini[],
    ferramentas: DeclaracaoFerramenta[],
    instrucaoSistema?: string,
    opcoes?: OpcoesGeracaoIa,
  ): Promise<RespostaGemini> {
    if (opcoes?.modelo) return this.gerarConverse(contents, ferramentas, instrucaoSistema, { ...opcoes, modelo: opcoes.modelo });
    const corpo: any = {
      model: MODELO,
      max_tokens: opcoes?.maxTokens ?? MAX_TOKENS,
      // `disabled` exige esforço high ou abaixo (ESFORCO é no máx. high).
      thinking: opcoes?.semThinking ? { type: 'disabled' } : { type: 'adaptive' },
      output_config: { effort: ESFORCO },
      ...(instrucaoSistema && { system: instrucaoSistema }),
      ...(ferramentas.length > 0 && { tools: paraFerramentas(ferramentas) }),
      messages: paraMensagens(contents),
    };
    // Sem sinal: a chamada de sempre (com as novas tentativas do SDK). Com sinal: o chamador tem prazo,
    // então sem nova tentativa e cancelável.
    const r = opcoes?.signal
      ? await this.cliente().messages.create(corpo, { signal: opcoes.signal, maxRetries: 0 })
      : await this.cliente().messages.create(corpo);
    if (r.stop_reason === 'max_tokens') this.logger.warn('resposta cortada por max_tokens');
    return daResposta(r.content, r.stop_reason);
  }

  /**
   * Converse API num modelo escolhido pela chamada (`opcoes.modelo`), na mesma região e credencial
   * do resto (BEDROCK_REGIAO, role da instância). Com sinal: cliente sem nova tentativa, abortado
   * pelo sinal (quem chama define o prazo). Ferramentas não são suportadas aqui.
   */
  private async gerarConverse(
    contents: ConteudoGemini[],
    ferramentas: DeclaracaoFerramenta[],
    instrucaoSistema: string | undefined,
    opcoes: OpcoesGeracaoIa & { modelo: string },
  ): Promise<RespostaGemini> {
    if (ferramentas.length > 0) throw new Error('Converse com modelo por chamada não aceita ferramentas');
    const comando = new ConverseCommand(paraConverse(contents, instrucaoSistema, opcoes.modelo, opcoes));
    const r = opcoes.signal
      ? await this.bedrockRuntimeCurto().send(comando, { abortSignal: opcoes.signal })
      : await this.bedrockRuntime().send(comando);
    if (r.stopReason === 'max_tokens') this.logger.warn('resposta da Converse cortada por max_tokens');
    return daRespostaConverse(r);
  }

  /**
   * Resposta curta, sem ferramentas nem thinking (portaria virtual). O sinal cancela a
   * requisição de verdade: depois do prazo ela não segue rodando.
   */
  async gerarCurto(instrucaoSistema: string, texto: string, opcoes?: OpcoesChamadaIa): Promise<string> {
    let r: Awaited<ReturnType<BedrockClient['chamarCurto']>>;
    if (Date.now() < this.curtoNegadoAte) {
      r = await this.chamarCurto(MODELO, instrucaoSistema, texto, opcoes);
    } else {
      try {
        r = await this.chamarCurto(MODELO_PORTARIA, instrucaoSistema, texto, opcoes);
      } catch (e: any) {
        // 403/404: a conta não tem o modelo. Outras falhas (429, 5xx, prazo) sobem como antes.
        if ((e?.status !== 403 && e?.status !== 404) || MODELO_PORTARIA === MODELO) throw e;
        this.curtoNegadoAte = Date.now() + REVER_MODELO_MS;
        this.logger.error(`modelo ${MODELO_PORTARIA} negado (${e.status}); respostas curtas pelo ${MODELO}`);
        r = await this.chamarCurto(MODELO, instrucaoSistema, texto, opcoes);
      }
    }
    // Recusa do modelo: quem chama decide a fala (a portaria virtual manda "fale com a
    // administração"); o "Não posso ajudar…" do chat do app não serve para o visitante.
    if (r.stop_reason === 'refusal') throw new RecusaDoModeloError();
    return daResposta(r.content, r.stop_reason).texto;
  }

  private chamarCurto(modelo: string, instrucaoSistema: string, texto: string, opcoes?: OpcoesChamadaIa) {
    return this.cliente().messages.create(
      {
        model: modelo,
        max_tokens: MAX_TOKENS_CURTO,
        // No Haiku 5.5 o thinking vem ligado quando omitido (adaptativo) e comeria os 300 tokens;
        // `disabled` só é aceito com esforço high ou abaixo, por isso o low explícito (o padrão
        // do Haiku 5.5 é medium). Sem temperature/top_p: valor fora do padrão dá 400 nele. Os
        // dois campos valem também no Sonnet 4.6 (contingência).
        thinking: { type: 'disabled' },
        output_config: { effort: 'low' },
        system: instrucaoSistema,
        messages: [{ role: 'user', content: texto }],
      },
      { signal: opcoes?.signal, timeout: PRAZO_CHAMADA_CURTA_MS, maxRetries: 0 },
    );
  }
}
