import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { executarComLock } from '../lock-distribuido';
import { StorageService } from './storage.service';

/**
 * C10 (12/12): ciclo de vida do ARQUIVO da foto (rosto e documento) no bucket.
 *
 * Excluir conta, morador, pessoa ou prestador, trocar a foto ou purgar o condomínio apagava só a
 * linha: o objeto ficava no bucket sem referência nenhuma, fora do alcance da retenção de 90 dias
 * (que só olha linhas que existem) e sem como ser achado depois — biometria (art. 11) guardada sem
 * prazo, contra o art. 16 e o art. 18 VI. Agora cada caminho de exclusão chama
 * `apagarFotosSemReferencia` depois do commit, e a varredura diária apaga o que sobrou (exclusão que
 * falhou, órfãos de antes desta correção).
 *
 * Regra que nunca muda: só apaga o arquivo que NENHUMA linha do banco ainda referencia. A mesma URL é
 * copiada entre tabelas (Pessoa → Visitantes, convite → Pessoa, pedido do interfone → Pessoa,
 * morador → conta), então apagar "a foto da linha que saiu" sem conferir derrubaria a foto de outra.
 */

/**
 * Toda coluna que pode guardar a URL (ou a chave) de um arquivo do bucket nas pastas de pessoas.
 * Coluna nova de foto entra aqui — senão a varredura pode apagar um arquivo que ela referencia.
 */
export const COLUNAS_COM_ARQUIVO: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['users', ['photo', 'profile_image']],
  ['condominios', ['photo']],
  ['moradores', ['foto_pessoa', 'foto_documento']],
  ['visitantes', ['foto_pessoa', 'foto_documento']],
  ['pessoas', ['foto_pessoa', 'foto_documento']],
  ['prestadores_servico', ['foto_pessoa', 'foto_documento']],
  ['convites_Visita', ['foto_url']],
  ['interfone_Chamadas', ['foto']],
  ['interfone_Pedidos', ['foto']],
  ['encomendas', ['foto_volume', 'retirado_foto']],
  ['deliveryEntregadores', ['foto']],
  ['deliveryPedidosPortao', ['foto']],
];

/** Pastas de fotos de pessoas (rosto e documento) que a varredura de órfãos percorre. */
export const PREFIXOS_VARREDURA_FOTOS: readonly string[] = [
  'moradores/',
  'visitantes/',
  'convites/',
  'interfone/',
  'prestadores/',
];

/** Conta excluída: foto do perfil (normalizarFoto grava em sindicos/) e rosto/documento dos cadastros de morador. */
export const PREFIXOS_FOTO_CONTA: readonly string[] = ['sindicos/', 'moradores/'];

/** Foto de prestador de serviço (PrestadoresService.resolveFoto). */
export const PREFIXOS_FOTO_PRESTADOR: readonly string[] = ['prestadores/'];

/** Arquivo mais novo que isto nunca é órfão: o upload acontece antes de a linha ser gravada. */
export const FOTO_ORFA_IDADE_MINIMA_MS = 7 * 24 * 3_600_000;

type PrismaArquivos = Record<string, any>;

/**
 * Alguma linha ainda aponta para esta chave? Busca pela CHAVE (contém), não pela URL: a mesma chave
 * pode estar gravada com outro host do bucket ou com a assinatura. Modelo ausente no cliente do banco
 * lança — quem chama trata como "na dúvida, mantém".
 */
export async function arquivoAindaReferenciado(prisma: PrismaArquivos, chave: string): Promise<boolean> {
  const contagens = await Promise.all(
    COLUNAS_COM_ARQUIVO.map(([modelo, campos]) => {
      const m = prisma?.[modelo];
      if (!m || typeof m.count !== 'function') throw new Error(`modelo ${modelo} indisponível para conferir referências`);
      return m.count({ where: { OR: campos.map((c) => ({ [c]: { contains: chave } })) } }) as Promise<number>;
    }),
  );
  return contagens.some((n) => Number(n) > 0);
}

export interface ResultadoApagarFotos {
  apagadas: number;
  mantidas: number;
  falhas: number;
}

/**
 * Best-effort, DEPOIS do commit de quem excluiu ou trocou a foto: apaga cada arquivo que ficou sem
 * referência, só dentro de `prefixos` (a pasta do dono, ver PREFIXOS_FOTO_*). Nunca lança. O que
 * falhar aqui é apagado pela varredura diária (VarreduraFotosOrfasService), que acha o órfão sozinha.
 */
