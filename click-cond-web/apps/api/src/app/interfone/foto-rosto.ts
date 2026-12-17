import { credenciaisContaPrestare } from '../common/aws-credenciais.util';

/**
 * Conferência do rosto na foto do visitante tirada pelo facial (portaria virtual, bancada 29/11):
 * o snapshot do começo da chamada saiu com o rosto no canto, pequeno e de lado, e foi essa foto que
 * foi para o reconhecimento facial. Agora a foto do cadastro só vale depois de passar por aqui:
 * Amazon Rekognition `DetectFaces` → veredito (`avaliarRosto`) → recorte centralizado no rosto.
 *
 * Nada daqui volta para a IA além do motivo: nem imagem, nem caixa, nem pose.
 */

/** Rosto só conta com confiança a partir disto (%). */
export const CONFIANCA_MIN = 90;
/** Outro rosto confiável com área (fração da imagem) a partir disto é "mais de um". */
export const AREA_MIN_OUTRO_ROSTO = 0.02;
/**
 * Calibração com 12 fotos reais do facial do Boa Vista (Rekognition, 29/11, confiança 98–99,9):
 * Brightness 20,3–85,7, Sharpness 9,9–32,2, BoundingBox.Width 0,157–0,195 e Top de -0,02 a 0,24
 * (cabeça encostada ou cortada no topo é comum). Os limites antigos (35 / 30 / 0,18) reprovavam
 * quase toda foto real ("escuro" três vezes na chamada 43).
 */
/** Largura mínima da caixa do rosto, em fração da largura da imagem. */
export const LARGURA_MIN_ROSTO = 0.12;
/**
 * Faixa central em que o centro do rosto tem de estar (frações da imagem). Em y só o limite de
 * baixo vale: no facial a cabeça fica no alto do quadro, e rosto cortado em cima não reprova.
 */
export const FAIXA_CENTRO_X: readonly [number, number] = [0.2, 0.8];
export const FAIXA_CENTRO_Y: readonly [number, number] = [0, 0.85];
/** Fração mínima da altura e da largura da caixa que tem de estar dentro da imagem (revisão I2: só o queixo não vale). */
export const FRACAO_VISIVEL_MIN = 0.8;
/** |Yaw| e |Pitch| máximos (graus). */
export const POSE_MAX_GRAUS = 25;
/** Quality.Brightness e Quality.Sharpness mínimos (0–100). */
export const BRILHO_MIN = 15;
export const NITIDEZ_MIN = 7;
/**
 * Recorte de foto escura (revisão I3): abaixo deste Quality.Brightness o recorte é clareado de leve
 * (modulate, fator 35/brilho limitado a CLAREAR_FATOR_MAX). Acima, a foto vai como está.
 */
export const CLAREAR_ABAIXO_DE = 35;
export const CLAREAR_FATOR_MAX = 1.4;
/** Recorte: caixa do rosto ampliada (pega cabelo e ombros) com o centro um pouco para baixo. */
export const RECORTE_ESCALA_LARGURA = 2.2;
export const RECORTE_ESCALA_ALTURA = 2.6;
export const RECORTE_DESLOCAMENTO_Y = 0.1;
export const LADO_MAX_RECORTE = 800;
export const QUALIDADE_RECORTE = 88;
/** Pasta do bucket das fotos aprovadas (dentro de interfone/: a retenção de 90 dias vale igual). */
export const PASTA_FOTO_ROSTO = 'interfone/rosto';
/**
 * D00 (12/12): padrão São Paulo. Era us-east-1 e nenhum arquivo de deploy fixa REKOGNITION_REGIAO —
 * um ambiente recriado sem a variável (ou que a perdesse no teto de 4096 do EB) mandava a imagem do
 * rosto aos EUA em silêncio, fora do que a política declara. Outra região só se declarada de propósito.
 */
export const REKOGNITION_REGIAO_PADRAO = 'sa-east-1';
/** Prazo do DetectFaces (o voz espera 12 s pelo tirar_foto inteiro: snapshot + isto + upload). */
export const PRAZO_REKOGNITION_MS = 6000;

