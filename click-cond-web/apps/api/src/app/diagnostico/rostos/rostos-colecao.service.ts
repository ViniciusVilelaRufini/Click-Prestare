import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { FacialService } from '../../facial/facial.service';
import { StorageService } from '../../common/storage/storage.service';
import { executarComLock } from '../../common/lock-distribuido';
import { EstadoCompartilhado } from '../../common/estado-compartilhado';
import { ehFotoSoDeRegistro } from '../../common/foto-registro.util';
import { lerBiometriaAutorizada } from '../../consentimentos/consentimentos.service';
import { ConsentimentosTerceirosService } from '../../consentimentos/consentimentos-terceiros.service';
import { ComparadorRostos, ehFotoDeRosto, SEMELHANCA_MIN_MESMA_PESSOA } from '../../interfone/foto-rosto';
import { FotoQualidadeService } from '../foto-qualidade.service';
import { refFoto } from '../envios.service';
import { comPrazo } from '../com-prazo';
import { baseDoMorador } from '../base-morador';
import {
  AchadoBusca,
  ClienteColecao,
  ColecaoRekognition,
  ComparadorColecao,
  condominioDaColecao,
  idExterno,
  LIMIAR_DUPLICADO,
  lerIdExterno,
  nomeColecao,
  regiaoColecaoOk,
  TipoPessoaColecao,
} from './colecao-rekognition';
import { ladoAmazonLiberadoComAviso } from './ambiente-colecao';
import { CadastroRosto, chavePar, lerCadastros, saoMesmaPessoa } from './vinculo-cadastros';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { pessoasMigrationEnabled } from '../../common/pessoas-migration.util';
import { PREFIXOS_VARREDURA_FOTOS, apagarFotosSemReferencia } from '../../common/storage/fotos-sem-referencia';
import { usuarioTemVinculoEmOutroCondominio } from '../../common/vinculos-usuario.util';
import type { QuemAge } from '../diagnostico.tipos';

/** `fora` = condomínio inativo ou com a varredura desligada (ou tipo que nunca entra, como funcionário). */
export type ResultadoColecao = 'indexada' | 'igual' | 'removida' | 'fora' | 'nao_verificada' | 'teto' | 'sem_rosto' | 'falhou';

/** O cadastro de uma ponta do achado, sem o documento (o `doc` só serve à comparação e nunca sai do serviço). */
export type CadastroDoAchado = Omit<CadastroRosto, 'doc'>;

/** Achado aberto que ainda vale agora. No trocado, `b` é `null` (a outra ponta é o pedido do interfone). */
export interface AchadoValido {
  id: number;
  tipo: 'duplicado' | 'trocado';
  a: CadastroDoAchado;
  b: CadastroDoAchado | null;
  semelhanca: number;
  criadoEm: Date;
}

/** Espera antes de conferir depois de um evento do facial (contra a corrida com quem chamou o sync/unsync). */
export const ATRASO_CONFERIR_MS = 5_000;

const PRAZO_CONSULTA_MS = 4_000;
const MIN = 60_000;
const ESPERA_BOOT_MS = 10 * MIN;
const PERIODO_MS = 10 * MIN;
const DURACAO_LOCK_MS = 9 * MIN;
/** Quantos pedidos recentes da pessoa são olhados atrás de uma foto aprovada. */
const PEDIDOS_OLHADOS = 20;
const HORA = 60 * MIN;
const DIA_MS = 24 * HORA;
/** Coleções soltas (condomínio inexistente ou inativo): conferidas uma vez por dia no cluster. */
const VERIFICA_SOLTAS_MS = HORA;
/**
 * I1 (revisão T4-5): a mesma foto (`tipo:id:ref`) que não tem rosto ou que a Amazon recusou não é mandada de novo
 * por alguns dias; foto ilegível no storage (que pode ser passageira e não gasta teto) espera algumas horas.
 */
const MEMORIA_SEM_ROSTO_MS = 3 * DIA_MS;
const MEMORIA_LEITURA_MS = 6 * HORA;
/** M10: comparação do trocado que falhou (fora "sem rosto") não se repete para a mesma foto e o mesmo pedido. */
const MEMORIA_ERRO_TROCADO_MS = DIA_MS;
/** Erros da Amazon que dizem respeito à imagem (tentar de novo com a mesma foto não adianta). */
const ERROS_DA_IMAGEM = new Set(['InvalidImageFormatException', 'ImageTooLargeException', 'InvalidParameterException']);

/**
 * I2 (revisão final): conferências da coleção ao mesmo tempo nesta instância (S3 + sharp + Rekognition). Uma carga
 * em massa (terminal novo, religar a varredura) não dispara centenas de chamadas juntas: as outras esperam na fila.
 */
export const MAX_CONFERENCIAS_SIMULTANEAS = 3;

/** Semáforo simples (FIFO): quem passa do limite espera a vez; ninguém é descartado. */
class Semaforo {
  private livres: number;
  private readonly fila: Array<() => void> = [];

  constructor(limite: number) {
    this.livres = limite;
  }

  async rodar<T>(fn: () => Promise<T>): Promise<T> {
    if (this.livres > 0) this.livres--;
    else await new Promise<void>((entrar) => this.fila.push(entrar));
    try {
      return await fn();
    } finally {
      const proximo = this.fila.shift();
      // A vaga passa direto para o próximo da fila (sem devolver ao contador).
      if (proximo) proximo();
      else this.livres++;
    }
  }
}

/** O que a memória de falha guarda para a foto. */
type FalhaGuardada = 'sem_rosto' | 'falhou';

/** 17/12 ("tirar a foto" do cadastro duplicado): textos de recusa. */
export const TEXTO_AVISO_RESOLVIDO = 'Esse aviso já foi resolvido ou mudou; peça o diagnóstico de novo.';
export const TEXTO_FOTO_MUDOU = 'A foto desse cadastro mudou depois do aviso; peça o diagnóstico de novo.';
const TEXTO_SEM_CAMINHO = 'Não dá para tirar a foto desse cadastro por aqui; chame um atendente.';
export const TEXTO_JA_RESOLVENDO = 'Esse aviso já está sendo resolvido.';
/** M1 (20/12): aviso reservado por um "tirar a foto" em andamento (cabe no VARCHAR(10) da coluna; sem SQL). */
const ESTADO_RESOLVENDO = 'resolvendo';
/**
 * N1 (20/12): a reserva vence. Se a API cair entre a reserva e a escrita da foto, o aviso ficaria `resolvendo` (e
 * escondido) para sempre; passado isto desde o `atualizado_em` da reserva, ele conta como aberto de novo (aparece,
 * pode ser descartado e pode ser reservado outra vez). Folga larga: o fluxo depois da reserva dura no máximo ~20 s
 * de sync mais a remoção na Amazon.
 */
export const RESERVA_VENCE_MS = 5 * 60_000;

/** `where` do aviso que conta como aberto: `aberto`, ou `resolvendo` com a reserva vencida. */
function estadoAberto(agora: number = Date.now()) {
  return {
    OR: [{ estado: 'aberto' }, { estado: ESTADO_RESOLVENDO, atualizado_em: { lt: new Date(agora - RESERVA_VENCE_MS) } }],
  };
}
/**
 * Quanto o "tirar a foto" espera o sync do facial (que tira o rosto dos terminais). Passou disso, a resposta sai
 * como "algum facial não respondeu" e o sync segue sozinho (o pendente fica para o tickSyncRetry).
 */
export const PRAZO_TIRAR_DOS_FACIAIS_MS = 20_000;

