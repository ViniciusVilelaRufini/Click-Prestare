import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { hojeBrasilia } from '../common/hora-brasilia.util';
import {
  conferirFoto,
  DetectorRekognition,
  DetectorRostos,
  MotivoRosto,
  PRAZO_REKOGNITION_MS,
  RostoDetectado,
  RostoParaRecorte,
  rostoParaRecorte,
} from '../interfone/foto-rosto';

export type VereditoFoto =
  | { estado: 'boa' }
  | { estado: 'ruim'; motivo: MotivoRosto }
  | { estado: 'sem_foto' }
  | { estado: 'nao_verificado'; motivo: string };

/** O que a IA pode dizer sobre o motivo (nunca a imagem). */
export const TEXTO_MOTIVO_FOTO: Record<MotivoRosto, string> = {
  sem_rosto: 'não aparece um rosto na foto',
  mais_de_um: 'aparece mais de uma pessoa na foto',
  rosto_pequeno: 'o rosto está pequeno demais',
  fora_do_centro: 'o rosto está fora do centro ou cortado',
  de_lado: 'o rosto está de lado',
  escuro: 'a foto está escura',
  borrado: 'a foto está borrada',
};

/** Texto para quem está tirando a foto na hora (console), com o que fazer. */
export const DICA_FOTO_NA_HORA: Record<MotivoRosto | 'boa' | 'nao_verificado', string> = {
  sem_rosto: 'Não aparece um rosto na foto: enquadre o rosto e tire de novo.',
  mais_de_um: 'Aparece mais de uma pessoa: deixe só a pessoa na foto e tire de novo.',
  rosto_pequeno: 'O rosto está pequeno: peça para chegar mais perto da câmera e tire de novo.',
  fora_do_centro: 'O rosto está cortado ou fora do centro: centralize e tire de novo.',
  de_lado: 'Rosto de lado: peça para olhar para a câmera e tire de novo.',
  escuro: 'A foto está escura: melhore a luz e tire de novo.',
  borrado: 'A foto está borrada: peça para ficar parado e tire de novo.',
  boa: 'Foto boa para o reconhecimento facial.',
  nao_verificado: 'Não deu para conferir a foto agora; pode salvar assim mesmo.',
};

/**
 * Quem pediu a avaliação: a ficha (porteiro/IA), a conferência na hora do console, a varredura noturna ou a foto
 * nova salva no cadastro (Entrega A: só esta marca `recortar` no cache).
 */
export type OrigemAvaliacao = 'ficha' | 'na_hora' | 'varredura' | 'salvar';
export interface OpcoesAvaliacao { origem?: OrigemAvaliacao; idCondominio?: number }
/**
 * Entrega C (17/12): imagens mandadas à coleção de rostos (IndexFaces, SearchFacesByImage, CompareFaces), contadas
 * no placar por origem. ListFaces, DeleteFaces e Create/DeleteCollection não são imagem e ficam fora.
 */
export type OrigemColecao = 'indexar' | 'buscar' | 'comparar';
/** `hash`: sha256 dos bytes (chave do cache); `doCache`: veio do cache, sem chamar o Rekognition. */
export type VereditoAvaliado = VereditoFoto & { hash?: string; doCache?: boolean };

function inteiroDoEnv(nome: string, padrao: number): number {
  const n = Number((process.env[nome] ?? '').trim());
  return Number.isInteger(n) && n >= 0 && (process.env[nome] ?? '').trim() !== '' ? n : padrao;
}

/**
 * Tetos do Rekognition em imagens (R3; ~US$ 0,001 cada), lidos do env a cada uso:
 * global por dia (todas as origens), conferência na hora por condomínio por dia, varredura global por noite,
 * foto salva no cadastro por condomínio por dia e coleção de rostos (Entrega C) global por dia.
 */
export const TETOS_REKOGNITION: {
  readonly dia: number;
  readonly naHoraPorCondominio: number;
  readonly varreduraDia: number;
  readonly salvarPorCondominio: number;
  readonly aoVivoPorCondominio: number;
  readonly aoVivoDia: number;
  readonly colecaoDia: number;
} = {
  get dia() { return inteiroDoEnv('REKOGNITION_TETO_DIA', 3000); },
  get naHoraPorCondominio() { return inteiroDoEnv('REKOGNITION_TETO_NA_HORA', 300); },
  get varreduraDia() { return inteiroDoEnv('REKOGNITION_TETO_VARREDURA', 1500); },
  get salvarPorCondominio() { return inteiroDoEnv('REKOGNITION_TETO_SALVAR', 300); },
  get aoVivoPorCondominio() { return inteiroDoEnv('REKOGNITION_TETO_AO_VIVO', 500); },
  get aoVivoDia() { return inteiroDoEnv('REKOGNITION_TETO_AO_VIVO_DIA', 3000); },
  get colecaoDia() { return inteiroDoEnv('REKOGNITION_TETO_COLECAO', 1000); },
};