export async function apagarFotosSemReferencia(
  prisma: PrismaArquivos,
  storage: Pick<StorageService, 'enabled' | 'chaveDoArquivo' | 'deleteUrl'> | null | undefined,
  urls: ReadonlyArray<string | null | undefined>,
  prefixos: readonly string[],
  logger?: Pick<Logger, 'warn'>,
): Promise<ResultadoApagarFotos> {
  const r: ResultadoApagarFotos = { apagadas: 0, mantidas: 0, falhas: 0 };
  if (!storage?.enabled || !prisma) return r;
  const vistas = new Set<string>();
  for (const url of urls) {
    if (typeof url !== 'string' || !url.trim()) continue;
    const chave = storage.chaveDoArquivo(url)?.split(/[?#]/)[0];
    // Data URL, outro host, chave crua: nada a apagar no nosso bucket por aqui.
    if (!chave || vistas.has(chave)) continue;
    vistas.add(chave);
    if (!(prefixos ?? []).some((p) => chave.startsWith(p))) continue;
    try {
      if (await arquivoAindaReferenciado(prisma, chave)) {
        r.mantidas++;
        continue;
      }
      if (await storage.deleteUrl(url, prefixos)) r.apagadas++;
      else r.falhas++;
    } catch (e: any) {
      r.falhas++;
      logger?.warn(`Foto sem referência não apagada agora (fica para a varredura): ${e?.message ?? e}`);
    }
  }
  return r;
}

/** As fotos de antes que não ficaram em nenhuma coluna depois da troca (as que podem ter virado órfãs). */
export function fotosSubstituidas(
  antes: ReadonlyArray<string | null | undefined>,
  depois: ReadonlyArray<string | null | undefined>,
): string[] {
  const ficam = new Set(depois.filter((u): u is string => typeof u === 'string' && !!u));
  return [...new Set(antes.filter((u): u is string => typeof u === 'string' && !!u && !ficam.has(u)))];
}

/** Extrai as chaves das pastas varridas de um valor gravado (URL canônica, assinada, outro host ou chave crua). */
function chavesNoValor(valor: string, prefixo: string, storage: Pick<StorageService, 'chaveDoArquivo'>): string[] {
  const out: string[] = [];
  const k = storage.chaveDoArquivo(valor);
  if (k) out.push(k.split(/[?#]/)[0]);
  // Conservador: qualquer trecho "<prefixo>..." dentro do valor conta como referência.
  let i = valor.indexOf(prefixo);
  while (i >= 0) {
    const resto = valor.slice(i).split(/[?#"'\s,;]/)[0];
    try {
      out.push(decodeURIComponent(resto));
    } catch {
      out.push(resto);
    }
    i = valor.indexOf(prefixo, i + prefixo.length);
  }
  return out;
}

const DIA_MS = 24 * 3_600_000;
const VERIFICA_MS = 3_600_000;

/**
 * Rede de segurança do C10: uma vez por dia no cluster (lock), lista as pastas de fotos de pessoas
 * e apaga, em lote, o objeto com mais de 7 dias que nenhuma linha referencia. É o único jeito de
 * limpar os órfãos que já existem (a chave deles não está mais no banco) e é a retentativa das
 * exclusões que falharam na hora. Precisa de s3:ListBucket no role da instância; sem ela, registra
 * e não apaga nada.
 */
@Injectable()
export class VarreduraFotosOrfasService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VarreduraFotosOrfasService.name);
  private intervalo?: ReturnType<typeof setInterval>;
  /** Públicos para os testes. */
  agora: () => number = () => Date.now();
  lote = 200;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test' || process.env['FOTOS_ORFAS_VARREDURA'] === 'off') return;
    this.intervalo = setInterval(
      () =>
        void executarComLock(this.prisma, 'storage:fotos-orfas', async () => {
          await this.varrer();
        }, { intervaloMinimoMs: DIA_MS }),
      VERIFICA_MS,
    );
    this.intervalo.unref?.();
  }

  onModuleDestroy() {
    if (this.intervalo) clearInterval(this.intervalo);
  }

  /** Chaves (das pastas varridas) que alguma linha referencia hoje. */
  private async chavesReferenciadas(prefixo: string): Promise<Set<string>> {
    const set = new Set<string>();
    const storage = this.storage!;
    for (const [modelo, campos] of COLUNAS_COM_ARQUIVO) {
      const m = (this.prisma as any)[modelo];
      if (!m?.findMany) throw new Error(`modelo ${modelo} indisponível`);
      for (const campo of campos) {
        const linhas: Array<Record<string, string | null>> = await m.findMany({
          where: { [campo]: { contains: prefixo } },
          select: { [campo]: true },
        });
        for (const l of linhas) {
          const v = l?.[campo];
          if (typeof v === 'string') for (const k of chavesNoValor(v, prefixo, storage)) set.add(k);
        }
      }
    }
    return set;
  }

  async varrer(): Promise<{ listados: number; apagados: number }> {
    const r = { listados: 0, apagados: 0 };
    const storage = this.storage;
    if (!storage?.enabled) return r;
    const limite = this.agora() - FOTO_ORFA_IDADE_MINIMA_MS;
    try {
      for (const prefixo of PREFIXOS_VARREDURA_FOTOS) {
        if (r.apagados >= this.lote) break;
        const referenciadas = await this.chavesReferenciadas(prefixo);
        let token: string | undefined;
        do {
          const pagina = await storage.listarObjetos(prefixo, token);
          for (const o of pagina.objetos) {
            r.listados++;
            if (r.apagados >= this.lote) break;
            if (!o.modificado || o.modificado.getTime() > limite) continue;
            if (referenciadas.has(o.chave)) continue;
            // Releitura: uma linha nova pode ter passado a apontar para ele depois do mapa acima.
            if (await arquivoAindaReferenciado(this.prisma as any, o.chave)) continue;
            if (await storage.apagarChave(o.chave, PREFIXOS_VARREDURA_FOTOS)) r.apagados++;
          }
          token = r.apagados >= this.lote ? undefined : pagina.proximo;
        } while (token);
      }
    } catch (e: any) {
      this.logger.warn(`Varredura de fotos órfãs interrompida: ${e?.name ?? ''} ${e?.message ?? e}`);
    }
    if (r.apagados > 0) this.logger.log(`Varredura de fotos órfãs: ${r.apagados} arquivo(s) sem referência apagado(s).`);
    return r;
  }
}
