import { Injectable, Logger } from '@nestjs/common';
import { IaClient } from '../chat-ia/ia.client';
import { BASE_SUPORTE, DocumentoBase } from './base';

/** Tamanho-alvo de um pedaço da base (caracteres). */
export const TAMANHO_PEDACO = 800;
/** Quantos pedaços entram no prompt. */
export const TOP_K = 5;

/**
 * Corta a base em pedaços de ~800 caracteres. Cada seção (## título) vira um ou mais pedaços e todo pedaço
 * leva o título do documento e da seção na frente — o trecho solto no prompt continua dizendo de que tela
 * ou problema ele fala.
 */
export function cortarEmPedacos(docs: readonly DocumentoBase[], tamanho = TAMANHO_PEDACO): string[] {
  const pedacos: string[] = [];
  for (const doc of docs) {
    const linhas = doc.texto.split(/\r?\n/);
    let tituloDoc = '';
    let secao = '';
    let corpo: string[] = [];
    const fecharSecao = () => {
      const cabecalho = [tituloDoc, secao].filter(Boolean).join(' > ');
      let atual = '';
      const soltar = () => {
        const t = atual.trim();
        if (t) pedacos.push(cabecalho ? `${cabecalho}\n${t}` : t);
        atual = '';
      };
      for (const linha of corpo) {
        if (atual && atual.length + linha.length + 1 > tamanho) soltar();
        // Linha maior que o pedaço inteiro (não deveria haver na base): corta seco.
        if (linha.length > tamanho) {
          for (let i = 0; i < linha.length; i += tamanho) {
            atual = linha.slice(i, i + tamanho);
            soltar();
          }
          continue;
        }
        atual += (atual ? '\n' : '') + linha;
      }
      soltar();
      corpo = [];
    };
    for (const linha of linhas) {
      if (/^#\s/.test(linha)) {
        fecharSecao();
        tituloDoc = linha.replace(/^#\s+/, '').trim();
        secao = '';
      } else if (/^##\s/.test(linha)) {
        fecharSecao();
        secao = linha.replace(/^##\s+/, '').trim();
      } else if (linha.trim()) {
        corpo.push(linha.trimEnd());
      }
    }
    fecharSecao();
  }
  return pedacos;
}

export function cosseno(a: number[], b: number[]): number {
  if (!a?.length || a.length !== b?.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

/**
 * RAG da IA de suporte, separado do RAG por condomínio: a base é pequena e versionada no código, então os
 * vetores são calculados no primeiro uso e ficam na memória do processo. Falha ao indexar não é fatal: a
 * resposta segue sem trechos e a próxima pergunta tenta indexar de novo.
 */
@Injectable()
export class SuporteIaRag {
  private readonly logger = new Logger(SuporteIaRag.name);
  private readonly pedacos = cortarEmPedacos(BASE_SUPORTE);
  private indice: Promise<number[][]> | null = null;

  constructor(private readonly ia: IaClient) {}

  /** Pedaços da base (para testes e diagnóstico). */
  todosOsPedacos(): readonly string[] {
    return this.pedacos;
  }

  private indexar(): Promise<number[][]> {
    if (!this.indice) {
      this.indice = this.ia.embedBatch([...this.pedacos]).then(
        (vetores) => {
          if (!Array.isArray(vetores) || vetores.length !== this.pedacos.length) throw new Error('embeddings incompletos');
          return vetores;
        },
      );
      this.indice.catch((e: any) => {
        this.logger.warn(`Base de suporte não indexada: ${e?.message ?? e}`);
        this.indice = null;
      });
    }
    return this.indice;
  }

  /** Calcula o índice agora (aquecimento depois de subir). Lança se falhar; quem chama engole. */
  async aquecer(): Promise<void> {
    await this.indexar();
  }

  /** Top K pedaços por cosseno. Nunca lança: sem índice/embedding devolve []. */
  async buscar(pergunta: string, k = TOP_K): Promise<string[]> {
    const texto = String(pergunta ?? '').trim().slice(0, 2000);
    if (!texto) return [];
    try {
      const [indice, consulta] = await Promise.all([this.indexar(), this.ia.embedText(texto)]);
      return indice
        .map((v, i) => ({ i, s: cosseno(consulta, v) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, k)
        .map(({ i }) => this.pedacos[i]);
    } catch (e: any) {
      this.logger.warn(`Busca na base de suporte falhou: ${e?.message ?? e}`);
      return [];
    }
  }
}