const ORIGENS = new Set<string>(['ficha', 'na_hora', 'varredura', 'salvar']);
/** Origens da coleção de rostos (Entrega C). */
const ORIGENS_COLECAO = new Set<string>(['indexar', 'buscar', 'comparar']);
/** Origens que o placar mostra: as da avaliação e as da coleção. */
const ORIGENS_USO = new Set<string>([...ORIGENS, ...ORIGENS_COLECAO]);
const TEXTO_LIMITE = 'limite de conferências do dia atingido; tente amanhã';
const DIA_MS = 86_400_000;
/** As chaves de teto só valem no dia; 2 dias de folga para o fuso. */
const TTL_TETO_MS = 2 * DIA_MS;
/** Contadores de uso para o placar. */
const TTL_USO_MS = 100 * DIA_MS;
const PREFIXO_USO = 'rekognition:uso:';

/** Dia de Brasília (AAAA-MM-DD) do instante. */
const diaBrasilia = (d: Date = new Date()): string => hojeBrasilia(d).toISOString().slice(0, 10);

const MAX_BYTES = 8 * 1024 * 1024;
const MOTIVOS = new Set<string>(Object.keys(TEXTO_MOTIVO_FOTO));

/** Avalia a foto do cadastro (Rekognition) com cache por hash dos bytes. Nunca lança. */
@Injectable()
export class FotoQualidadeService {
  private readonly logger = new Logger(FotoQualidadeService.name);
  /** Injetável (testes); padrão criado sob demanda. */
  detector: DetectorRostos | null = null;
  /** Tetos e contadores do Rekognition entre instâncias (injetável nos testes). */
  estado: Pick<EstadoCompartilhado, 'incrementarSeAbaixo' | 'decrementar' | 'somar' | 'listarPorPrefixo' | 'obter'>;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly storage?: StorageService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  /**
   * Bytes da foto (data URL ou arquivo do storage) em JPEG, para o Rekognition (Entrega C: coleção e comparação).
   * Vazio, ilegível, grande demais ou que não é imagem → null. Nunca lança.
   */
  async lerJpeg(urlOuDataUrl: string): Promise<Buffer | null> {
    try {
      const valor = (urlOuDataUrl ?? '').trim();
      if (!valor) return null;
      const bruto = await this.bytesDe(valor);
      if (!bruto || !bruto.length) return null;
      return await this.paraJpeg(bruto);
    } catch (e) {
      this.logger.warn(`foto não lida: ${(e as Error)?.name ?? 'Error'}`);
      return null;
    }
  }

  private async bytesDe(valor: string): Promise<Buffer | null> {
    const m = /^data:[^;,]*(;base64)?,(.*)$/s.exec(valor);
    if (m) {
      const b = m[1] ? Buffer.from(m[2], 'base64') : Buffer.from(decodeURIComponent(m[2]), 'binary');
      return b.length <= MAX_BYTES ? b : null;
    }
    return (await this.storage?.lerArquivoBytes(valor, MAX_BYTES)) ?? null;
  }

  private async paraJpeg(b: Buffer): Promise<Buffer> {
    const jpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (jpeg) return b;
    const mod: any = await import('sharp');
    const sharp = mod.default ?? mod;
    return sharp(b).rotate().jpeg({ quality: 92 }).toBuffer();
  }