export type MotivoRosto = 'sem_rosto' | 'mais_de_um' | 'rosto_pequeno' | 'fora_do_centro' | 'de_lado' | 'escuro' | 'borrado';

/** O que interessa do FaceDetail do Rekognition (BoundingBox em frações da imagem). */
export interface RostoDetectado {
  Confidence?: number;
  BoundingBox?: { Left?: number; Top?: number; Width?: number; Height?: number };
  Pose?: { Yaw?: number; Pitch?: number; Roll?: number };
  Quality?: { Brightness?: number; Sharpness?: number };
}

/** Caixa do rosto em pixels. */
export interface CaixaRosto {
  x: number;
  y: number;
  largura: number;
  altura: number;
}

export type VereditoRosto = { ok: true; caixa: CaixaRosto; brilho: number } | { ok: false; motivo: MotivoRosto };

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Caixa com os quatro números; null se faltar algum. */
function caixaFracao(r: RostoDetectado): { l: number; t: number; w: number; h: number } | null {
  const b = r?.BoundingBox;
  const l = num(b?.Left);
  const t = num(b?.Top);
  const w = num(b?.Width);
  const h = num(b?.Height);
  if (l == null || t == null || w == null || h == null || w <= 0 || h <= 0) return null;
  return { l, t, w, h };
}

type CaixaFracao = NonNullable<ReturnType<typeof caixaFracao>>;

/**
 * Rosto principal entre os achados (mesma regra para o veredito e para o recorte): só os confiáveis
 * (confiança ≥ CONFIANCA_MIN, caixa completa); mais de um com área ≥ AREA_MIN_OUTRO_ROSTO → 'mais_de_um';
 * senão o de maior área.
 */
function rostoPrincipal(
  faces: readonly RostoDetectado[] | null | undefined,
): { f: RostoDetectado; c: CaixaFracao } | 'sem_rosto' | 'mais_de_um' {
  const confiaveis = (Array.isArray(faces) ? faces : [])
    .filter((f) => (num(f?.Confidence) ?? 0) >= CONFIANCA_MIN)
    .map((f) => ({ f, c: caixaFracao(f) }))
    .filter((x): x is { f: RostoDetectado; c: CaixaFracao } => !!x.c);
  if (!confiaveis.length) return 'sem_rosto';
  if (confiaveis.filter((x) => x.c.w * x.c.h >= AREA_MIN_OUTRO_ROSTO).length > 1) return 'mais_de_um';
  return confiaveis.reduce((a, b) => (b.c.w * b.c.h > a.c.w * a.c.h ? b : a));
}

/**
 * Veredito sobre os rostos achados numa imagem `largura` × `altura`. Checa, nesta ordem: sem rosto
 * confiável, mais de um, pequeno, fora do centro, de lado, escuro, borrado. Avalia o maior rosto
 * confiável. Pose ou qualidade ausentes não aprovam.
 */
