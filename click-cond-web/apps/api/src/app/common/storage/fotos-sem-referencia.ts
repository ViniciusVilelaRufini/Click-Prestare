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
 *
 * Conferido em 12/12 contra o schema inteiro e contra todo `uploadDataUrl`/`PutObject` da API. Quem
 * grava em cada pasta varrida (PREFIXOS_VARREDURA_FOTOS), e onde a URL vai parar:
 *  - `moradores/`: MoradoresService.resolveFoto e o cadastro de morador do app (mobile-auth) →
 *    Moradores.foto_pessoa/foto_documento (a mesma URL também pode estar em Users.photo/profile_image).
 *  - `visitantes/` (e `visitantes/registro`): VisitantesService e o cadastro do interfone
 *    (subirFoto) → Visitantes, Pessoas; a mesma URL segue para Convites_Visita e Interfone_Pedidos.
 *  - `convites/`: ConvitesService → Convites_Visita.foto_url, copiada para Pessoas/Visitantes.
 *  - `interfone/` (e `interfone/rosto`): InterfoneFotoService → Interfone_Chamadas.foto,
 *    Interfone_Pedidos.foto; pode ser copiada para Pessoas.foto_pessoa.
 *  - `prestadores/`: PrestadoresService.resolveFoto → Prestadores_servico.foto_pessoa/foto_documento.
 * Fora de propósito (não seguram arquivo): AuditLog/Auditoria.detalhes guardam a URL da foto
 * substituída só como registro (C10 apaga essa foto de propósito); Cards_Ao_Vivo.conteudo_json vive
 * até 24 h depois do fim do card, menos que a idade mínima de 7 dias; Agente_Comandos vive minutos.
 * As pastas de outros módulos (areas-sociais/, atas/, assembleias/, documentos, encomendas/,
 * financeiro/, ocorrencias/, delivery-portao/, funcionarios/, sindicos/, condominios/, whatsapp/)
 * NÃO são varridas: as colunas delas (anexos em texto livre, links) não estão todas aqui.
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

/**
 * Trava de sanidade (12/12): mais que esta fração dos objetos de uma pasta como candidatos a órfão
 * aborta a passada. Em operação normal os órfãos são as exclusões que falharam na hora (poucos); uma
 * proporção alta quer dizer que o banco deste processo não é o dono do bucket.
 */
export const FOTO_ORFA_FRACAO_MAXIMA = 0.2;

/**
 * 12/12 (revisão da integração): as travas por pasta só valem a partir deste número de objetos (e o
 * mesmo vale para a soma de todas as pastas). Antes uma pasta pequena — prestadores/ com 1 órfão em 3,
 * ou com todos os prestadores excluídos e nenhuma referência — abortava a passada inteira todo dia, e
 * a limpeza das outras pastas nunca acontecia. Abaixo disso valem o lote e a releitura da referência.
 */
export const FOTO_ORFA_MINIMO_PARA_TRAVA = 50;

/**
 * Liberação explícita e temporária da trava de fração (12/12): FOTOS_ORFAS_FRACAO_MAXIMA (SSM
 * /prestare/api/FOTOS_ORFAS_FRACAO_MAXIMA vira env no boot), entre 0 e 1, para a limpeza inicial do
 * estoque de órfãos de antes do C10 depois de conferir o ensaio. Acima de 1 vira 1; vazio, zero,
 * negativo ou inválido volta ao padrão. Não mexe na trava de "nenhuma referência" (banco errado).
 */
export function fracaoMaximaFotosOrfas(env: NodeJS.ProcessEnv = process.env): number {
  const bruto = (env['FOTOS_ORFAS_FRACAO_MAXIMA'] ?? '').trim();
  const n = bruto ? Number(bruto.replace(',', '.')) : NaN;
  if (!Number.isFinite(n) || n <= 0) return FOTO_ORFA_FRACAO_MAXIMA;
  return Math.min(n, 1);
}

export type ModoVarreduraFotosOrfas = 'desligada' | 'on' | 'ensaio';

/**
 * A varredura só liga com FOTOS_ORFAS_VARREDURA=on (12/12, opt-in). Antes ligava sozinha em qualquer
 * processo fora de teste: a API local (o .env aponta para o RDS de produção com o bucket de dev) varria
 * um bucket que não é o do banco e ainda gastava a trava diária `storage:fotos-orfas` no RDS, fazendo a
 * de produção pular o dia. O SSM vira env no boot (carregarSegredosSsm), então
 * /prestare/api/FOTOS_ORFAS_VARREDURA=on também liga. `ensaio` (12/12) faz a passada só contar, por
 * pasta, sem apagar nem registrar nome de arquivo — para conferir antes de ligar de verdade.
 */
export function modoVarreduraFotosOrfas(env: NodeJS.ProcessEnv = process.env): ModoVarreduraFotosOrfas {
  const v = (env['FOTOS_ORFAS_VARREDURA'] ?? '').trim().toLowerCase();
  if (v === 'on') return 'on';
  if (v === 'ensaio') return 'ensaio';
  return 'desligada';
}