  /**
   * Cache por hash dos bytes → (só no cache miss) tetos do dia → Rekognition. O teto é contado antes de chamar;
   * estourado vira `nao_verificado`, nunca "foto boa". Sem opções = origem 'ficha' (só obedece ao teto global).
   *
   * Entrega A (17/12): a avaliação grava no cache a caixa do rosto (`rostoParaRecorte`, mesmo com veredito ruim),
   * o brilho e `caixa_lida = 1`. A origem `salvar` também marca `recortar = 1`; com cache já lido pelo código novo
   * (`caixa_lida = 1`) ela só marca, sem detector; com linha antiga (sem caixa) conta como miss.
   */
  async avaliar(urlOuDataUrl: string | null | undefined, opcoes: OpcoesAvaliacao = {}): Promise<VereditoAvaliado> {
    const valor = (urlOuDataUrl ?? '').trim();
    if (!valor) return { estado: 'sem_foto' };
    const origem: OrigemAvaliacao = opcoes.origem && ORIGENS.has(opcoes.origem) ? opcoes.origem : 'ficha';
    // `salvar` com linha antiga no cache (sem a caixa): se não der para chamar o Rekognition (teto, falha, prazo),
    // o veredito do cache continua valendo — só fica sem a caixa do recorte.
    let vereditoAntigo: VereditoAvaliado | null = null;
    try {
      const bruto = await this.bytesDe(valor);
      if (!bruto || !bruto.length) return { estado: 'nao_verificado', motivo: 'não consegui abrir a foto' };
      const hash = createHash('sha256').update(bruto).digest('hex');

      const cache = await this.prisma.fotos_Avaliacao.findUnique({ where: { hash } }).catch(() => null);
      const doCache: VereditoAvaliado | null = !cache
        ? null
        : cache.ok === 1
          ? { estado: 'boa', hash, doCache: true }
          : cache.motivo && MOTIVOS.has(cache.motivo)
            ? { estado: 'ruim', motivo: cache.motivo as MotivoRosto, hash, doCache: true }
            : null;
      if (doCache) {
        if (origem !== 'salvar') return doCache;
        if (cache?.caixa_lida === 1) {
          await this.prisma.fotos_Avaliacao
            .update({ where: { hash }, data: { recortar: 1 } })
            .catch((e: unknown) => this.logger.warn(`recorte da foto não marcado: ${(e as Error)?.message ?? e}`));
          return doCache;
        }
        // Linha antiga (sem a caixa do rosto): a foto salva precisa da caixa; segue como miss.
        vereditoAntigo = doCache;
      }

      const dia = diaBrasilia();
      if (!(await this.reservarTeto(dia, origem, opcoes.idCondominio))) {
        return vereditoAntigo ?? { estado: 'nao_verificado', motivo: TEXTO_LIMITE, hash, doCache: false };
      }

      const jpeg = await this.paraJpeg(bruto);
      const real = this.detector ?? (this.detector = new DetectorRekognition());
      let chamou = false;
      let faces: RostoDetectado[] | null = null;
      const detector: DetectorRostos = {
        detectar: async (img) => {
          chamou = true;
          faces = await real.detectar(img);
          return faces;
        },
      };
      let relogio: ReturnType<typeof setTimeout> | undefined;
      const prazo = new Promise<never>((_, rej) => {
        relogio = setTimeout(() => rej(new Error('prazo')), PRAZO_REKOGNITION_MS);
      });
      let r;
      try {
        r = await Promise.race([conferirFoto(jpeg, detector), prazo]);
      } finally {
        clearTimeout(relogio);
        // Chamada feita (com ou sem sucesso) = custo: conta para o placar. Falha ao contar não muda o veredito.
        if (chamou) {
          await this.estado
            .somar(`${PREFIXO_USO}${dia}:${origem}`, 1, TTL_USO_MS)
            .catch((e: unknown) => this.logger.warn(`uso do Rekognition não contado: ${(e as Error)?.message ?? e}`));
        }
      }
      if (!r.ok && r.motivo === 'falhou') {
        return vereditoAntigo ?? { estado: 'nao_verificado', motivo: 'a conferência da foto falhou', hash, doCache: false };
      }

      const motivo = r.ok ? null : r.motivo;
      const rosto = rostoParaRecorte(faces);
      // Caixa do rosto (frações da imagem endireitada) e brilho; nulos = não há um rosto só.
      const caixa = {
        rosto_esq: rosto?.esq ?? null,
        rosto_topo: rosto?.topo ?? null,
        rosto_larg: rosto?.larg ?? null,
        rosto_alt: rosto?.alt ?? null,
        brilho: rosto?.brilho ?? null,
        caixa_lida: 1,
      };
      // Só a foto salva marca o recorte; as outras origens nem tocam na marca (não desfazem a de quem salvou).
      const marca = origem === 'salvar' ? { recortar: 1 } : {};
      await this.prisma.fotos_Avaliacao
        .upsert({
          where: { hash },
          create: { hash, ok: r.ok ? 1 : 0, motivo, avaliada_em: new Date(), ...caixa, ...marca },
          update: { ok: r.ok ? 1 : 0, motivo, avaliada_em: new Date(), ...caixa, ...marca },
        })
        .catch((e: unknown) => this.logger.warn(`cache da foto não gravado: ${(e as Error)?.message ?? e}`));
      return r.ok
        ? { estado: 'boa', hash, doCache: false }
        : { estado: 'ruim', motivo: r.motivo as MotivoRosto, hash, doCache: false };
    } catch (e) {
      this.logger.warn(`avaliação da foto falhou: ${(e as Error)?.name ?? 'Error'}`);
      return vereditoAntigo ?? { estado: 'nao_verificado', motivo: 'não consegui avaliar a foto agora' };
    }
  }

