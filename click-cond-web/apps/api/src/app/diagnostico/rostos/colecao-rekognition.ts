import {
  ComparadorRekognition,
  ComparadorRostos,
  opcoesClienteRekognition,
  PRAZO_REKOGNITION_MS,
  regiaoRekognition,
} from '../../interfone/foto-rosto';
import { ladoAmazonLiberadoComAviso } from './ambiente-colecao';

/**
 * Entrega C (17/12): coleção de rostos do Rekognition por condomínio (`prestare-cond-<id>`, sa-east-1, role da
 * conta Prestare). Só fala com a Amazon: tetos, contagem e banco ficam com quem chama. Nunca loga imagem nem FaceId.
 */

/** Quem pode entrar na coleção. Funcionários nunca entram. */
export type TipoPessoaColecao = 'morador' | 'pessoa' | 'prestador' | 'visitante';
const TIPOS = new Set<string>(['morador', 'pessoa', 'prestador', 'visitante']);

/** Semelhança mínima (%) do SearchFacesByImage para virar "possível duplicado" (calibrar com fotos reais). */
export const LIMIAR_DUPLICADO = 95;
/** Quantos rostos parecidos a busca devolve. */
export const MAX_ROSTOS_BUSCA = 5;
/** Máximo de FaceIds por DeleteFaces (limite da API). */
const LOTE_APAGAR = 4096;
/** Página do ListFaces (máximo da API). */
const PAGINA_LISTAR = 4096;
/** Página do ListCollections (máximo da API). */
const PAGINA_COLECOES = 1000;
/** Trava contra NextToken que não acaba (4096 × 200 rostos é muito mais que um condomínio). */
const MAX_PAGINAS_LISTAR = 200;

/**
 * A coleção guarda vetores de rosto de forma permanente: só opera em São Paulo. `REKOGNITION_REGIAO` apontando para
 * outra região faz toda ação da coleção lançar (`RegiaoRekognitionProibida`) antes de falar com a Amazon.
 */
export const REGIAO_COLECAO = 'sa-east-1';

/** `REKOGNITION_REGIAO` é sa-east-1 (a única região em que a coleção e a comparação operam). Nunca lança. */
export function regiaoColecaoOk(): boolean {
  return regiaoRekognition() === REGIAO_COLECAO;
}

/**
 * Antes de qualquer envio (e antes de criar o cliente): fora de produção (C1/I4, ver `ambiente-colecao.ts`) lança
 * `ColecaoDesligada`; `REKOGNITION_REGIAO` fora de sa-east-1 lança `RegiaoRekognitionProibida`.
 */
function exigirColecaoLiberada(): void {
  if (!ladoAmazonLiberadoComAviso()) {
    throw Object.assign(new Error('Coleção de rostos desligada neste ambiente'), { name: 'ColecaoDesligada' });
  }
  if (!regiaoColecaoOk()) {
    throw Object.assign(new Error('A coleção de rostos só opera em sa-east-1'), { name: 'RegiaoRekognitionProibida' });
  }
}

/** Prefixo dos nomes de coleção da Prestare (o tick diário só olha estas). */
export const PREFIXO_COLECAO = 'prestare-cond-';

export function nomeColecao(idCondominio: number): string {
  return `${PREFIXO_COLECAO}${idCondominio}`;
}