export function avaliarRosto(faces: readonly RostoDetectado[] | null | undefined, largura: number, altura: number): VereditoRosto {
  const principal = rostoPrincipal(faces);
  if (typeof principal === 'string') return { ok: false, motivo: principal };
  const { f, c } = principal;
  // Parte visível da caixa (o Rekognition devolve Top/Left negativos quando o rosto sai da imagem).
  const l = Math.max(0, c.l);
  const t = Math.max(0, c.t);
  const r = Math.min(1, c.l + c.w);
  const b = Math.min(1, c.t + c.h);
  // Revisão M3: o tamanho é o que está dentro da imagem.
  if (r - l < LARGURA_MIN_ROSTO) return { ok: false, motivo: 'rosto_pequeno' };
  // Revisão I2: rosto pouco cortado (Top -0,02) passa; só o queixo no quadro, não.
  const folga = 1e-9;
  if (b <= t || (b - t) / c.h < FRACAO_VISIVEL_MIN - folga || (r - l) / c.w < FRACAO_VISIVEL_MIN - folga) {
    return { ok: false, motivo: 'fora_do_centro' };
  }
  const cx = (l + r) / 2;
  const cy = (t + b) / 2;
  if (cx < FAIXA_CENTRO_X[0] || cx > FAIXA_CENTRO_X[1] || cy < FAIXA_CENTRO_Y[0] || cy > FAIXA_CENTRO_Y[1]) {
    return { ok: false, motivo: 'fora_do_centro' };
  }
  const yaw = num(f.Pose?.Yaw);
  const pitch = num(f.Pose?.Pitch);
  if (yaw == null || pitch == null || Math.abs(yaw) > POSE_MAX_GRAUS || Math.abs(pitch) > POSE_MAX_GRAUS) return { ok: false, motivo: 'de_lado' };
  const brilho = num(f.Quality?.Brightness);
  if (brilho == null || brilho < BRILHO_MIN) return { ok: false, motivo: 'escuro' };
  const nitidez = num(f.Quality?.Sharpness);
  if (nitidez == null || nitidez < NITIDEZ_MIN) return { ok: false, motivo: 'borrado' };

  return {
    ok: true,
    caixa: {
      x: Math.round(l * largura),
      y: Math.round(t * altura),
      largura: Math.max(1, Math.round((r - l) * largura)),
      altura: Math.max(1, Math.round((b - t) * altura)),
    },
    brilho,
  };
}

/**
 * Caixa do rosto guardada no cache `fotos_avaliacao` (Entrega A, 17/12): frações da imagem
 * endireitada pelo EXIF, já limitadas a [0, 1] (só a parte visível), e o Quality.Brightness.
 */
export interface RostoParaRecorte {
  esq: number;
  topo: number;
  larg: number;
  alt: number;
  brilho: number | null;
}

/** Fração com 6 casas (a coluna é FLOAT; evita 0,2000000000000001 de soma e subtração). */
const fracao6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * Caixa do rosto para o recorte da cópia que vai ao terminal. "Um rosto só" com os critérios do
 * `avaliarRosto` (confiança ≥ CONFIANCA_MIN; mais de um rosto com área ≥ AREA_MIN_OUTRO_ROSTO →
 * null). Pega o maior rosto e devolve a caixa mesmo com veredito ruim (pequeno, escuro, de lado):
 * o recorte ajuda justamente essas fotos.
 */
export function rostoParaRecorte(faces: readonly RostoDetectado[] | null | undefined): RostoParaRecorte | null {
  const principal = rostoPrincipal(faces);
  if (typeof principal === 'string') return null;
  const { f, c } = principal;
  // Parte visível: o que sai à esquerda/em cima (l, t negativos) e à direita/embaixo (> 1) é cortado.
  const esq = fracao6(Math.min(1, Math.max(0, c.l)));
  const topo = fracao6(Math.min(1, Math.max(0, c.t)));
  const larg = Math.min(fracao6(c.w - Math.max(0, -c.l) - Math.max(0, c.l + c.w - 1)), fracao6(1 - esq));
  const alt = Math.min(fracao6(c.h - Math.max(0, -c.t) - Math.max(0, c.t + c.h - 1)), fracao6(1 - topo));
  if (!(larg > 0) || !(alt > 0)) return null;
  return { esq, topo, larg, alt, brilho: num(f.Quality?.Brightness) };
}

/** Caixa em frações → pixels de uma imagem `largura` × `altura` (arredondados, lado mínimo 1). */
export function caixaDeFracao(r: RostoParaRecorte, largura: number, altura: number): CaixaRosto {
  return {
    x: Math.round(r.esq * largura),
    y: Math.round(r.topo * altura),
    largura: Math.max(1, Math.round(r.larg * largura)),
    altura: Math.max(1, Math.round(r.alt * altura)),
  };
}