  /**
   * Reserva uma imagem nos tetos (R3), nesta ordem: teto da origem (na hora e foto salva por condomínio; varredura
   * global da noite) e o global do dia. Se o global recusar, devolve a reserva da origem. false = não chamar o detector.
   */
  private async reservarTeto(dia: string, origem: OrigemAvaliacao, idCondominio?: number): Promise<boolean> {
    let chaveOrigem: string | null = null;
    let limiteOrigem = 0;
    if (origem === 'na_hora') {
      chaveOrigem = `rekognition:teto:${dia}:na_hora:${Number(idCondominio) || 0}`;
      limiteOrigem = TETOS_REKOGNITION.naHoraPorCondominio;
    } else if (origem === 'varredura') {
      chaveOrigem = `rekognition:teto:${dia}:varredura`;
      limiteOrigem = TETOS_REKOGNITION.varreduraDia;
    } else if (origem === 'salvar') {
      chaveOrigem = `rekognition:teto:${dia}:salvar:${Number(idCondominio) || 0}`;
      limiteOrigem = TETOS_REKOGNITION.salvarPorCondominio;
    }
    if (chaveOrigem && !(await this.estado.incrementarSeAbaixo(chaveOrigem, limiteOrigem, TTL_TETO_MS))) return false;
    if (await this.estado.incrementarSeAbaixo(`rekognition:teto:${dia}`, TETOS_REKOGNITION.dia, TTL_TETO_MS)) return true;
    if (chaveOrigem) {
      await this.estado
        .decrementar(chaveOrigem)
        .catch((e: unknown) => this.logger.warn(`teto da origem não devolvido: ${(e as Error)?.message ?? e}`));
    }
    return false;
  }

  /**
   * Coleção de rostos (Entrega C): reserva `imagens` no teto `colecao` do dia e, para cada uma, no global do dia.
   * Tudo ou nada: se faltar espaço em qualquer um, devolve o que já reservou nesta chamada e responde false.
   * Nunca lança (erro = false, sem chamar a Amazon).
   */
  async reservarColecao(imagens: number): Promise<boolean> {
    const n = Math.floor(Number(imagens) || 0);
    if (n <= 0) return true;
    const dia = diaBrasilia();
    const chaveColecao = `rekognition:teto:${dia}:colecao`;
    const chaveGlobal = `rekognition:teto:${dia}`;
    const feitas: string[] = [];
    let ok = true;
    try {
      for (let i = 0; i < n && ok; i++) {
        if (!(await this.estado.incrementarSeAbaixo(chaveColecao, TETOS_REKOGNITION.colecaoDia, TTL_TETO_MS))) {
          ok = false;
          break;
        }
        feitas.push(chaveColecao);
        if (!(await this.estado.incrementarSeAbaixo(chaveGlobal, TETOS_REKOGNITION.dia, TTL_TETO_MS))) {
          ok = false;
          break;
        }
        feitas.push(chaveGlobal);
      }
    } catch (e) {
      this.logger.warn(`teto da coleção ilegível: ${(e as Error)?.name ?? 'Error'}`);
      ok = false;
    }
    if (ok) return true;
    for (const chave of feitas) {
      await this.estado
        .decrementar(chave)
        .catch((e: unknown) => this.logger.warn(`teto da coleção não devolvido: ${(e as Error)?.name ?? 'Error'}`));
    }
    return false;
  }

  /**
   * Monitoramento (22/12): uma busca ao vivo, em contadores próprios. Não encosta no global do dia: a câmera não pode
   * gastar o que é da conferência das fotos do cadastro. Nunca lança (erro = false, sem chamar a Amazon).
   */
  async reservarAoVivo(idCondominio: number): Promise<boolean> {
    const dia = diaBrasilia();
    const doCondominio = `rekognition:teto:${dia}:ao_vivo:${Number(idCondominio) || 0}`;
    try {
      if (!(await this.estado.incrementarSeAbaixo(doCondominio, TETOS_REKOGNITION.aoVivoPorCondominio, TTL_TETO_MS))) return false;
      if (await this.estado.incrementarSeAbaixo(`rekognition:teto:${dia}:ao_vivo`, TETOS_REKOGNITION.aoVivoDia, TTL_TETO_MS)) return true;
      await this.estado.decrementar(doCondominio);
    } catch (e) {
      this.logger.warn(`teto ao vivo ilegível: ${(e as Error)?.name ?? 'Error'}`);
    }
    return false;
  }