/** Tabela e módulo da auditoria de cada tipo de cadastro da coleção. */
const CADASTRO_DO_TIPO: Record<TipoPessoaColecao, { tabela: string; modulo: string }> = {
  morador: { tabela: 'moradores', modulo: 'moradores' },
  pessoa: { tabela: 'pessoas', modulo: 'visitantes' },
  prestador: { tabela: 'prestadores_servico', modulo: 'prestadores' },
  visitante: { tabela: 'visitantes', modulo: 'visitantes' },
};

/**
 * 17/12: tipos em que dá para tirar só a foto com segurança. O visitante da tabela antiga só sem a migração de
 * Pessoas: com ela ligada, o `syncVisitante` lê o id como Visitas.id (outra pessoa) e não tiraria o rosto certo.
 */
export function podeTirarFoto(tipo: string, prisma?: unknown): boolean {
  if (tipo === 'visitante') return !pessoasMigrationEnabled(prisma);
  return tipo === 'morador' || tipo === 'pessoa' || tipo === 'prestador';
}

const TIPOS = new Set<string>(['morador', 'pessoa', 'prestador', 'visitante']);
const nomeDoErro = (e: unknown): string => String((e as { name?: unknown })?.name || 'Error');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const serveDeRosto = (f: unknown): f is string => typeof f === 'string' && !!f.trim() && !ehFotoSoDeRegistro(f);
const semDoc = ({ doc: _doc, ...resto }: CadastroRosto): CadastroDoAchado => resto;

type Elegibilidade =
  | { estado: 'sumiu' }
  | { estado: 'fora'; idCondominio: number }
  | { estado: 'nao'; idCondominio: number }
  | { estado: 'falhou'; idCondominio: number }
  | { estado: 'sim'; idCondominio: number; foto: string };

interface Vinculo {
  id: number;
  id_condominio: number;
  face_id: string;
  ref: string;
  comparado_pedido_id: number | null;
}

interface Ponta {
  tipo: string;
  id: number;
  ref: string | null;
}

/** Outro cadastro que a busca achou, com a maior semelhança dele. */
type PontaAchada = Ponta & { semelhanca: number };

/**
 * Entrega C (17/12): coleção de rostos por condomínio. Confere a pessoa (elegível → busca ANTES de indexar, para
 * não achar a si mesma; não elegível → remove), registra os achados "duplicado" e "trocado" (só aviso: nada é
 * bloqueado nem juntado), apaga a coleção e reconcilia. Nunca loga imagem, FaceId nem documento; do erro da Amazon,
 * só o `name`. Remoção que falha na Amazon fica `apagar = 1` e o `tickPendentes` refaz.
 */