/** Região do recorte (para o sharp.extract): a caixa ampliada, limitada às bordas da imagem. */
export function caixaDoRecorte(caixa: CaixaRosto, largura: number, altura: number): { left: number; top: number; width: number; height: number } {
  const w = Math.max(1, Math.min(largura, Math.round(caixa.largura * RECORTE_ESCALA_LARGURA)));
  const h = Math.max(1, Math.min(altura, Math.round(caixa.altura * RECORTE_ESCALA_ALTURA)));
  const cx = caixa.x + caixa.largura / 2;
  const cy = caixa.y + caixa.altura / 2 + caixa.altura * RECORTE_DESLOCAMENTO_Y;
  const limitar = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return {
    left: limitar(Math.round(cx - w / 2), largura - w),
    top: limitar(Math.round(cy - h / 2), altura - h),
    width: w,
    height: h,
  };
}

type Sharp = typeof import('sharp');
let sharpCarregado: Sharp | null | undefined;

/** sharp sob demanda (mesmo padrão do foto-terminal.util): sem a lib, a conferência falha fechada. */
async function carregarSharp(): Promise<Sharp | null> {
  if (sharpCarregado !== undefined) return sharpCarregado;
  try {
    const mod: any = await import('sharp');
    sharpCarregado = (mod.default ?? mod) as Sharp;
  } catch {
    sharpCarregado = null;
  }
  return sharpCarregado;
}

/** Fator do clareamento leve (1 = como está). */
export function fatorClarear(brilho: number | null | undefined): number {
  if (typeof brilho !== 'number' || !Number.isFinite(brilho) || brilho >= CLAREAR_ABAIXO_DE) return 1;
  return Math.min(CLAREAR_FATOR_MAX, CLAREAR_ABAIXO_DE / Math.max(brilho, 1));
}

/**
 * Recorte centralizado no rosto: JPEG (qualidade 88), lado maior ≤ 800 px, sem ampliar. A caixa é
 * a da imagem endireitada pelo EXIF (`.rotate()` antes do extract). Foto escura (Quality.Brightness
 * < 35) é clareada de leve (`fatorClarear`); as outras vão como estão (revisão I3).
 */
export async function recortarRosto(jpeg: Buffer, caixa: CaixaRosto, largura: number, altura: number, brilho?: number): Promise<Buffer> {
  const sharp = await carregarSharp();
  if (!sharp) throw new Error('sharp indisponível');
  let img = sharp(jpeg).rotate().extract(caixaDoRecorte(caixa, largura, altura));
  const fator = fatorClarear(brilho);
  if (fator > 1) img = img.modulate({ brightness: fator });
  return img
    .resize({ width: LADO_MAX_RECORTE, height: LADO_MAX_RECORTE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: QUALIDADE_RECORTE })
    .toBuffer();
}

/** Quem acha os rostos numa imagem (Rekognition em produção; falso nos testes). */
export interface DetectorRostos {
  detectar(jpeg: Buffer): Promise<RostoDetectado[]>;
}

/** `erro`: só o `name` da exceção (ex.: AccessDeniedException), para o log; nunca vai à IA. */
export type ResultadoConferencia = { ok: true; recorte: Buffer } | { ok: false; motivo: MotivoRosto | 'falhou'; erro?: string };

/** Nome curto do erro para o log (sem a mensagem, que pode trazer dado da requisição). */
function nomeDoErro(e: unknown): string {
  const n = (e as { name?: unknown })?.name;
  return typeof n === 'string' && n ? n.slice(0, 80) : 'Error';
}

/**
 * Confere a foto e devolve o recorte do rosto, ou o motivo. Nunca lança: imagem que não abre,
 * detector fora do ar, fora do prazo ou sem permissão → `falhou` (com o `name` do erro). A foto
 * girada pelo EXIF é endireitada antes de tudo: metadata, detector e recorte veem a mesma imagem.
 */