  /**
   * m3 (revisão final da Entrega C): ainda cabem `imagens` no teto `colecao` e no global do dia? Só lê os contadores
   * (não reserva): quem confere sai cedo, sem ler a foto no storage nem converter, depois do teto. A reserva continua
   * sendo quem decide. Nunca lança (erro = true).
   */
  async temTetoColecao(imagens: number): Promise<boolean> {
    const n = Math.max(1, Math.floor(Number(imagens) || 0));
    const dia = diaBrasilia();
    try {
      const [colecao, global] = await Promise.all([
        this.estado.obter<number>(`rekognition:teto:${dia}:colecao`),
        this.estado.obter<number>(`rekognition:teto:${dia}`),
      ]);
      const usado = (e: { valor: number } | null) => Number(e?.valor) || 0;
      return usado(colecao) + n <= TETOS_REKOGNITION.colecaoDia && usado(global) + n <= TETOS_REKOGNITION.dia;
    } catch (e) {
      this.logger.warn(`teto da coleção ilegível: ${(e as Error)?.name ?? 'Error'}`);
      return true;
    }
  }

  /** Conta `imagens` mandadas à coleção (placar) em `rekognition:uso:<dia>:<origem>`. Falha não lança. */
  async contarUso(origem: OrigemColecao, imagens: number): Promise<void> {
    const n = Math.floor(Number(imagens) || 0);
    if (n <= 0 || !ORIGENS_COLECAO.has(origem)) return;
    await this.estado
      .somar(`${PREFIXO_USO}${diaBrasilia()}:${origem}`, n, TTL_USO_MS)
      .catch((e: unknown) => this.logger.warn(`uso do Rekognition não contado: ${(e as Error)?.message ?? e}`));
  }

  /**
   * Caixa do rosto guardada no cache para recortar a cópia que vai ao terminal (Entrega A). Só devolve com
   * `recortar = 1`, `caixa_lida = 1` e caixa presente. Só lê o cache: nunca chama o detector e nunca lança.
   */
  async recorteDoCache(bytes: Buffer): Promise<RostoParaRecorte | null> {
    try {
      if (!Buffer.isBuffer(bytes) || !bytes.length) return null;
      const hash = createHash('sha256').update(bytes).digest('hex');
      const c = await this.prisma.fotos_Avaliacao.findUnique({ where: { hash } });
      if (!c || c.recortar !== 1 || c.caixa_lida !== 1 || c.rosto_larg == null) return null;
      if (c.rosto_esq == null || c.rosto_topo == null || c.rosto_alt == null) return null;
      return { esq: c.rosto_esq, topo: c.rosto_topo, larg: c.rosto_larg, alt: c.rosto_alt, brilho: c.brilho ?? null };
    } catch (e) {
      this.logger.warn(`caixa do rosto ilegível no cache: ${(e as Error)?.message ?? e}`);
      return null;
    }
  }

  /**
   * Imagens mandadas ao Rekognition por dia e origem nos últimos `dias` (contando hoje, dia de Brasília), para o
   * placar. Só leitura; erro vira lista vazia.
   */
  async usoPorDia(dias: number): Promise<Array<{ dia: string; origem: OrigemAvaliacao | OrigemColecao; imagens: number }>> {
    const n = Math.max(1, Math.min(100, Math.floor(Number(dias) || 1)));
    const hoje = hojeBrasilia();
    const desde = new Date(hoje.getTime() - (n - 1) * DIA_MS).toISOString().slice(0, 10);
    try {
      const linhas = await this.estado.listarPorPrefixo<number>(PREFIXO_USO);
      const saida: Array<{ dia: string; origem: OrigemAvaliacao | OrigemColecao; imagens: number }> = [];
      for (const l of linhas) {
        const m = /^rekognition:uso:(\d{4}-\d{2}-\d{2}):([a-z_]+)$/.exec(l.chave);
        if (!m || !ORIGENS_USO.has(m[2]) || m[1] < desde) continue;
        const imagens = Number(l.valor) || 0;
        if (imagens > 0) saida.push({ dia: m[1], origem: m[2] as OrigemAvaliacao | OrigemColecao, imagens });
      }
      return saida.sort((a, b) => a.dia.localeCompare(b.dia) || a.origem.localeCompare(b.origem));
    } catch (e) {
      this.logger.warn(`uso do Rekognition ilegível: ${(e as Error)?.message ?? e}`);
      return [];
    }
  }
}