/** Id do condomínio no nome `prestare-cond-<id>`; outro nome → null. */
export function condominioDaColecao(nome: string): number | null {
  const m = /^prestare-cond-(\d+)$/.exec(nome ?? '');
  const id = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** `ExternalImageId` do rosto: `<tipo>:<id>`. */
export function idExterno(tipo: TipoPessoaColecao, id: number): string {
  return `${tipo}:${id}`;
}

/** Lê o `ExternalImageId`; tipo fora da lista ou id que não é inteiro positivo → null. */
export function lerIdExterno(v: string | null | undefined): { tipo: TipoPessoaColecao; id: number } | null {
  const m = /^([a-z]+):(\d+)$/.exec((v ?? '').trim());
  if (!m || !TIPOS.has(m[1])) return null;
  const id = Number(m[2]);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { tipo: m[1] as TipoPessoaColecao, id };
}

export interface AchadoBusca {
  faceId: string;
  idExterno: string;
  semelhanca: number;
}

/** As ações de coleção usadas pelo serviço (injetável nos testes). Todas podem lançar, salvo o que cada uma diz. */
export interface ClienteColecao {
  /** CreateCollection; coleção que já existe conta como sucesso. */
  garantirColecao(nome: string): Promise<void>;
  /** SearchFacesByImage (≥ `limiar`, padrão LIMIAR_DUPLICADO, até MAX_ROSTOS_BUSCA); imagem sem rosto → []. */
  buscar(nome: string, jpeg: Buffer, limiar?: number): Promise<AchadoBusca[]>;
  /** IndexFaces (1 rosto, QualityFilter AUTO); nenhum rosto indexado → null. */
  indexar(nome: string, jpeg: Buffer, idExterno: string): Promise<string | null>;
  /** DeleteFaces em lotes; coleção inexistente conta como sucesso. */
  apagarRostos(nome: string, faceIds: string[]): Promise<void>;
  /** DeleteCollection; coleção inexistente conta como sucesso. */
  apagarColecao(nome: string): Promise<void>;
  /** Todos os FaceIds (ListFaces seguindo o NextToken); coleção inexistente → []. */
  listarRostos(nome: string): Promise<string[]>;
  /** Todos os nomes de coleção da conta em sa-east-1 (ListCollections seguindo o NextToken). */
  listarColecoes(): Promise<string[]>;
}

type ClienteRekognitionColecao = {
  send(cmd: unknown, op?: { abortSignal?: AbortSignal }): Promise<any>;
};

const nomeDoErro = (e: unknown): string => String((e as { name?: unknown })?.name ?? '');

/**
 * Cliente da coleção: mesmo cliente, região, credencial e prazo do DetectorRekognition (SDK carregado sob demanda;
 * prazo no handler, no abortSignal do send e numa corrida com o relógio). Erros reconhecidos pelo `name`.
 */
export class ColecaoRekognition implements ClienteColecao {
  private cliente: ClienteRekognitionColecao | null;

  constructor(
    cliente?: ClienteRekognitionColecao,
    private readonly prazoMs = PRAZO_REKOGNITION_MS,
  ) {
    this.cliente = cliente ?? null;
  }

  private async sdk() {
    exigirColecaoLiberada();
    const sdk = await import('@aws-sdk/client-rekognition');
    this.cliente ??= new sdk.RekognitionClient({
      ...opcoesClienteRekognition(),
      region: REGIAO_COLECAO,
    }) as unknown as ClienteRekognitionColecao;
    return { sdk, cliente: this.cliente };
  }

  /** Envia um comando com o prazo (abort + corrida com o relógio). */
  private async enviar(cliente: ClienteRekognitionColecao, cmd: unknown): Promise<any> {
    const controle = new AbortController();
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const prazo = new Promise<never>((_, rejeitar) => {
      relogio = setTimeout(() => {
        controle.abort();
        rejeitar(Object.assign(new Error('Rekognition fora do prazo'), { name: 'PrazoRekognition' }));
      }, this.prazoMs);
    });
    try {
      return await Promise.race([cliente.send(cmd, { abortSignal: controle.signal }), prazo]);
    } finally {
      clearTimeout(relogio);
    }
  }

  async garantirColecao(nome: string): Promise<void> {
    const { sdk, cliente } = await this.sdk();
    try {
      await this.enviar(cliente, new sdk.CreateCollectionCommand({ CollectionId: nome }));
    } catch (e) {
      if (nomeDoErro(e) !== 'ResourceAlreadyExistsException') throw e;
    }
  }

  async buscar(nome: string, jpeg: Buffer, limiar = LIMIAR_DUPLICADO): Promise<AchadoBusca[]> {
    const { sdk, cliente } = await this.sdk();
    let r: any;
    try {
      r = await this.enviar(
        cliente,
        new sdk.SearchFacesByImageCommand({
          CollectionId: nome,
          Image: { Bytes: jpeg },
          FaceMatchThreshold: limiar,
          MaxFaces: MAX_ROSTOS_BUSCA,
        }),
      );
    } catch (e) {
      // Sem rosto na imagem: nada a comparar.
      if (nomeDoErro(e) === 'InvalidParameterException') return [];
      throw e;
    }
    const saida: AchadoBusca[] = [];
    for (const m of Array.isArray(r?.FaceMatches) ? r.FaceMatches : []) {
      const faceId = m?.Face?.FaceId;
      const semelhanca = Number(m?.Similarity);
      if (typeof faceId !== 'string' || !faceId || !Number.isFinite(semelhanca)) continue;
      saida.push({ faceId, idExterno: String(m?.Face?.ExternalImageId ?? ''), semelhanca });
    }
    return saida;
  }

  async indexar(nome: string, jpeg: Buffer, idExterno: string): Promise<string | null> {
    const { sdk, cliente } = await this.sdk();
    const r = await this.enviar(
      cliente,
      new sdk.IndexFacesCommand({
        CollectionId: nome,
        Image: { Bytes: jpeg },
        ExternalImageId: idExterno,
        MaxFaces: 1,
        QualityFilter: 'AUTO',
      }),
    );
    const faceId = Array.isArray(r?.FaceRecords) ? r.FaceRecords[0]?.Face?.FaceId : undefined;
    return typeof faceId === 'string' && faceId ? faceId : null;
  }

  async apagarRostos(nome: string, faceIds: string[]): Promise<void> {
    const ids = (faceIds ?? []).filter((f) => typeof f === 'string' && f);
    if (!ids.length) return;
    const { sdk, cliente } = await this.sdk();
    for (let i = 0; i < ids.length; i += LOTE_APAGAR) {
      try {
        await this.enviar(cliente, new sdk.DeleteFacesCommand({ CollectionId: nome, FaceIds: ids.slice(i, i + LOTE_APAGAR) }));
      } catch (e) {
        // Coleção inexistente: os rostos já não estão na Amazon.
        if (nomeDoErro(e) === 'ResourceNotFoundException') return;
        throw e;
      }
    }
  }

  async apagarColecao(nome: string): Promise<void> {
    const { sdk, cliente } = await this.sdk();
    try {
      await this.enviar(cliente, new sdk.DeleteCollectionCommand({ CollectionId: nome }));
    } catch (e) {
      if (nomeDoErro(e) !== 'ResourceNotFoundException') throw e;
    }
  }

  async listarRostos(nome: string): Promise<string[]> {
    const { sdk, cliente } = await this.sdk();
    const saida: string[] = [];
    let token: string | undefined;
    let paginas = 0;
    try {
      do {
        const r = await this.enviar(
          cliente,
          new sdk.ListFacesCommand({ CollectionId: nome, MaxResults: PAGINA_LISTAR, ...(token ? { NextToken: token } : {}) }),
        );
        for (const f of Array.isArray(r?.Faces) ? r.Faces : []) {
          if (typeof f?.FaceId === 'string' && f.FaceId) saida.push(f.FaceId);
        }
        token = typeof r?.NextToken === 'string' && r.NextToken ? r.NextToken : undefined;
      } while (token && ++paginas < MAX_PAGINAS_LISTAR);
    } catch (e) {
      if (nomeDoErro(e) === 'ResourceNotFoundException') return [];
      throw e;
    }
    return saida;
  }

  async listarColecoes(): Promise<string[]> {
    const { sdk, cliente } = await this.sdk();
    const saida: string[] = [];
    let token: string | undefined;
    let paginas = 0;
    do {
      const r = await this.enviar(
        cliente,
        new sdk.ListCollectionsCommand({ MaxResults: PAGINA_COLECOES, ...(token ? { NextToken: token } : {}) }),
      );
      for (const c of Array.isArray(r?.CollectionIds) ? r.CollectionIds : []) {
        if (typeof c === 'string' && c) saida.push(c);
      }
      token = typeof r?.NextToken === 'string' && r.NextToken ? r.NextToken : undefined;
    } while (token && ++paginas < MAX_PAGINAS_LISTAR);
    return saida;
  }
}

/**
 * Comparador do "trocado" (CompareFaces) preso a sa-east-1, como a coleção: com `REKOGNITION_REGIAO` apontando
 * para outra região lança `RegiaoRekognitionProibida` antes de mandar as fotos; o cliente nasce com region fixa.
 */
export class ComparadorColecao implements ComparadorRostos {
  private interno: ComparadorRekognition | null;

  constructor(
    cliente?: ConstructorParameters<typeof ComparadorRekognition>[0],
    private readonly prazoMs = PRAZO_REKOGNITION_MS,
  ) {
    this.interno = cliente ? new ComparadorRekognition(cliente, prazoMs) : null;
  }

  async semelhanca(origem: Buffer, alvo: Buffer): Promise<number> {
    exigirColecaoLiberada();
    if (!this.interno) {
      const sdk = await import('@aws-sdk/client-rekognition');
      const cliente = new sdk.RekognitionClient({ ...opcoesClienteRekognition(), region: REGIAO_COLECAO });
      this.interno = new ComparadorRekognition(cliente as unknown as ConstructorParameters<typeof ComparadorRekognition>[0], this.prazoMs);
    }
    return this.interno.semelhanca(origem, alvo);
  }
}
