import { Injectable } from '@nestjs/common';
import { BedrockClient } from './bedrock.client';
import { GeminiClient } from './gemini.client';
import type { ConteudoGemini, DeclaracaoFerramenta, OpcoesChamadaIa, OpcoesGeracaoIa, RespostaGemini } from './gemini.client';
import { limiteExterno } from '../common/limitar-concorrencia';

/**
 * Bulkhead do provedor de IA (Bedrock ou Gemini): máx. 8 chamadas em voo por
 * instância, fila curta e 503 claro quando saturar (LIMITES_EXTERNOS.ia).
 * Chamadas de IA duram dezenas de segundos — sem teto, um pico no chat prende
 * memória e sockets e atrasa o resto da API.
 */
const limitarIa = limiteExterno('ia');

/**
 * Provedor do Assistente IA, escolhido por IA_PROVEDOR (`bedrock` | `gemini`).
 *
 * Produção roda em `bedrock`: o produto é declarado no AWS Marketplace como
 * hospedado inteiramente na AWS, condição do selo AWS Qualified Software.
 * Voltar para `gemini` é contingência — enquanto durar, essa declaração deixa
 * de ser verdadeira e precisa ser atualizada no Marketplace.
 *
 * Cada provedor gera embeddings incompatíveis com o outro (dimensões
 * diferentes): depois de trocar, reindexe os documentos (POST
 * /chat-ia/reindex) — até lá a busca ignora os vetores do provedor antigo.
 */
@Injectable()
export class IaClient {
  constructor(
    private readonly bedrock: BedrockClient,
    private readonly gemini: GeminiClient,
  ) {}

  private get provedor(): BedrockClient | GeminiClient {
    return this.provedorAtual === 'gemini' ? this.gemini : this.bedrock;
  }

  /** Provedor em uso agora (IA_PROVEDOR). Quem não pode sair da AWS (ex.: leitura de documento) confere antes. */
  get provedorAtual(): 'bedrock' | 'gemini' {
    return (process.env['IA_PROVEDOR'] || 'bedrock').toLowerCase() === 'gemini' ? 'gemini' : 'bedrock';
  }

  get isConfigured(): boolean {
    return this.provedor.isConfigured;
  }

  /** `opcoes.signal`: a chamada é cancelada pelo sinal e nem entra no bulkhead se ele já abortou. */
  embedText(texto: string, opcoes?: OpcoesChamadaIa): Promise<number[]> {
    return limitarIa(() => this.provedor.embedText(texto, opcoes), opcoes);
  }

  embedBatch(textos: string[]): Promise<number[][]> {
    return limitarIa(() => this.provedor.embedBatch(textos));
  }

  gerarComFerramentas(
    contents: ConteudoGemini[],
    ferramentas: DeclaracaoFerramenta[],
    instrucaoSistema?: string,
    opcoes?: OpcoesGeracaoIa,
  ): Promise<RespostaGemini> {
    // Sem opções: exatamente a chamada de sempre (chat do app). Com sinal, nem entra no bulkhead se já abortou.
    if (!opcoes) return limitarIa(() => this.provedor.gerarComFerramentas(contents, ferramentas, instrucaoSistema));
    return limitarIa(() => this.provedor.gerarComFerramentas(contents, ferramentas, instrucaoSistema, opcoes), opcoes);
  }

  /**
   * Resposta curta, sem ferramentas e sem thinking (portaria virtual): modelo leve, uma
   * tentativa, cancelada pelo sinal. O chat do app não usa este caminho.
   */
  gerarCurto(instrucaoSistema: string, texto: string, opcoes?: OpcoesChamadaIa): Promise<string> {
    return limitarIa(() => this.provedor.gerarCurto(instrucaoSistema, texto, opcoes), opcoes);
  }
}