export async function conferirFoto(jpeg: Buffer, detector: DetectorRostos): Promise<ResultadoConferencia> {
  try {
    const sharp = await carregarSharp();
    if (!sharp) return { ok: false, motivo: 'falhou', erro: 'SharpIndisponivel' };
    const original = await sharp(jpeg).metadata();
    if ((original.orientation ?? 1) > 1) jpeg = await sharp(jpeg).rotate().jpeg({ quality: 95 }).toBuffer();
    const meta = await sharp(jpeg).metadata();
    const largura = meta.width ?? 0;
    const altura = meta.height ?? 0;
    if (!largura || !altura) return { ok: false, motivo: 'falhou' };
    const v = avaliarRosto(await detector.detectar(jpeg), largura, altura);
    if (!v.ok) return v;
    return { ok: true, recorte: await recortarRosto(jpeg, v.caixa, largura, altura, v.brilho) };
  } catch (e) {
    return { ok: false, motivo: 'falhou', erro: nomeDoErro(e) };
  }
}

/** Região do Rekognition (`REKOGNITION_REGIAO`, padrão sa-east-1). */
export function regiaoRekognition(): string {
  return (process.env['REKOGNITION_REGIAO'] ?? '').trim() || REKOGNITION_REGIAO_PADRAO;
}

type ClienteRekognition = {
  send(cmd: unknown, op?: { abortSignal?: AbortSignal }): Promise<{ FaceDetails?: RostoDetectado[] }>;
};

/** Opções do RekognitionClient: região e o prazo no próprio handler HTTP (conexão 2 s, resposta 6 s), sem nova tentativa. */
export function opcoesClienteRekognition() {
  return {
    region: regiaoRekognition(),
    // Role da conta Prestare, como o Bedrock, o SSM e o S3: a cadeia padrão do SDK lê
    // AWS_ACCESS_KEY_ID (de outra conta) antes do role da instância (revisão final I4).
    credentials: credenciaisContaPrestare(),
    requestHandler: { connectionTimeout: 2000, requestTimeout: PRAZO_REKOGNITION_MS },
    maxAttempts: 1,
  };
}

/**
 * `DetectFaces` com `Attributes: ['DEFAULT']` (BoundingBox, Pose, Quality, Confidence). Credencial
 * pela role da conta Prestare (credenciaisContaPrestare, sem a cadeia padrão). O SDK é carregado sob demanda: sem ele, `detectar` lança e a
 * conferência responde `falhou`. Prazo em três camadas: o requestTimeout do handler, o abortSignal
 * do send e uma corrida com o relógio (o teto vale mesmo se o SDK ignorar o sinal).
 */
export class DetectorRekognition implements DetectorRostos {
  private cliente: ClienteRekognition | null;

  constructor(
    cliente?: ClienteRekognition,
    private readonly prazoMs = PRAZO_REKOGNITION_MS,
  ) {
    this.cliente = cliente ?? null;
  }

  async detectar(jpeg: Buffer): Promise<RostoDetectado[]> {
    const sdk = await import('@aws-sdk/client-rekognition');
    this.cliente ??= new sdk.RekognitionClient(opcoesClienteRekognition()) as unknown as ClienteRekognition;
    const controle = new AbortController();
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const prazo = new Promise<never>((_, rejeitar) => {
      relogio = setTimeout(() => {
        controle.abort();
        rejeitar(Object.assign(new Error('Rekognition fora do prazo'), { name: 'PrazoRekognition' }));
      }, this.prazoMs);
    });
    try {
      const envio = this.cliente.send(new sdk.DetectFacesCommand({ Image: { Bytes: jpeg }, Attributes: ['DEFAULT'] }), {
        abortSignal: controle.signal,
      });
      const r = await Promise.race([envio, prazo]);
      return Array.isArray(r?.FaceDetails) ? r.FaceDetails : [];
    } finally {
      clearTimeout(relogio);
    }
  }
}

/**
 * Auditoria M1 (01/12): semelhança mínima (%) do `CompareFaces` para a foto nova de uma Pessoa que já
 * tem rosto ser tratada como "a mesma pessoa" e entrar no lugar da antiga.
 */
export const SEMELHANCA_MIN_MESMA_PESSOA = 90;