export function varreduraFotosOrfasLigada(env: NodeJS.ProcessEnv = process.env): boolean {
  return modoVarreduraFotosOrfas(env) === 'on';
}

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
  fracaoMaxima = fracaoMaximaFotosOrfas();
  /** FOTOS_ORFAS_VARREDURA=ensaio: só conta por pasta e registra; nunca apaga. */
  ensaio = false;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  onModuleInit() {
    const modo = modoVarreduraFotosOrfas();
    if (modo === 'desligada') return;
    this.ensaio = modo === 'ensaio';
    // Trava separada no ensaio: passar de `ensaio` para `on` não espera um dia pela trava diária.
    const trava = this.ensaio ? 'storage:fotos-orfas:ensaio' : 'storage:fotos-orfas';
    this.logger.log(
      `Varredura de fotos órfãs agendada (${modo}, trava de fração ${Math.round(this.fracaoMaxima * 100)}%).`,
    );
    this.intervalo = setInterval(
      () =>
        void executarComLock(this.prisma, trava, async () => {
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
          // Só as chaves desta pasta: uma referência a outra pasta não conta para a trava de "nenhuma referência".
          if (typeof v === 'string') for (const k of chavesNoValor(v, prefixo, storage)) if (k.startsWith(prefixo)) set.add(k);
        }
      }
    }
    return set;
  }

  /** Motivo para abortar, se a contagem parecer de banco errado; abaixo do mínimo de objetos, nunca. */
  private motivoTrava(rotulo: string, listados: number, referenciadas: number, candidatos: number): string | undefined {
    if (!candidatos || listados < FOTO_ORFA_MINIMO_PARA_TRAVA) return undefined;
    if (referenciadas === 0) return `${rotulo}: ${listados} objeto(s) e nenhuma referência no banco`;
    if (candidatos > listados * this.fracaoMaxima) {
      return `${rotulo}: ${candidatos} de ${listados} objeto(s) sem referência (acima de ${Math.round(this.fracaoMaxima * 100)}%)`;
    }
    return undefined;
  }

  /**
   * Duas fases: primeiro lista TODAS as pastas e confere as travas de sanidade; só depois apaga.
   * Se uma pasta qualquer parecer errada, a passada inteira é abortada sem apagar nada — o defeito
   * (banco de outro ambiente, coluna faltando no mapa) quase nunca fica restrito a uma pasta. As travas
   * por pasta só valem a partir de FOTO_ORFA_MINIMO_PARA_TRAVA objetos; a soma das pastas passa pelas
   * mesmas travas, para várias pastas pequenas de um banco errado não escaparem juntas. No ensaio, só
   * registra a contagem por pasta (sem nome de arquivo) e não apaga nada.
   */
  async varrer(): Promise<{ listados: number; apagados: number; abortada?: string; ensaio?: string[] }> {
    const r: { listados: number; apagados: number; abortada?: string; ensaio?: string[] } = { listados: 0, apagados: 0 };
    const storage = this.storage;
    if (!storage?.enabled) return r;
    const limite = this.agora() - FOTO_ORFA_IDADE_MINIMA_MS;
    const resumo: string[] = [];
    try {
      const candidatos: string[] = [];
      let referenciadasTotal = 0;
      for (const prefixo of PREFIXOS_VARREDURA_FOTOS) {
        const referenciadas = await this.chavesReferenciadas(prefixo);
        referenciadasTotal += referenciadas.size;
        let listadosNaPasta = 0;
        const daPasta: string[] = [];
        let token: string | undefined;
        do {
          const pagina = await storage.listarObjetos(prefixo, token);
          for (const o of pagina.objetos) {
            listadosNaPasta++;
            if (!o.modificado || o.modificado.getTime() > limite) continue;
            if (referenciadas.has(o.chave)) continue;
            daPasta.push(o.chave);
          }
          token = pagina.proximo;
        } while (token);
        r.listados += listadosNaPasta;
        const motivo = this.motivoTrava(prefixo, listadosNaPasta, referenciadas.size, daPasta.length);
        if (this.ensaio) {
          resumo.push(
            `${prefixo}: ${listadosNaPasta} objeto(s), ${referenciadas.size} referência(s), ${daPasta.length} candidato(s)` +
              (motivo ? ` — a trava abortaria (${motivo})` : ''),
          );
        } else if (motivo) {
          r.abortada = motivo;
          break;
        }
        candidatos.push(...daPasta);
      }
      const motivoTotal = r.abortada
        ? undefined
        : this.motivoTrava('todas as pastas', r.listados, referenciadasTotal, candidatos.length);
      if (this.ensaio) {
        if (motivoTotal) resumo.push(`total: a trava abortaria (${motivoTotal})`);
        r.ensaio = resumo;
        this.logger.log(
          `Varredura de fotos órfãs em ENSAIO, nada apagado (trava de fração ${Math.round(this.fracaoMaxima * 100)}%): ${resumo.join('; ')}`,
        );
        return r;
      }
      if (motivoTotal) r.abortada = motivoTotal;
      if (r.abortada) {
        this.logger.error(
          `Varredura de fotos órfãs abortada, nada apagado — ${r.abortada}. O banco deste processo pode não ser o dono do bucket; confira com FOTOS_ORFAS_VARREDURA=ensaio antes de liberar (FOTOS_ORFAS_FRACAO_MAXIMA).`,
        );
        return r;
      }
      for (const chave of candidatos) {
        if (r.apagados >= this.lote) break;
        // Releitura: uma linha nova pode ter passado a apontar para ele depois do mapa acima.
        if (await arquivoAindaReferenciado(this.prisma as any, chave)) continue;
        if (await storage.apagarChave(chave, PREFIXOS_VARREDURA_FOTOS)) r.apagados++;
      }
    } catch (e: any) {
      this.logger.warn(`Varredura de fotos órfãs interrompida: ${e?.name ?? ''} ${e?.message ?? e}`);
    }
    if (r.apagados > 0) this.logger.log(`Varredura de fotos órfãs: ${r.apagados} arquivo(s) sem referência apagado(s).`);
    return r;
  }
}