@Injectable()
export class RostosColecaoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RostosColecaoService.name);
  /** Injetáveis nos testes. */
  cliente: ClienteColecao = new ColecaoRekognition();
  comparador: ComparadorRostos = new ComparadorColecao();
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  /** Conferências agendadas pelo `aoMudar` (uma por pessoa: eventos no atraso se juntam). */
  private readonly agendadas = new Map<string, ReturnType<typeof setTimeout>>();
  /** Conferências e remoções em voo: a da mesma pessoa espera a anterior (nesta instância). */
  private readonly emVoo = new Map<string, Promise<unknown>>();
  /** Memória das fotos que falharam (I1, M10), compartilhada entre as instâncias. */
  private readonly memoria: EstadoCompartilhado;
  /** I2: limite de conferências ao mesmo tempo nesta instância. */
  private readonly semaforo = new Semaforo(MAX_CONFERENCIAS_SIMULTANEAS);
  /** T6 Minor 3: quem quer saber que um aviso foi tirado (o painel Saúde limpa o cache do condomínio). */
  private readonly ouvintesDescarte: Array<(idCondominio: number) => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly fotos: FotoQualidadeService,
    private readonly terceiros: ConsentimentosTerceirosService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly facial?: FacialService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {
    this.memoria = new EstadoCompartilhado(prisma as any);
  }

  private get db(): any {
    return this.prisma as any;
  }

  onModuleInit(): void {
    // Um ponto de entrada: os sync/unsync do facial avisam e a coleção relê a verdade no banco (sem ciclo de módulos).
    this.facial?.aoMudarPessoa((e) => this.aoMudar(e));
    const rodar = () =>
      void executarComLock(this.prisma, 'rostos:pendentes', async () => {
        await this.tickPendentes();
      }, { duracaoMaximaMs: DURACAO_LOCK_MS });
    const boot = setTimeout(rodar, ESPERA_BOOT_MS);
    boot.unref?.();
    const ciclo = setInterval(rodar, PERIODO_MS);
    ciclo.unref?.();
    // M5: coleções de condomínio inexistente ou inativo saem da Amazon (uma vez por dia no cluster).
    const soltas = setInterval(
      () =>
        void executarComLock(this.prisma, 'rostos:colecoes-soltas', async () => {
          await this.tickColecoesSoltas();
        }, { intervaloMinimoMs: DIA_MS, duracaoMaximaMs: DURACAO_LOCK_MS }),
      VERIFICA_SOLTAS_MS,
    );
    soltas.unref?.();
    this.timers.push(boot, ciclo, soltas);
  }

  onModuleDestroy(): void {
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers = [];
    for (const t of this.agendadas.values()) clearTimeout(t);
    this.agendadas.clear();
  }

  /**
   * Evento do facial (sync/unsync). Nunca lança. Exclusão remove na hora (sem ler o cadastro, que pode já ter
   * sumido); o resto confere daqui a ATRASO_CONFERIR_MS, juntando os eventos da mesma pessoa.
   */
  aoMudar(e: { tipo: TipoPessoaColecao; id: number; excluido?: boolean }): void {
    try {
      const tipo = e?.tipo;
      const id = Number(e?.id);
      if (!TIPOS.has(tipo) || !Number.isSafeInteger(id) || id <= 0) return;
      if (e.excluido) {
        void Promise.resolve()
          .then(() => this.remover(tipo, id))
          .catch((err) => this.logger.warn(`Coleção: remoção de ${tipo} ${id} falhou (${nomeDoErro(err)}).`));
        return;
      }
      const chave = idExterno(tipo, id);
      if (this.agendadas.has(chave)) return;
      const t = setTimeout(() => {
        this.agendadas.delete(chave);
        void Promise.resolve()
          .then(() => this.conferirPessoa(tipo, id))
          .catch((err) => this.logger.warn(`Coleção: conferência de ${tipo} ${id} falhou (${nomeDoErro(err)}).`));
      }, ATRASO_CONFERIR_MS);
      t.unref?.();
      this.agendadas.set(chave, t);
    } catch (err) {
      this.logger.warn(`Coleção: evento ignorado (${nomeDoErro(err)}).`);
    }
  }

  /**
   * Confere a pessoa contra a verdade do banco. Nunca lança. A da mesma pessoa espera a anterior; no máximo
   * MAX_CONFERENCIAS_SIMULTANEAS rodam ao mesmo tempo (I2), as outras esperam a vez.
   */
  conferirPessoa(tipo: TipoPessoaColecao, id: number): Promise<ResultadoColecao> {
    return this.naFila(tipo, id, () => this.semaforo.rodar(() => this.conferirAgora(tipo, id)));
  }

  /** T6 Minor 3: inscreve quem quer saber que um aviso foi tirado (recebe o condomínio). Erro do ouvinte é ignorado. */
  aoDescartarAchado(fn: (idCondominio: number) => void): void {
    this.ouvintesDescarte.push(fn);
  }

  /**
   * Fila por pessoa (nesta instância): conferência e remoção da mesma pessoa nunca correm juntas (M1). Uma falha da
   * anterior não trava a seguinte; quem chamou recebe a própria falha.
   */
  private naFila<T>(tipo: string, id: number, fn: () => Promise<T>): Promise<T> {
    const chave = `${tipo}:${id}`;
    const anterior = this.emVoo.get(chave) ?? Promise.resolve();
    const atual = anterior.catch(() => undefined).then(fn);
    this.emVoo.set(chave, atual);
    const limpar = () => {
      if (this.emVoo.get(chave) === atual) this.emVoo.delete(chave);
    };
    atual.then(limpar, limpar);
    return atual;
  }

  private chaveFalha(tipo: string, id: number, ref: string): string {
    return `rostos:falha:${tipo}:${id}:${ref}`;
  }

  /** O que já falhou com esta foto (null = nada guardado ou memória ilegível). Nunca lança. */
  private async falhaGuardada(tipo: string, id: number, ref: string): Promise<FalhaGuardada | null> {
    try {
      const e = await this.memoria.obter<FalhaGuardada>(this.chaveFalha(tipo, id, ref));
      return e?.valor === 'sem_rosto' || e?.valor === 'falhou' ? e.valor : null;
    } catch {
      return null;
    }
  }

  private async guardarFalha(tipo: string, id: number, ref: string, valor: FalhaGuardada, ttlMs: number): Promise<void> {
    try {
      await this.memoria.definir(this.chaveFalha(tipo, id, ref), valor, ttlMs);
    } catch (e) {
      this.logger.warn(`Coleção: falha de ${tipo} ${id} não guardada (${nomeDoErro(e)}).`);
    }
  }

  private async conferirAgora(tipo: TipoPessoaColecao, id: number): Promise<ResultadoColecao> {
    if (!TIPOS.has(tipo) || !Number.isSafeInteger(id) || id <= 0) return 'fora';
    // C1/I4: fora de produção a coleção fica parada (nada lido, reservado, indexado nem apagado).
    if (!ladoAmazonLiberadoComAviso()) return 'falhou';
    try {
      const el = await this.elegibilidade(tipo, id, new Date());
      if (el.estado === 'sumiu') {
        await this.removerAgora(tipo, id);
        return 'removida';
      }
      if (el.estado === 'fora') return 'fora';
      if (el.estado === 'falhou') return 'nao_verificada';
      if (el.estado === 'nao') {
        await this.removerAgora(tipo, id, el.idCondominio);
        return 'removida';
      }
      const { idCondominio, foto } = el;
      const ref = refFoto(foto);
      const atual: Vinculo[] = await this.db.rostos_Colecao.findMany({
        where: { id_condominio: idCondominio, pessoa_tipo: tipo, pessoa_id: id, apagar: 0 },
        select: { id: true, id_condominio: true, face_id: true, ref: true, comparado_pedido_id: true },
      });
      const igual = atual.find((v) => v.ref === ref);
      if (igual) {
        if (tipo === 'pessoa') await this.conferirTrocado(idCondominio, id, foto, igual, null);
        return 'igual';
      }

      // I1: a mesma foto que já não tinha rosto (ou que não deu para ler) não volta para a Amazon nem gasta teto.
      const guardada = await this.falhaGuardada(tipo, id, ref);
      if (guardada) {
        if (guardada === 'sem_rosto' && atual.length) await this.removerAgora(tipo, id, idCondominio);
        return guardada;
      }
      // A: região mal configurada não lê a foto nem gasta teto (a Amazon recusaria depois).
      if (!regiaoColecaoOk()) {
        this.logger.warn(`Coleção: ${tipo} ${id} não conferido (RegiaoRekognitionProibida).`);
        return 'falhou';
      }
      // m3: teto do dia já cheio (só a leitura do contador) → nem lê a foto no storage nem converte.
      if (!(await this.fotos.temTetoColecao(2))) return 'teto';
      // I1: ler antes de reservar: foto ausente ou ilegível não gasta teto.
      const jpeg = await this.fotos.lerJpeg(foto);
      if (!jpeg) {
        await this.guardarFalha(tipo, id, ref, 'falhou', MEMORIA_LEITURA_MS);
        return 'falhou';
      }
      if (!(await this.fotos.reservarColecao(2))) return 'teto';
      const nome = nomeColecao(idCondominio);
      const eu = { tipo, id };

      let outros: PontaAchada[];
      let faceId: string | null;
      try {
        await this.cliente.garantirColecao(nome);
        const achados = await this.cliente.buscar(nome, jpeg);
        await this.fotos.contarUso('buscar', 1);
        // Lê quem a busca achou ANTES de indexar: erro do banco aqui não deixa rosto novo sem vínculo.
        outros = await this.outrosDaBusca(idCondominio, eu, achados);
        faceId = await this.cliente.indexar(nome, jpeg, idExterno(tipo, id));
        await this.fotos.contarUso('indexar', 1);
      } catch (e) {
        this.logger.warn(`Coleção: ${tipo} ${id} não conferido no condomínio ${idCondominio} (${nomeDoErro(e)}).`);
        // A Amazon recusou a imagem: tentar de novo com a mesma foto não adianta.
        if (ERROS_DA_IMAGEM.has(nomeDoErro(e))) await this.guardarFalha(tipo, id, ref, 'falhou', MEMORIA_SEM_ROSTO_MS);
        return 'falhou';
      }
      if (!faceId) {
        await this.guardarFalha(tipo, id, ref, 'sem_rosto', MEMORIA_SEM_ROSTO_MS);
        await this.removerAgora(tipo, id, idCondominio);
        return 'sem_rosto';
      }

      const novo: Vinculo = await this.db.rostos_Colecao.create({
        data: { id_condominio: idCondominio, pessoa_tipo: tipo, pessoa_id: id, face_id: faceId, ref, indexado_em: new Date(), apagar: 0 },
        select: { id: true, id_condominio: true, face_id: true, ref: true, comparado_pedido_id: true },
      });
      await this.apagarLinhas(idCondominio, atual);
      try {
        await this.registrarDuplicados(idCondominio, { tipo, id, ref }, outros);
      } catch (e) {
        // M2: sem os achados gravados, o vínculo novo não pode ficar "igual" (o par só voltaria com foto nova).
        // Marcado apagar = 1: o tick tira da Amazon e a próxima conferência refaz a busca.
        await this.db.rostos_Colecao
          .updateMany({ where: { id: novo.id, id_condominio: idCondominio }, data: { apagar: 1 } })
          .catch(() => undefined);
        throw e;
      }
      if (tipo === 'pessoa') await this.conferirTrocado(idCondominio, id, foto, novo, jpeg);
      return 'indexada';
    } catch (e) {
      this.logger.warn(`Coleção: ${tipo} ${id} falhou (${nomeDoErro(e)}).`);
      return 'falhou';
    }
  }

  /**
   * Quem entra na coleção (Global Constraints): cadastro vigente, foto que serve de rosto, base de consentimento e
   * condomínio ativo com a varredura ligada e facial ativo (I1b). A consulta de base (e das visitas) tem prazo de 4 s:
   * falhou → nada muda.
   */
  private async elegibilidade(tipo: TipoPessoaColecao, id: number, agora: Date): Promise<Elegibilidade> {
    const linha = await this.lerLinha(tipo, id);
    if (!linha) return { estado: 'sumiu' };
    const idCondominio = Number(linha.id_condominio);
    const cond = await this.db.condominios.findFirst({ where: { id: idCondominio }, select: { ativo: true, saude_varredura: true } });
    if (!cond || Number(cond.ativo) !== 1 || Number(cond.saude_varredura) !== 1) return { estado: 'fora', idCondominio };
    // I1b: só entra quem tem a reconciliação noturna, que só roda em condomínio com facial ativo (o mesmo filtro do
    // `escolher` da varredura). Sem facial → 'nao' (remove), para nenhum rosto ficar na Amazon sem quem o tire.
    const faciais = await this.db.facial_Devices.count({ where: { id_condominio: idCondominio, ativo: 1, tipo: 'facial' } });
    if (!faciais) return { estado: 'nao', idCondominio };
    if (!serveDeRosto(linha.foto_pessoa)) return { estado: 'nao', idCondominio };
    // M4: a tabela Moradores também guarda funcionário (o facial o trata como funcionário); funcionário nunca entra.
    if (tipo === 'morador' && String(linha.tipo ?? '').trim().toLowerCase() === 'funcionario') return { estado: 'nao', idCondominio };

    const vigente = (() => {
      const termino: Date | null = linha.data_hora_termino ?? null;
      switch (tipo) {
        case 'morador':
          return true;
        case 'pessoa':
          return Number(linha.bloqueado) === 0;
        case 'prestador':
          return Number(linha.bloqueado) === 0 && (termino == null || termino >= agora);
        case 'visitante':
          return Number(linha.bloqueado) === 0 && termino != null && termino >= agora && linha.data_saida == null;
      }
    })();
    if (!vigente) return { estado: 'nao', idCondominio };

    const r = await comPrazo(() => this.baseEVisita(tipo, linha, idCondominio, agora), PRAZO_CONSULTA_MS);
    if (!r.ok) return { estado: 'falhou', idCondominio };
    return r.valor ? { estado: 'sim', idCondominio, foto: linha.foto_pessoa } : { estado: 'nao', idCondominio };
  }

  /** Este cadastro pode ser reconhecido agora? Relê o banco: o índice da Amazon pode estar atrasado. Dúvida = não. */
  async podeSerReconhecida(tipo: TipoPessoaColecao, id: number, idCondominio: number): Promise<boolean> {
    try {
      const e = await this.elegibilidade(tipo, id, new Date());
      return e.estado === 'sim' && e.idCondominio === idCondominio;
    } catch {
      return false;
    }
  }

  private lerLinha(tipo: TipoPessoaColecao, id: number): Promise<any> {
    switch (tipo) {
      case 'morador':
        return this.db.moradores.findFirst({
          where: { id },
          select: {
            id: true, id_condominio: true, id_user: true, tipo: true, foto_pessoa: true, data_nascimento: true, extra2: true, face_sync_error: true,
          },
        });
      case 'pessoa':
        return this.db.pessoas.findFirst({
          where: { id },
          select: { id: true, id_condominio: true, foto_pessoa: true, tipo_pessoa: true, doc_identificacao: true, bloqueado: true },
        });
      case 'prestador':
        return this.db.prestadores_servico.findFirst({
          where: { id },
          select: { id: true, id_condominio: true, foto_pessoa: true, bloqueado: true, data_hora_termino: true },
        });
      case 'visitante':
        return this.db.visitantes.findFirst({
          where: { id },
          select: {
            id: true, id_condominio: true, foto_pessoa: true, bloqueado: true, data_hora_termino: true, data_saida: true,
            is_prestador: true, doc_identificacao: true,
          },
        });
    }
  }

  /** Base de consentimento (a mesma da varredura) e, na Pessoa, uma visita vigente. */
  private async baseEVisita(tipo: TipoPessoaColecao, linha: any, idCondominio: number, agora: Date): Promise<boolean> {
    if (tipo === 'morador') {
      const autorizados = await lerBiometriaAutorizada(this.prisma, [linha.id_user]);
      return baseDoMorador(linha, autorizados.get(Number(linha.id_user)) === true);
    }
    if (tipo === 'pessoa') {
      const visitas = await this.db.visitas.count({
        where: {
          id_pessoa: linha.id, id_condominio: idCondominio, bloqueado: 0, data_saida: null,
          OR: [{ data_hora_termino: null }, { data_hora_termino: { gte: agora } }],
        },
      });
      if (!visitas) return false;
    }
    const tipoPessoa: 'visitante' | 'prestador' =
      tipo === 'prestador' || (tipo === 'pessoa' && linha.tipo_pessoa === 'prestador') || (tipo === 'visitante' && Number(linha.is_prestador) === 1)
        ? 'prestador'
        : 'visitante';
    return this.terceiros.autorizouBiometria({
      idCondominio, tipoPessoa, idPessoa: linha.id, doc: tipo === 'prestador' ? null : (linha.doc_identificacao ?? null),
    });
  }

  /** Os outros cadastros que a busca achou: FaceId com vínculo `apagar = 0` no condomínio, de OUTRA pessoa. */
  private async outrosDaBusca(idCondominio: number, eu: { tipo: string; id: number }, achados: AchadoBusca[]): Promise<PontaAchada[]> {
    const fortes = achados.filter((a) => a.semelhanca >= LIMIAR_DUPLICADO);
    if (!fortes.length) return [];
    const linhas: Array<{ face_id: string; pessoa_tipo: string; pessoa_id: number; ref: string }> = await this.db.rostos_Colecao.findMany({
      where: { id_condominio: idCondominio, apagar: 0, face_id: { in: fortes.map((f) => f.faceId) } },
      select: { face_id: true, pessoa_tipo: true, pessoa_id: true, ref: true },
    });
    const porFace = new Map(linhas.map((l) => [l.face_id, l]));
    const outros = new Map<string, PontaAchada>();
    for (const f of fortes) {
      const l = porFace.get(f.faceId);
      const quem = l ? lerIdExterno(`${l.pessoa_tipo}:${l.pessoa_id}`) : null;
      if (!l || !quem || (quem.tipo === eu.tipo && quem.id === eu.id)) continue;
      const chave = idExterno(quem.tipo, quem.id);
      const antes = outros.get(chave);
      if (!antes || f.semelhanca > antes.semelhanca) outros.set(chave, { tipo: quem.tipo, id: quem.id, ref: l.ref, semelhanca: f.semelhanca });
    }
    if (!outros.size) return [];
    const chaves = [eu, ...outros.values()].map((p) => lerIdExterno(`${p.tipo}:${p.id}`)).filter((p): p is { tipo: TipoPessoaColecao; id: number } => !!p);
    const cadastros = await lerCadastros(this.prisma, idCondominio, chaves);
    const meu = cadastros.get(`${eu.tipo}:${eu.id}`);
    if (!meu) return [];
    const saida: PontaAchada[] = [];
    for (const [chave, o] of outros) {
      const dele = cadastros.get(chave);
      if (dele && !saoMesmaPessoa(meu, dele)) saida.push(o);
    }
    return saida;
  }

  /** Grava os duplicados achados e tira os abertos desta pessoa cujo outro lado não voltou na busca. */
  private async registrarDuplicados(idCondominio: number, eu: Ponta, outros: PontaAchada[]): Promise<void> {
    const pares = new Set<string>();
    for (const o of outros) {
      const par = chavePar(eu, o);
      await this.gravarAchado(idCondominio, 'duplicado', par, eu, o, o.semelhanca);
      pares.add(par);
    }
    const abertos: Array<{ id: number; par: string }> = await this.db.rostos_Achados.findMany({
      where: {
        id_condominio: idCondominio, tipo: 'duplicado', estado: 'aberto',
        OR: [{ a_tipo: eu.tipo, a_id: eu.id }, { b_tipo: eu.tipo, b_id: eu.id }],
      },
      select: { id: true, par: true },
    });
    const sair = abertos.filter((a) => !pares.has(a.par)).map((a) => a.id);
    if (sair.length) await this.db.rostos_Achados.deleteMany({ where: { id_condominio: idCondominio, id: { in: sair } } });
  }

  /**
   * Um item por par. Novo → aberto. Descartado com as mesmas duas refs (nos lados certos) continua descartado;
   * qualquer outra mudança volta a aberto com os valores novos.
   */
  private async gravarAchado(idCondominio: number, tipo: 'duplicado' | 'trocado', par: string, a: Ponta, b: Ponta, semelhanca: number): Promise<void> {
    const agora = new Date();
    const valores = {
      a_tipo: a.tipo, a_id: a.id, b_tipo: b.tipo, b_id: b.id,
      semelhanca: Math.round(Number(semelhanca) * 100) / 100, ref_a: a.ref ?? '', ref_b: b.ref,
    };
    const ex = await this.db.rostos_Achados.findFirst({ where: { id_condominio: idCondominio, tipo, par } });
    if (!ex) {
      try {
        await this.db.rostos_Achados.create({
          data: { id_condominio: idCondominio, tipo, par, ...valores, estado: 'aberto', criado_em: agora, atualizado_em: agora },
        });
      } catch (e: any) {
        // Corrida com a conferência do outro lado: o item já existe.
        if (e?.code !== 'P2002') throw e;
      }
      return;
    }
    if (ex.estado === 'descartado') {
      const mesmoLado = ex.a_tipo === a.tipo && ex.a_id === a.id;
      const mesmas = mesmoLado ? ex.ref_a === a.ref && ex.ref_b === b.ref : ex.ref_a === b.ref && ex.ref_b === a.ref;
      if (mesmas) return;
    }
    await this.db.rostos_Achados.update({
      where: { id: ex.id },
      data: { ...valores, estado: 'aberto', atualizado_em: agora, descartado_em: null },
    });
  }

  /**
   * "Trocado" (só Pessoa): a foto do cadastro contra a foto aprovada mais recente do interfone (com consentimento).
   * Uma comparação por pedido (`comparado_pedido_id`). Nunca lança: prazo ou rede tentam de novo depois.
   */
  private async conferirTrocado(idCondominio: number, idPessoa: number, fotoCadastro: string, vinculo: Vinculo, jpegCadastro: Buffer | null): Promise<void> {
    try {
      const visitas: Array<{ id: number }> = await this.db.visitas.findMany({
        where: { id_condominio: idCondominio, id_pessoa: idPessoa },
        select: { id: true },
      });
      if (!visitas.length) return;
      const pedidos: Array<{ id: number; foto: string | null }> = await this.db.interfone_Pedidos.findMany({
        where: { id_condominio: idCondominio, consentimento_rosto: 1, id_visita: { in: visitas.map((v) => v.id) }, foto: { not: null } },
        orderBy: { id: 'desc' },
        take: PEDIDOS_OLHADOS,
        select: { id: true, foto: true },
      });
      const pedido = pedidos.find((p) => ehFotoDeRosto(p.foto, this.storage ?? null));
      if (!pedido?.foto || vinculo.comparado_pedido_id === pedido.id) return;
      // M10: a mesma foto com o mesmo pedido que já deu erro não é comparada de novo (nem gasta teto) por um dia.
      const chaveErro = `rostos:trocado-erro:pessoa:${idPessoa}:${vinculo.ref}:${pedido.id}`;
      if (await this.memoria.obter(chaveErro).catch(() => null)) return;

      const [meu, dele] = await Promise.all([jpegCadastro ?? this.fotos.lerJpeg(fotoCadastro), this.fotos.lerJpeg(pedido.foto)]);
      if (!meu || !dele) return;
      let semelhanca: number;
      if (sha256(meu) === sha256(dele)) {
        // A ficha nasceu da foto aprovada: é a mesma imagem, sem chamar a Amazon.
        semelhanca = 100;
      } else {
        // C1/I4 e A: fora de produção ou com a região errada não reserva teto (a comparação seria recusada).
        if (!ladoAmazonLiberadoComAviso() || !regiaoColecaoOk()) return;
        if (!(await this.fotos.reservarColecao(1))) return;
        try {
          semelhanca = await this.comparador.semelhanca(meu, dele);
          await this.fotos.contarUso('comparar', 1);
        } catch (e) {
          if (nomeDoErro(e) === 'InvalidParameterException') {
            // Sem rosto numa das fotos: não adianta comparar de novo este pedido.
            await this.marcarComparado(vinculo.id, idCondominio, pedido.id);
          } else {
            this.logger.warn(`Coleção: pessoa ${idPessoa} sem comparação com o pedido (${nomeDoErro(e)}).`);
            await this.memoria.definir(chaveErro, 1, MEMORIA_ERRO_TROCADO_MS).catch(() => undefined);
          }
          return;
        }
      }

      const par = chavePar({ tipo: 'pessoa', id: idPessoa }, { tipo: 'pedido', id: pedido.id });
      const trocadosDaPessoa = { id_condominio: idCondominio, tipo: 'trocado', estado: 'aberto', a_tipo: 'pessoa', a_id: idPessoa };
      if (semelhanca < SEMELHANCA_MIN_MESMA_PESSOA) {
        await this.gravarAchado(
          idCondominio, 'trocado', par,
          { tipo: 'pessoa', id: idPessoa, ref: vinculo.ref },
          { tipo: 'pedido', id: pedido.id, ref: refFoto(pedido.foto) },
          semelhanca,
        );
        // O pedido mais recente é a referência: trocados abertos de pedidos anteriores saem.
        await this.db.rostos_Achados.deleteMany({ where: { ...trocadosDaPessoa, par: { not: par } } });
      } else {
        await this.db.rostos_Achados.deleteMany({ where: trocadosDaPessoa });
      }
      await this.marcarComparado(vinculo.id, idCondominio, pedido.id);
    } catch (e) {
      this.logger.warn(`Coleção: trocado da pessoa ${idPessoa} não conferido (${nomeDoErro(e)}).`);
    }
  }

  private async marcarComparado(idVinculo: number, idCondominio: number, idPedido: number): Promise<void> {
    await this.db.rostos_Colecao.updateMany({ where: { id: idVinculo, id_condominio: idCondominio }, data: { comparado_pedido_id: idPedido } });
  }

  /**
   * Marca `apagar = 1`, apaga na Amazon e, só se der certo, apaga as linhas. Falha da Amazon não lança: as linhas
   * ficam marcadas para o `tickPendentes`. Sempre filtrado pelo condomínio.
   */
  private async apagarLinhas(idCondominio: number, linhas: Array<{ id: number; face_id: string }>): Promise<boolean> {
    if (!linhas.length) return true;
    const ids = linhas.map((l) => l.id);
    await this.db.rostos_Colecao.updateMany({ where: { id_condominio: idCondominio, id: { in: ids } }, data: { apagar: 1 } });
    try {
      await this.cliente.apagarRostos(nomeColecao(idCondominio), linhas.map((l) => l.face_id));
    } catch (e) {
      this.logger.warn(`Coleção: ${linhas.length} rosto(s) do condomínio ${idCondominio} ficam para depois (${nomeDoErro(e)}).`);
      return false;
    }
    await this.db.rostos_Colecao.deleteMany({ where: { id_condominio: idCondominio, id: { in: ids } } });
    return true;
  }

  /**
   * Tira a pessoa da coleção (todas as linhas dela) e apaga os achados em que ela é `a` ou `b`. Com `idCondominio`,
   * os achados desse condomínio saem mesmo sem linha. Rosto que a Amazon não apagou fica `apagar = 1`.
   */
  remover(tipo: TipoPessoaColecao, id: number, idCondominio?: number): Promise<void> {
    // M1: na mesma fila da conferência: uma conferência em voo não grava o vínculo depois da remoção.
    return this.naFila(tipo, id, () => this.removerAgora(tipo, id, idCondominio));
  }

  /**
   * O corpo do `remover`, para quem já está na fila da pessoa. M3: os achados descartados ficam (só guardam ids
   * e refs): a Pessoa recorrente que volta com a mesma foto não reabre o aviso que o síndico tirou.
   */
  private async removerAgora(tipo: TipoPessoaColecao, id: number, idCondominio?: number): Promise<void> {
    // C1/I4: fora de produção nada é marcado nem apagado.
    if (!ladoAmazonLiberadoComAviso()) return;
    const linhas: Array<{ id: number; id_condominio: number; face_id: string }> = await this.db.rostos_Colecao.findMany({
      where: { pessoa_tipo: tipo, pessoa_id: id },
      select: { id: true, id_condominio: true, face_id: true },
    });
    const conds = new Set<number>(linhas.map((l) => l.id_condominio));
    if (idCondominio != null && idCondominio > 0) conds.add(idCondominio);
    for (const c of conds) {
      await this.apagarLinhas(c, linhas.filter((l) => l.id_condominio === c));
      await this.db.rostos_Achados.deleteMany({
        where: { id_condominio: c, estado: { not: 'descartado' }, OR: [{ a_tipo: tipo, a_id: id }, { b_tipo: tipo, b_id: id }] },
      });
    }
  }

  /**
   * Desligar a varredura: a coleção inteira sai. Falha da Amazon → linhas `apagar = 1` e `false` (o tick refaz).
   * I2: só as linhas marcadas aqui saem do banco: o vínculo que uma conferência em voo gravar durante o
   * DeleteCollection (coleção recriada) fica com `apagar = 0`, e o `tickPendentes` vê "desligado com linhas" e apaga
   * a coleção de novo.
   */
  async apagarColecao(idCondominio: number): Promise<boolean> {
    // C1/I4: fora de produção nada é marcado nem apagado (como uma falha da Amazon: false).
    if (!ladoAmazonLiberadoComAviso()) return false;
    await this.db.rostos_Colecao.updateMany({ where: { id_condominio: idCondominio }, data: { apagar: 1 } });
    try {
      await this.cliente.apagarColecao(nomeColecao(idCondominio));
    } catch (e) {
      this.logger.warn(`Coleção do condomínio ${idCondominio} não apagada agora (${nomeDoErro(e)}).`);
      return false;
    }
    await this.db.rostos_Colecao.deleteMany({ where: { id_condominio: idCondominio, apagar: 1 } });
    await this.db.rostos_Achados.deleteMany({ where: { id_condominio: idCondominio } });
    return true;
  }

  /**
   * Fim da passada noturna: tira quem não é mais elegível (a checagem da conferência, sem buscar nem indexar) e
   * apaga da Amazon os FaceIds sem linha. A lista da Amazon vem ANTES da leitura do banco (rosto indexado agora
   * por uma conferência em voo já tem linha quando o banco é lido).
   */
  async reconciliar(idCondominio: number): Promise<{ removidas: number; orfas: number }> {
    // C1/I4: fora de produção não remove nem apaga "órfãos" (que seriam os rostos de produção).
    if (!ladoAmazonLiberadoComAviso()) return { removidas: 0, orfas: 0 };
    let removidas = 0;
    let orfas = 0;
    const agora = new Date();
    const linhas: Array<{ pessoa_tipo: string; pessoa_id: number }> = await this.db.rostos_Colecao.findMany({
      where: { id_condominio: idCondominio, apagar: 0 },
      select: { pessoa_tipo: true, pessoa_id: true },
    });
    const vistas = new Set<string>();
    for (const l of linhas) {
      const quem = lerIdExterno(`${l.pessoa_tipo}:${l.pessoa_id}`);
      if (!quem) continue;
      const chave = idExterno(quem.tipo, quem.id);
      if (vistas.has(chave)) continue;
      vistas.add(chave);
      try {
        const el = await this.elegibilidade(quem.tipo, quem.id, agora);
        if (el.estado === 'sumiu' || el.estado === 'nao') {
          await this.remover(quem.tipo, quem.id, idCondominio);
          removidas++;
        }
      } catch (e) {
        // M9: uma pessoa que falhou não derruba as outras nem a parte dos órfãos.
        this.logger.warn(`Coleção do condomínio ${idCondominio}: ${quem.tipo} ${quem.id} não reconciliado (${nomeDoErro(e)}).`);
      }
    }

    const nome = nomeColecao(idCondominio);
    try {
      const naAmazon = await this.cliente.listarRostos(nome);
      if (naAmazon.length) {
        const conhecidas: Array<{ face_id: string }> = await this.db.rostos_Colecao.findMany({
          where: { id_condominio: idCondominio },
          select: { face_id: true },
        });
        const temLinha = new Set(conhecidas.map((c) => c.face_id));
        const sem = naAmazon.filter((f) => !temLinha.has(f));
        if (sem.length) {
          await this.cliente.apagarRostos(nome, sem);
          orfas = sem.length;
        }
      }
    } catch (e) {
      this.logger.warn(`Coleção do condomínio ${idCondominio}: órfãos não conferidos (${nomeDoErro(e)}).`);
    }
    return { removidas, orfas };
  }

  /**
   * Remoções pendentes, condomínio por condomínio: varredura desligada com linhas → a coleção inteira sai; ligada →
   * as linhas `apagar = 1` são apagadas na Amazon e no banco.
   */
  async tickPendentes(): Promise<void> {
    // C1/I4: fora de produção não apaga coleção nem rosto (seriam os de produção).
    if (!ladoAmazonLiberadoComAviso()) return;
    let conds: Array<{ id: number; saude_varredura: number }>;
    try {
      conds = await this.db.condominios.findMany({
        where: { rostosColecao: { some: {} } },
        select: { id: true, saude_varredura: true },
        orderBy: { id: 'asc' },
      });
    } catch (e) {
      this.logger.warn(`Coleção: pendências não lidas (${nomeDoErro(e)}).`);
      return;
    }
    for (const c of conds) {
      try {
        if (Number(c.saude_varredura) === 0) {
          await this.apagarColecao(c.id);
          continue;
        }
        const pendentes: Array<{ id: number; face_id: string }> = await this.db.rostos_Colecao.findMany({
          where: { id_condominio: c.id, apagar: 1 },
          select: { id: true, face_id: true },
        });
        await this.apagarLinhas(c.id, pendentes);
      } catch (e) {
        this.logger.warn(`Coleção do condomínio ${c.id}: pendências não feitas (${nomeDoErro(e)}).`);
      }
    }
  }

  /**
   * M5 (uma vez por dia): as coleções `prestare-cond-<id>` da conta (sempre sa-east-1) cujo condomínio não existe
   * mais (as linhas saíram em cascata), está inativo ou está ativo mas sem facial ativo saem da Amazon, com as linhas e achados que sobrarem.
   * Nunca lança.
   */
  async tickColecoesSoltas(): Promise<void> {
    // C1: roda em produção (--xray do EB); fora dela não lista nem apaga coleção nenhuma.
    if (!ladoAmazonLiberadoComAviso()) return;
    let soltas: number[];
    try {
      const ids = [...new Set((await this.cliente.listarColecoes()).map(condominioDaColecao).filter((x): x is number => x != null))];
      if (!ids.length) return;
      const conds: Array<{ id: number; ativo: number }> = await this.db.condominios.findMany({
        where: { id: { in: ids } },
        select: { id: true, ativo: true },
      });
      const ativos = new Set(conds.filter((c) => Number(c.ativo) === 1).map((c) => Number(c.id)));
      soltas = ids.filter((id) => !ativos.has(id));
      // Condomínio ativo sem facial ativo (o mesmo critério da varredura e da elegibilidade): a coleção também sai.
      const comFacial: Array<{ id_condominio: number }> = await this.db.facial_Devices.findMany({
        where: { id_condominio: { in: [...ativos] }, ativo: 1, tipo: 'facial' },
        select: { id_condominio: true },
      });
      const temFacial = new Set(comFacial.map((d) => Number(d.id_condominio)));
      for (const id of ativos) if (!temFacial.has(id)) soltas.push(id);
    } catch (e) {
      this.logger.warn(`Coleção: coleções soltas não conferidas (${nomeDoErro(e)}).`);
      return;
    }
    for (const id of soltas) {
      try {
        await this.apagarColecao(id);
      } catch (e) {
        this.logger.warn(`Coleção do condomínio ${id}: coleção solta não apagada (${nomeDoErro(e)}).`);
      }
    }
  }

  /**
   * Achados abertos que ainda valem: as duas pontas com vínculo `apagar = 0` na mesma `ref` (no trocado, só a
   * pessoa na `ref_a`) e que `saoMesmaPessoa` não junta agora. Com `alvo`, só os achados em que ele é `a` ou `b`.
   */
  async achadosValidos(idCondominio: number, alvo?: { tipo: string; id: number }): Promise<AchadoValido[]> {
    // N1: reserva vencida conta como aberto.
    const where: any = { id_condominio: idCondominio, AND: [estadoAberto()] };
    if (alvo) where.AND.push({ OR: [{ a_tipo: alvo.tipo, a_id: alvo.id }, { b_tipo: alvo.tipo, b_id: alvo.id }] });
    const achados: any[] = await this.db.rostos_Achados.findMany({ where, orderBy: { id: 'asc' } });
    if (!achados.length) return [];

    const pontas = new Map<string, { tipo: TipoPessoaColecao; id: number }>();
    const ponta = (tipo: string, id: number) => {
      const q = lerIdExterno(`${tipo}:${id}`);
      if (q) pontas.set(idExterno(q.tipo, q.id), q);
      return q;
    };
    for (const a of achados) {
      ponta(a.a_tipo, a.a_id);
      if (a.tipo === 'duplicado') ponta(a.b_tipo, a.b_id);
    }
    if (!pontas.size) return [];
    const vinculos: Array<{ pessoa_tipo: string; pessoa_id: number; ref: string }> = await this.db.rostos_Colecao.findMany({
      where: { id_condominio: idCondominio, apagar: 0, OR: [...pontas.values()].map((p) => ({ pessoa_tipo: p.tipo, pessoa_id: p.id })) },
      select: { pessoa_tipo: true, pessoa_id: true, ref: true },
    });
    const refs = new Map<string, Set<string>>();
    for (const v of vinculos) {
      const chave = `${v.pessoa_tipo}:${v.pessoa_id}`;
      if (!refs.has(chave)) refs.set(chave, new Set());
      refs.get(chave)!.add(v.ref);
    }
    const cadastros = await lerCadastros(this.prisma, idCondominio, [...pontas.values()]);
    const vale = (tipo: string, id: number, ref: string | null) => !!ref && refs.get(`${tipo}:${id}`)?.has(ref) === true;

    const saida: AchadoValido[] = [];
    for (const x of achados) {
      if (!vale(x.a_tipo, x.a_id, x.ref_a)) continue;
      const a = cadastros.get(`${x.a_tipo}:${x.a_id}`);
      if (!a) continue;
      if (x.tipo === 'trocado') {
        if (x.a_tipo !== 'pessoa') continue;
        saida.push({ id: x.id, tipo: 'trocado', a: semDoc(a), b: null, semelhanca: Number(x.semelhanca), criadoEm: x.criado_em });
        continue;
      }
      if (x.tipo !== 'duplicado' || !vale(x.b_tipo, x.b_id, x.ref_b)) continue;
      const b = cadastros.get(`${x.b_tipo}:${x.b_id}`);
      if (!b || saoMesmaPessoa(a, b)) continue;
      saida.push({ id: x.id, tipo: 'duplicado', a: semDoc(a), b: semDoc(b), semelhanca: Number(x.semelhanca), criadoEm: x.criado_em });
    }
    return saida;
  }

  /** "Tirar o aviso": o par fica descartado enquanto as duas fotos forem as mesmas. */
  async descartarAchado(idCondominio: number, idAchado: number): Promise<{ ok: boolean; texto: string }> {
    const id = Number(idAchado);
    if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, texto: 'Esse aviso já tinha saído.' };
    const agora = new Date();
    const r = await this.db.rostos_Achados.updateMany({
      where: { id, id_condominio: idCondominio, ...estadoAberto(agora.getTime()) },
      data: { estado: 'descartado', descartado_em: agora, atualizado_em: agora },
    });
    if (!r?.count) return { ok: false, texto: 'Esse aviso já tinha saído.' };
    this.avisarOuvintes(idCondominio);
    return { ok: true, texto: 'Aviso tirado. Ele volta se uma das fotos mudar.' };
  }

  /** Avisa quem escuta (o painel Saúde limpa o cache do condomínio). Erro do ouvinte é ignorado. */
  private avisarOuvintes(idCondominio: number): void {
    for (const fn of this.ouvintesDescarte) {
      try {
        fn(idCondominio);
      } catch (e) {
        this.logger.warn(`Coleção: ouvinte do descarte falhou (${nomeDoErro(e)}).`);
      }
    }
  }

  /**
   * 17/12 (decisão do dono): é a mesma pessoa com dois cadastros e o porteiro escolheu o cadastro errado. Tira SÓ a
   * foto desse cadastro (o cadastro, as visitas e os eventos de acesso ficam) e o rosto dele sai dos faciais pelo
   * caminho de sempre: o sync do tipo, que sem foto remove o rosto dos terminais (a Pessoa com PIN segue com o PIN).
   *
   * Revalida tudo na hora: o achado ainda existe, está aberto, é deste condomínio e do tipo duplicado; o cadastro é
   * o `a` ou o `b` do par; e a foto dele ainda é a do aviso (a mesma `ref`). A foto sai por escrita condicional
   * (só se ainda for a lida): uma foto nova gravada no meio nunca é apagada. Depois: o rosto sai da coleção (a
   * remoção de sempre, que também apaga os avisos abertos da pessoa), este aviso sai, o painel Saúde é avisado, o
   * arquivo sem referência sai do bucket e fica a auditoria do cadastro. Nenhuma chamada nova à Amazon além da
   * remoção do rosto da coleção (a mesma que a conferência faria ao ver o cadastro sem foto).
   */
  async tirarFotoDoAchado(
    idCondominio: number,
    idAchado: number,
    ponta: { tipo: TipoPessoaColecao; id: number },
    quem?: QuemAge,
  ): Promise<{ ok: boolean; texto: string }> {
    const id = Number(idAchado);
    const tipo = ponta?.tipo;
    const idPessoa = Number(ponta?.id);
    if (!Number.isSafeInteger(id) || id <= 0 || !TIPOS.has(tipo) || !Number.isSafeInteger(idPessoa) || idPessoa <= 0) {
      return { ok: false, texto: TEXTO_AVISO_RESOLVIDO };
    }
    if (!podeTirarFoto(tipo, this.prisma)) return { ok: false, texto: TEXTO_SEM_CAMINHO };

    const achado: { a_tipo: string; a_id: number; b_tipo: string | null; b_id: number | null; ref_a: string; ref_b: string | null } | null =
      await this.db.rostos_Achados.findFirst({
        where: { id, id_condominio: idCondominio, tipo: 'duplicado', ...estadoAberto() },
        select: { a_tipo: true, a_id: true, b_tipo: true, b_id: true, ref_a: true, ref_b: true },
      });
    const ehA = !!achado && achado.a_tipo === tipo && Number(achado.a_id) === idPessoa;
    const ehB = !!achado && achado.b_tipo === tipo && Number(achado.b_id) === idPessoa;
    if (!achado || (!ehA && !ehB)) return { ok: false, texto: TEXTO_AVISO_RESOLVIDO };
    const refDoAviso = ehA ? achado.ref_a : achado.ref_b;

    const { tabela, modulo } = CADASTRO_DO_TIPO[tipo];
    const linha: { id: number; nome: string | null; foto_pessoa: string | null; id_user?: number | null } | null =
      await this.db[tabela].findFirst({
        where: { id: idPessoa, id_condominio: idCondominio },
        select: { id: true, nome: true, foto_pessoa: true, ...(tipo === 'morador' ? { id_user: true } : {}) },
      });
    if (!linha) return { ok: false, texto: TEXTO_AVISO_RESOLVIDO };
    const foto = linha.foto_pessoa;
    if (!foto || refFoto(foto) !== refDoAviso) return { ok: false, texto: TEXTO_FOTO_MUDOU };

    // M1: reserva o aviso (aberto → resolvendo) antes de tocar na foto: os dois botões do mesmo aviso, em qualquer
    // instância, nunca tiram as duas fotos. `resolvendo` não aparece no painel nem na ficha até a reserva vencer
    // (N1: RESERVA_VENCE_MS); uma reserva vencida pode ser tomada de novo, com `atualizado_em` renovado.
    const reserva = await this.db.rostos_Achados.updateMany({
      where: { id, id_condominio: idCondominio, tipo: 'duplicado', ...estadoAberto() },
      data: { estado: ESTADO_RESOLVENDO, atualizado_em: new Date() },
    });
    if (reserva?.count !== 1) return { ok: false, texto: TEXTO_JA_RESOLVENDO };
    const devolverAviso = () =>
      this.db.rostos_Achados
        .updateMany({ where: { id, id_condominio: idCondominio, estado: ESTADO_RESOLVENDO }, data: { estado: 'aberto' } })
        .catch((e: unknown) => this.logger.warn(`Coleção: aviso ${id} não voltou a aberto (${nomeDoErro(e)}).`));
    let gravou: { count?: number } | null;
    try {
      gravou = await this.db[tabela].updateMany({
        where: { id: idPessoa, id_condominio: idCondominio, foto_pessoa: foto },
        data: { foto_pessoa: null },
      });
    } catch (e) {
      await devolverAviso();
      throw e;
    }
    if (!gravou?.count) {
      await devolverAviso();
      return { ok: false, texto: TEXTO_FOTO_MUDOU };
    }
    const nome = String(linha.nome ?? '').trim() || 'a pessoa';
    this.logger.log(`Coleção: foto de ${tipo} ${idPessoa} tirada pelo aviso ${id} do condomínio ${idCondominio} (${quem?.tipo ?? 'sem autor'}).`);

    // M2: a auditoria do cadastro sai já (se o processo cair no meio do resto, a foto não sai sem registro).
    await this.auditoria?.registrar({
      id_condominio: idCondominio,
      usuario_nome: quem?.nome || 'Portaria',
      acao: 'UPDATE',
      modulo,
      entidade_id: idPessoa,
      descricao: `Tirou a foto de "${nome}" pelo aviso de possível cadastro duplicado (o rosto sai dos faciais; o cadastro continua)`,
      detalhes: {
        achado: id, cadastro: { tipo, id: idPessoa }, pedida_por: quem?.tipo ?? null, faciais: 'em_andamento',
        changes: { foto_pessoa: { de: '(anterior)', para: null } },
      },
    });

    // Morador: a foto do cadastro também é a do perfil da conta (o console mostra a da conta quando o cadastro está
    // sem foto). Sai da conta só a mesma URL, e só se a conta não é de outro condomínio nem outra linha daqui a usa.
    if (tipo === 'morador' && Number(linha.id_user) > 0) await this.tirarFotoDaConta(Number(linha.id_user), idCondominio, foto);

    // Coleção e aviso: o rosto sai agora (a conferência que o sync agenda já não acha nada para apagar).
    try {
      await this.remover(tipo, idPessoa, idCondominio);
    } catch (e) {
      this.logger.warn(`Coleção: ${tipo} ${idPessoa} não removido agora (${nomeDoErro(e)}); a conferência refaz.`);
    }
    await this.db.rostos_Achados
      .deleteMany({ where: { id, id_condominio: idCondominio } })
      .catch((e: unknown) => this.logger.warn(`Coleção: aviso ${id} não apagado (${nomeDoErro(e)}).`));
    this.avisarOuvintes(idCondominio);

    // O arquivo que nenhuma linha usa mais sai do bucket (nunca lança; o que falhar a varredura diária apaga).
    await apagarFotosSemReferencia(this.prisma as any, this.storage, [foto], PREFIXOS_VARREDURA_FOTOS, this.logger);

    // Faciais: o sync de sempre do tipo; sem foto, ele tira o rosto dos terminais.
    const r = await comPrazo(() => this.sincronizarSemFoto(tipo, idPessoa), PRAZO_TIRAR_DOS_FACIAIS_MS);
    const pendente = !r.ok || this.ficouPendente(r.valor);
    this.logger.log(`Coleção: ${tipo} ${idPessoa} sem foto; faciais ${pendente ? 'pendentes (o retry termina)' : 'ok'}.`);

    return pendente
      ? { ok: true, texto: `A foto de ${nome} saiu do cadastro. Algum facial não respondeu agora; o sistema tira o rosto de lá sozinho. O cadastro continua.` }
      : { ok: true, texto: `Pronto: a foto de ${nome} saiu do cadastro e o rosto saiu dos faciais. O cadastro continua; para entrar pelo rosto de novo, tire uma foto nova.` };
  }

  /** Users.photo/profile_image com a mesma URL saem, como no "Remover foto" do console. Nunca lança. */
  private async tirarFotoDaConta(idUser: number, idCondominio: number, foto: string): Promise<void> {
    try {
      if (await usuarioTemVinculoEmOutroCondominio(this.db, idUser, idCondominio)) return;
      if (await this.db.moradores.count({ where: { id_user: idUser, foto_pessoa: foto } })) return;
      await this.db.users.updateMany({ where: { id: idUser, photo: foto }, data: { photo: null } });
      await this.db.users.updateMany({ where: { id: idUser, profile_image: foto }, data: { profile_image: null } });
    } catch (e) {
      this.logger.warn(`Coleção: foto da conta ${idUser} não tirada (${nomeDoErro(e)}).`);
    }
  }

  /** O sync do tipo (o mesmo do cadastro). Sem `facial`, nada a fazer aqui (fica como pendente). */
  private sincronizarSemFoto(tipo: TipoPessoaColecao, id: number): Promise<unknown> {
    const f = this.facial;
    if (!f) return Promise.reject(new Error('facial indisponível'));
    switch (tipo) {
      case 'morador':
        return f.syncMorador(id);
      case 'pessoa':
        return f.syncPessoa(id);
      case 'prestador':
        return f.syncPrestadorServico(id);
      case 'visitante':
        return f.syncVisitante(id);
    }
  }

  /** O sync não confirmou a remoção em todos os terminais (o tickSyncRetry termina). */
  private ficouPendente(r: unknown): boolean {
    const x = (r ?? {}) as { reason?: unknown; status?: unknown };
    return x.reason === 'remocao_pendente' || x.reason === 'sync_em_andamento' || x.status === 'pending';
  }
}