/** Quem compara dois rostos: a maior semelhança (0–100) do rosto de `origem` em `alvo`; 0 sem par. Pode lançar. */
export interface ComparadorRostos {
  semelhanca(origem: Buffer, alvo: Buffer): Promise<number>;
}

/**
 * O Rekognition só aceita JPEG e PNG; a foto do cadastro pode ser WebP (convite e app aceitam). WebP
 * vira JPEG (sem a lib, lança: "não deu para comparar"); o resto vai como está.
 */
async function paraJpegSeWebp(b: Buffer): Promise<Buffer> {
  const webp = b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
  if (!webp) return b;
  const sharp = await carregarSharp();
  if (!sharp) throw new Error('sharp indisponível');
  return sharp(b).rotate().jpeg({ quality: QUALIDADE_RECORTE }).toBuffer();
}

type ClienteCompareFaces = {
  send(cmd: unknown, op?: { abortSignal?: AbortSignal }): Promise<{ FaceMatches?: Array<{ Similarity?: number }> }>;
};

/**
 * `CompareFaces` do Rekognition (o mesmo cliente, região, credencial e prazo do DetectorRekognition).
 * Só devolve pares a partir de SEMELHANCA_MIN_MESMA_PESSOA; sem rosto numa das fotos o SDK lança
 * (InvalidParameterException) e quem chama trata como "não deu para comparar".
 */
export class ComparadorRekognition implements ComparadorRostos {
  private cliente: ClienteCompareFaces | null;

  constructor(
    cliente?: ClienteCompareFaces,
    private readonly prazoMs = PRAZO_REKOGNITION_MS,
  ) {
    this.cliente = cliente ?? null;
  }

  async semelhanca(origem: Buffer, alvo: Buffer): Promise<number> {
    [origem, alvo] = await Promise.all([paraJpegSeWebp(origem), paraJpegSeWebp(alvo)]);
    const sdk = await import('@aws-sdk/client-rekognition');
    this.cliente ??= new sdk.RekognitionClient(opcoesClienteRekognition()) as unknown as ClienteCompareFaces;
    const controle = new AbortController();
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const prazo = new Promise<never>((_, rejeitar) => {
      relogio = setTimeout(() => {
        controle.abort();
        rejeitar(Object.assign(new Error('Rekognition fora do prazo'), { name: 'PrazoRekognition' }));
      }, this.prazoMs);
    });
    try {
      const envio = this.cliente.send(
        new sdk.CompareFacesCommand({ SourceImage: { Bytes: origem }, TargetImage: { Bytes: alvo }, SimilarityThreshold: SEMELHANCA_MIN_MESMA_PESSOA }),
        { abortSignal: controle.signal },
      );
      const r = await Promise.race([envio, prazo]);
      const notas = (Array.isArray(r?.FaceMatches) ? r.FaceMatches : []).map((f) => num(f?.Similarity) ?? 0);
      return notas.length ? Math.max(...notas) : 0;
    } finally {
      clearTimeout(relogio);
    }
  }
}

/** O pedaço do StorageService que diz se a URL é do nosso bucket (e devolve a chave). */
export interface ChaveDoBucket {
  chaveDoArquivo(valor: unknown): string | null;
}

/**
 * A foto é uma aprovada pela conferência? (URL na pasta `interfone/rosto/`, que só o
 * InterfoneFotoService.fotoDoRosto grava.) É a marca persistida da "foto aprovada" da chamada.
 * Com o `storage`: exige também que a URL seja do NOSSO bucket e que a CHAVE comece na pasta.
 * Sem ele, confere só a forma da URL.
 */
export function ehFotoDeRosto(url: string | null | undefined, storage?: ChaveDoBucket | null): boolean {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
  if (storage) {
    const chave = storage.chaveDoArquivo(url);
    return typeof chave === 'string' && chave.split(/[?#]/)[0].startsWith(`${PASTA_FOTO_ROSTO}/`);
  }
  return url.split(/[?#]/)[0].includes(`/${PASTA_FOTO_ROSTO}/`);
}
