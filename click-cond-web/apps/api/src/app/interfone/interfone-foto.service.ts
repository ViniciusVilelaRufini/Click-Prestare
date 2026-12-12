import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { executarComLock } from '../common/lock-distribuido';
import { marcaMoradorInterfone, marcaPedidoInterfone, marcaPortariaInterfone, origemDoAcesso } from '../common/origem-acesso.util';
import { AgentBridgeService } from '../facial/agent-bridge.service';
import { temCapacidade } from '../facial/fabricantes';
import type { CapturadorFotoInterfone } from './interfone.service';
import { DetectorRekognition, PASTA_FOTO_ROSTO, conferirFoto, ehFotoDeRosto } from './foto-rosto';
import type { DetectorRostos, MotivoRosto } from './foto-rosto';
import { CACA_LEMBRADA_MS, CacadorDeRosto } from './cacador-rosto';
import type { ResultadoTentativa, StatusRosto } from './cacador-rosto';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela, contarComIntervalo } from './estado-interfone';
import { descricaoAlertaIaExpurgada } from './alerta-ia-padrao';

/** Trava "foto do rosto em curso" entre as instâncias (snapshot + Rekognition levam até ~12 s). */
const ROSTO_TRAVA_MS = 20_000;
const chaveCaca = (id: number) => `interfone:caca:${id}`;

/** Resposta de `tirar_foto` à IA: só ok ou o motivo (nunca imagem nem dados do rosto). */
export type RespostaFotoRosto = { ok: true } | { ok: false; motivo: MotivoRosto | 'sem_camera' | 'falhou' };

/** Botão "Tirar foto agora" do morador (30/11): espera mínima entre dois toques na mesma chamada. */
export const TIRAR_FOTO_ESPERA_MS = 2_000;
/** Teto de fotos pelo botão por chamada (cada uma é um snapshot + um DetectFaces), fora da caça e da IA. */
export const TIRAR_FOTO_MAX_POR_CHAMADA = 10;

/** Resposta do botão: a de fotoDoRosto, ou `aguarde` (toque cedo demais) / `limite` (teto da chamada). */
export type RespostaTirarFotoAgora = RespostaFotoRosto | { ok: false; motivo: 'aguarde' | 'limite' };

/** Foto do visitante: apagada depois disto (Global Constraints). */
export const FOTO_INTERFONE_RETENCAO_DIAS = 90;
/** Resumo, transcrição e métricas da conversa com a IA no portão: apagados depois disto (LGPD). */
export const IA_INTERFONE_RETENCAO_DIAS = 90;
/** A transcrição (as falas) dura menos que o resumo: no máximo isto (R-lgpd, onda DADOS item 7). */
export const IA_TRANSCRICAO_RETENCAO_DIAS = 30;
/** Foto de chamada SEM visita vinculada: apagada depois disto (R-lgpd). Com visita: FOTO_INTERFONE_RETENCAO_DIAS. */
export const FOTO_SEM_VISITA_RETENCAO_HORAS = 24;
/** Só apaga objetos que o interfone gravou. */
export const PREFIXOS_FOTO_INTERFONE: readonly string[] = ['interfone/'];
const DIA_MS = 24 * 3_600_000;
const FOTOS_VERIFICA_MS = 3_600_000;
/** Partículas que não viram inicial ("Maria de Lourdes" → "M. L."). */
const PARTICULAS_NOME = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'du', 'del']);

/**
 * C07/C12 (12/12): o nome dito à portaria virtual reduzido às iniciais depois do prazo ("Carlos
 * Souza" → "C. S."). Sem nenhuma letra: "Visitante" (a coluna é NOT NULL).
 */
export function iniciaisDoNome(nome: string | null | undefined): string {
  const partes = String(nome ?? '')
    .trim()
    .split(/\s+/)
    .filter((p) => /\p{L}/u.test(p) && !PARTICULAS_NOME.has(p.toLowerCase()));
  const letras = partes.map((p) => (p.match(/\p{L}/u)?.[0] ?? '').toUpperCase()).filter(Boolean);
  return letras.length ? letras.map((l) => `${l}.`).join(' ') : 'Visitante';
}
const LOTE_FOTOS = 500;
const LOTE_IA = 500;

/**
 * Foto do visitante tirada pelo próprio facial no começo da chamada (mesmo
 * caminho da foto de cadastro: comando `snapshot` no Agente Local). Só para
 * fabricante com câmera no registro de fabricantes. Nunca lança e nunca
 * atrasa o toque: o núcleo dispara sem esperar.
 */
@Injectable()
export class InterfoneFotoService implements CapturadorFotoInterfone, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InterfoneFotoService.name);
  private fotosInterval?: ReturnType<typeof setInterval>;
  /** Público para os testes; em produção é Date.now. */
  agora: () => number = () => Date.now();
  /** Quem acha o rosto (Rekognition DetectFaces). Público para os testes. */
  detector: DetectorRostos = new DetectorRekognition();
  /** Caça do rosto enquanto a escuta está ligada (cacador-rosto.ts). */
  private readonly cacador = new CacadorDeRosto((id) => this.tentativaDaCaca(id));
  /**
   * fotoDoRosto em curso por chamada (caça e botão): nunca duas ao mesmo tempo na mesma chamada. Na
   * mesma instância, a promessa é reaproveitada; entre instâncias, trava no EstadoCompartilhado.
   */
  private readonly rostoEmCurso = new Map<number, Promise<RespostaFotoRosto>>();
  /** Toques no "Tirar foto agora", status da caça e a trava acima: entre as instâncias. */
  private _estadoComp?: EstadoCompartilhado;
  private get estadoComp(): EstadoCompartilhado {
    return (this._estadoComp ??= new EstadoCompartilhado(this.prisma as any));
  }

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly agent?: AgentBridgeService,
    @Optional() private readonly storage?: StorageService,
  ) {
    this.cacador.agora = () => this.agora();
    // Espelho do status da caça (o app lê em qualquer instância; o parar de outra é visto aqui).
    this.cacador.aoMudar = (id, status) => {
      void this.espelharCaca(id, status);
    };
  }

  /** Grava o status da caça no estado compartilhado; `sem_rosto` nunca apaga um `encontrado`. Nunca lança. */
  private async espelharCaca(id: number, status: StatusRosto): Promise<void> {
    try {
      if (status === 'sem_rosto') {
        const atual = await this.estadoComp.obter<{ status: StatusRosto }>(chaveCaca(id));
        if (atual?.valor.status === 'encontrado') return;
      }
      await this.estadoComp.definir(chaveCaca(id), { status }, CACA_LEMBRADA_MS);
    } catch (e: any) {
      this.logger.warn(`Interfone: status da caça da chamada ${id} não espelhado: ${e?.message ?? e}`);
    }
  }

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    // Uma vez por dia no cluster (o lock guarda a última passada): fotos e conversa da IA.
    this.fotosInterval = setInterval(
      () =>
        void executarComLock(this.prisma, 'interfone:fotos', () => this.tickRetencao(), {
          intervaloMinimoMs: DIA_MS,
        }),
      FOTOS_VERIFICA_MS,
    );
    this.fotosInterval.unref?.();
  }

  onModuleDestroy() {
    if (this.fotosInterval) clearInterval(this.fotosInterval);
  }

  async capturar(idChamada: number, device: { id: number; fabricante?: unknown }): Promise<void> {
    try {
      if (!this.agent || !this.storage) return;
      if (!temCapacidade(device?.fabricante, 'camera')) return;
      const r = await this.agent.enqueue(device.id, { type: 'snapshot' });
      if (!r.ok || !r.imageBase64) {
        this.logger.debug?.(`Interfone: sem foto na chamada ${idChamada}: ${r.error ?? 'sem imagem'}`);
        return;
      }
      const url = await this.storage.uploadDataUrl(`data:image/jpeg;base64,${r.imageBase64}`, 'interfone');
      // Sem bucket o storage devolve o próprio data URL: não cabe na coluna nem deve ir para o banco.
      if (!url || url.startsWith('data:')) return;
      if (url.length > 500) return void (await this.apagar(url));
      // Foto do rosto já aprovada (tirar_foto) nunca é trocada pelo snapshot do começo que chegou atrasado.
      const w = await this.prisma.interfone_Chamadas.updateMany({
        where: { id: idChamada, OR: [{ foto: null }, { foto: { not: { contains: `/${PASTA_FOTO_ROSTO}/` } } }] },
        data: { foto: url },
      });
      if (w.count === 0) await this.apagar(url);
    } catch (e: any) {
      this.logger.warn(`Interfone: foto da chamada ${idChamada} falhou: ${e?.message ?? e}`);
    }
  }

  /**
   * `tirar_foto` da portaria virtual: novo snapshot do facial da chamada, conferido
   * (foto-rosto.ts: um rosto só, grande, no centro, de frente, claro e nítido). Aprovado → o
   * recorte centralizado sobe em `interfone/rosto/` e passa a ser a foto da chamada (nunca a de um
   * pedido: auditoria M2); a anterior é apagada do bucket se nenhum pedido a usa. A pasta é a marca da foto
   * aprovada que o cadastro exige para mandar o rosto ao facial (ehFotoDeRosto). Nunca lança e
   * nunca devolve imagem nem detalhe técnico: só ok ou o motivo.
   */
  async fotoDoRosto(idChamada: number): Promise<RespostaFotoRosto> {
    try {
      if (!this.agent) return { ok: false, motivo: 'sem_camera' };
      const c = await this.prisma.interfone_Chamadas.findFirst({ where: { id: idChamada }, select: { id: true, id_facial: true } });
      if (!c?.id_facial) return { ok: false, motivo: 'sem_camera' };
      const device = await this.prisma.facial_Devices.findFirst({ where: { id: c.id_facial }, select: { id: true, fabricante: true } });
      if (!device || !temCapacidade(device.fabricante, 'camera')) return { ok: false, motivo: 'sem_camera' };
      if (!this.storage) return { ok: false, motivo: 'falhou' };

      const r = await this.agent.enqueue(device.id, { type: 'snapshot' });
      if (!r.ok || !r.imageBase64) {
        this.logger.debug?.(`Interfone: tirar_foto sem imagem na chamada ${idChamada}: ${r.error ?? 'sem imagem'}`);
        return { ok: false, motivo: 'falhou' };
      }
      const v = await conferirFoto(Buffer.from(r.imageBase64, 'base64'), this.detector);
      if (!v.ok) {
        // Só o nome do erro (ex.: AccessDeniedException, PrazoRekognition): nunca a imagem.
        if (v.motivo === 'falhou') this.logger.warn(`Interfone: conferência do rosto falhou na chamada ${idChamada}: ${v.erro ?? 'Error'}`);
        return { ok: false, motivo: v.motivo };
      }
      const url = await this.storage.uploadDataUrl(`data:image/jpeg;base64,${v.recorte.toString('base64')}`, PASTA_FOTO_ROSTO);
      if (!url || url.startsWith('data:')) return { ok: false, motivo: 'falhou' };
      // O pedido guarda até 255: URL maior não serve, e o objeto que subiu não pode ficar órfão.
      if (url.length > 255) {
        await this.apagar(url);
        return { ok: false, motivo: 'falhou' };
      }
      return (await this.trocarFoto(idChamada, url)) ? { ok: true } : { ok: false, motivo: 'falhou' };
    } catch (e: any) {
      this.logger.warn(`Interfone: tirar_foto da chamada ${idChamada} falhou: ${e?.message ?? e}`);
      return { ok: false, motivo: 'falhou' };
    }
  }

  // ─────────────────────────────────────────── caça do rosto e botão (30/11)

  /**
   * A escuta ligou na chamada atendida pelo morador (revisão I3: só ele): tenta a foto do rosto em
   * segundo plano até achar (cacador-rosto.ts). Nunca lança.
   */
  iniciarCacaDoRosto(idChamada: number): void {
    try {
      this.cacador.iniciar(idChamada);
    } catch (e: any) {
      this.logger.warn(`Interfone: caça do rosto da chamada ${idChamada} não começou: ${e?.name ?? 'Error'}`);
    }
  }

  /** A escuta acabou: a caça para (a tentativa em curso ainda vale). Nunca lança. */
  pararCacaDoRosto(idChamada: number): void {
    try {
      this.cacador.parar(idChamada);
    } catch {
      /* nada a fazer */
    }
    // A caça pode estar rodando em outra instância: ela confere isto antes da próxima tentativa.
    void (async () => {
      const atual = await this.estadoComp.obter<{ status: StatusRosto }>(chaveCaca(idChamada));
      if (atual?.valor.status === 'procurando') await this.estadoComp.substituirSe(chaveCaca(idChamada), atual.valor, { status: 'sem_rosto' });
    })().catch(() => undefined);
  }

  /** `procurando` / `encontrado` / `sem_rosto` da caça da chamada (desta instância ou de outra); null sem caça. */
  async statusDoRosto(idChamada: number): Promise<StatusRosto | null> {
    const local = this.cacador.status(idChamada);
    if (local) return local;
    try {
      return (await this.estadoComp.obter<{ status: StatusRosto }>(chaveCaca(idChamada)))?.valor.status ?? null;
    } catch {
      return null;
    }
  }

  /**
   * "Tirar foto agora" do morador: fotoDoRosto já (ou a da caça em curso, sem sobrepor), com
   * TIRAR_FOTO_ESPERA_MS entre toques e TIRAR_FOTO_MAX_POR_CHAMADA por chamada. Aprovada → a caça
   * para. Nunca lança; só ok ou o motivo.
   */
  async tirarFotoAgora(idChamada: number): Promise<RespostaTirarFotoAgora> {
    let toque: 'ok' | 'aguarde' | 'limite';
    try {
      toque = await contarComIntervalo(this.estadoComp, `interfone:foto:toques:${idChamada}`, this.agora(), {
        max: TIRAR_FOTO_MAX_POR_CHAMADA,
        intervaloMs: TIRAR_FOTO_ESPERA_MS,
        ttlMs: CACA_LEMBRADA_MS,
      });
    } catch {
      return { ok: false, motivo: 'aguarde' }; // banco com erro: nega (nunca lança)
    }
    if (toque !== 'ok') return { ok: false, motivo: toque };
    const r = await this.rostoSemSobrepor(idChamada);
    if (r.ok) this.cacador.achou(idChamada);
    return r;
  }

  /** Uma tentativa da caça: só com a chamada atendida; a foto já aprovada conta como achada. */
  private async tentativaDaCaca(idChamada: number): Promise<ResultadoTentativa> {
    const c = await this.prisma.interfone_Chamadas.findFirst({ where: { id: idChamada }, select: { estado: true, foto: true } });
    if (!c || c.estado !== 'atendida') return 'parar';
    if (ehFotoDeRosto(c.foto, this.storage)) return 'encontrado';
    // Outra instância parou (fim da escuta, morador abriu) ou achou o rosto: não tenta de novo.
    const espelho = (await this.estadoComp.obter<{ status: StatusRosto }>(chaveCaca(idChamada)))?.valor.status;
    if (espelho === 'encontrado') return 'encontrado';
    if (espelho === 'sem_rosto') return 'parar';
    const r = await this.rostoSemSobrepor(idChamada);
    if (r.ok) return 'encontrado';
    return r.motivo === 'sem_camera' ? 'parar' : 'tentar_de_novo';
  }

  /** fotoDoRosto da chamada, reaproveitando a que já está em curso. Nunca lança. */
  private rostoSemSobrepor(idChamada: number): Promise<RespostaFotoRosto> {
    const emCurso = this.rostoEmCurso.get(idChamada);
    if (emCurso) return emCurso;
    const p: Promise<RespostaFotoRosto> = Promise.resolve()
      .then(() => this.fotoDoRostoComTrava(idChamada))
      .catch((): RespostaFotoRosto => ({ ok: false, motivo: 'falhou' }))
      .finally(() => {
        if (this.rostoEmCurso.get(idChamada) === p) this.rostoEmCurso.delete(idChamada);
      });
    this.rostoEmCurso.set(idChamada, p);
    return p;
  }

  /** A outra instância tirando a foto desta chamada agora: `falhou` (a caça tenta de novo; o botão, o morador). */
  private async fotoDoRostoComTrava(idChamada: number): Promise<RespostaFotoRosto> {
    const chave = `interfone:foto:emcurso:${idChamada}`;
    if (!(await adquirirJanela(this.estadoComp, chave, Date.now(), ROSTO_TRAVA_MS))) return { ok: false, motivo: 'falhou' };
    try {
      return await this.fotoDoRosto(idChamada);
    } finally {
      await this.estadoComp.remover(chave).catch(() => undefined);
    }
  }

  /** Tentativas da troca atômica da foto (cada uma relê a coluna). */
  private static readonly TROCA_TENTATIVAS = 5;

  /**
   * Troca atômica da foto da chamada pela aprovada `url`: lê a coluna e grava só se ela ainda for a
   * lida (`updateMany where foto = atual`); se outro escritor (o snapshot do começo, outro
   * tirar_foto) mexeu no meio, relê e tenta de novo. Quem sai da coluna é apagado do bucket, menos
   * se um pedido da chamada ainda a usa (o pedido nunca muda de foto). Sem conseguir, apaga a própria `url` (nada
   * fica órfão fora da retenção) e devolve false.
   */
  private async trocarFoto(idChamada: number, url: string): Promise<boolean> {
    for (let i = 0; i < InterfoneFotoService.TROCA_TENTATIVAS; i++) {
      const atual = (await this.prisma.interfone_Chamadas.findFirst({ where: { id: idChamada }, select: { foto: true } }))?.foto ?? null;
      if (atual === url) return true;
      const w = await this.prisma.interfone_Chamadas.updateMany({ where: { id: idChamada, foto: atual }, data: { foto: url } });
      if (w.count !== 1) continue;
      // Auditoria M2 (01/12): a foto do pedido é a que o morador recebeu e aprovou — nunca é trocada
      // (nem por tirar_foto, nem pela caça, nem pelo botão). Ainda usada por um pedido, a antiga fica no
      // bucket (a retenção dos pedidos a apaga); só a que ninguém mais usa é apagada agora.
      if (atual && !(await this.usadaEmPedido(idChamada, atual))) await this.apagar(atual);
      return true;
    }
    this.logger.warn(`Interfone: foto aprovada da chamada ${idChamada} não gravada (coluna mudando sem parar).`);
    await this.apagar(url);
    return false;
  }

  /** A foto ainda é a de algum pedido da chamada? Na dúvida (banco com erro), sim: não apaga. */
  private async usadaEmPedido(idChamada: number, url: string): Promise<boolean> {
    try {
      return !!(await this.prisma.interfone_Pedidos.findFirst({ where: { id_chamada: idChamada, foto: url }, select: { id: true } }));
    } catch {
      return true;
    }
  }

  /** Apaga do bucket (só dentro de interfone/); nunca lança. */
  private async apagar(url: string): Promise<void> {
    try {
      await this.storage?.deleteUrl(url, PREFIXOS_FOTO_INTERFONE);
    } catch (e: any) {
      this.logger.warn(`Interfone: foto não apagada do bucket: ${e?.name ?? 'Error'}`);
    }
  }

  /**
   * Fotos de chamadas com mais de `dias`: apaga do bucket (só dentro de
   * interfone/) e zera a coluna. Lotes por id; arquivo que falha fica para a
   * próxima passada.
   */
  async tickFotos(dias = FOTO_INTERFONE_RETENCAO_DIAS): Promise<number> {
    if (!this.storage) return 0;
    const limite = new Date(this.agora() - dias * DIA_MS);
    let cursor = 0;
    let apagadas = 0;
    for (;;) {
      const lote = await this.prisma.interfone_Chamadas.findMany({
        where: { id: { gt: cursor }, created_at: { lt: limite }, foto: { not: null } },
        select: { id: true, foto: true },
        orderBy: { id: 'asc' },
        take: LOTE_FOTOS,
      });
      if (!lote.length) break;
      for (const c of lote) {
        cursor = c.id;
        try {
          if (!(await this.storage.deleteUrl(c.foto, PREFIXOS_FOTO_INTERFONE))) continue;
          await this.prisma.interfone_Chamadas.update({ where: { id: c.id }, data: { foto: null } });
          apagadas++;
        } catch (e: any) {
          this.logger.warn(`Interfone: foto da chamada ${c.id} não apagada: ${e?.message ?? e}`);
        }
      }
      if (lote.length < LOTE_FOTOS) break;
    }
    // A foto também é copiada no pedido (fotoDoRosto grava as duas): sem isto ela ficava para sempre.
    apagadas += await this.apagarFotosDosPedidos({ created_at: { lt: limite } });
    return apagadas;
  }

  /**
   * Fotos de pedidos que casam com `filtro` (e têm foto): apaga do bucket (só interfone/) e zera a
   * coluna. A mesma URL da chamada já apagada não falha (deleteUrl de objeto ausente). Lotes por id.
   */
  private async apagarFotosDosPedidos(filtro: Record<string, unknown>): Promise<number> {
    if (!this.storage) return 0;
    let cursor = 0;
    let apagadas = 0;
    for (;;) {
      const lote = await this.prisma.interfone_Pedidos.findMany({
        where: { id: { gt: cursor }, foto: { not: null }, ...filtro },
        select: { id: true, foto: true },
        orderBy: { id: 'asc' },
        take: LOTE_FOTOS,
      });
      if (!lote.length) break;
      for (const p of lote) {
        cursor = p.id;
        try {
          if (!(await this.storage.deleteUrl(p.foto, PREFIXOS_FOTO_INTERFONE))) continue;
          await this.prisma.interfone_Pedidos.update({ where: { id: p.id }, data: { foto: null } });
          apagadas++;
        } catch (e: any) {
          this.logger.warn(`Interfone: foto do pedido ${p.id} não apagada: ${e?.message ?? e}`);
        }
      }
      if (lote.length < LOTE_FOTOS) break;
    }
    return apagadas;
  }

  /**
   * Foto de chamada que NÃO abriu o portão e não tem visita vinculada, com mais de `horas` (R-lgpd,
   * ruling revisto 30/11): ninguém entrou por ela. Fica a foto (retenção normal) da chamada que
   * abriu — `porta_aberta_em`, ou um evento `interfone:portaria|morador:<id>` / `interfone:pedido:<id
   * do pedido dela>` (entregador e morador inclusive, com ou sem Pessoa) — e da que tem um pedido
   * com `id_visita`: o dono quer ver a foto no evento depois.
   * Apaga a da chamada e as dos pedidos dela (sem visita). Devolve as fotos de chamada apagadas.
   */
  async tickFotosSemVisita(horas = FOTO_SEM_VISITA_RETENCAO_HORAS): Promise<number> {
    if (!this.storage) return 0;
    const limite = new Date(this.agora() - horas * 3_600_000);
    let cursor = 0;
    let apagadas = 0;
    for (;;) {
      const lote = await this.prisma.interfone_Chamadas.findMany({
        // A chamada que abriu o portão direto (porteiro/central) tem porta_aberta_em: fica.
        where: { id: { gt: cursor }, created_at: { lt: limite }, foto: { not: null }, porta_aberta_em: null },
        select: { id: true, foto: true },
        orderBy: { id: 'asc' },
        take: LOTE_FOTOS,
      });
      if (!lote.length) break;
      cursor = lote[lote.length - 1].id;
      const ids = lote.map((c) => c.id);
      const pedidos = await this.prisma.interfone_Pedidos.findMany({
        where: { id_chamada: { in: ids } },
        select: { id: true, id_chamada: true, id_visita: true },
      });
      const chamadaDoPedido = new Map<number, number>(pedidos.map((p: any) => [Number(p.id), Number(p.id_chamada)]));
      // Abertura gravada para a chamada (portaria/morador) ou para um pedido dela (entregador,
      // portaria virtual) — com ou sem Pessoa: a foto é a do evento.
      const aberturas = await this.prisma.acessos_Facial.findMany({
        where: {
          OR: [
            // Falha de acionamento não abriu o portão: não protege a foto (retenção LGPD).
            { id_chamada: { in: ids }, evento: { not: 'falha_acionamento' } },
            { id_pedido: { in: pedidos.map((p: any) => Number(p.id)) }, evento: { not: 'falha_acionamento' } },
            // Linha antiga OU regravada após P2003 (perde id_chamada/id_pedido, mantém a origem): o
            // marcador no face_id, sem exigir origem NULL.
            {
              face_id: {
                in: [
                  ...ids.flatMap((id) => [marcaPortariaInterfone(id), marcaMoradorInterfone(id)]),
                  ...pedidos.map((p: any) => marcaPedidoInterfone(Number(p.id))),
                ],
              },
            },
          ],
        },
        select: { id_chamada: true, id_pedido: true, face_id: true },
      });
      const vinculadas = new Set<number>(pedidos.filter((p: any) => p.id_visita != null).map((p: any) => Number(p.id_chamada)));
      for (const a of aberturas as any[]) {
        if (a.id_chamada != null) { vinculadas.add(Number(a.id_chamada)); continue; }
        if (a.id_pedido != null && chamadaDoPedido.has(Number(a.id_pedido))) { vinculadas.add(chamadaDoPedido.get(Number(a.id_pedido))!); continue; }
        const o = origemDoAcesso(a.face_id);
        if (o?.tipo === 'portaria_interfone' || o?.tipo === 'morador_interfone') vinculadas.add(o.idChamada);
        if (o?.tipo === 'pedido_interfone' && chamadaDoPedido.has(o.idPedido)) vinculadas.add(chamadaDoPedido.get(o.idPedido)!);
      }
      for (const c of lote) {
        if (vinculadas.has(c.id)) continue;
        try {
          if (!(await this.storage.deleteUrl(c.foto, PREFIXOS_FOTO_INTERFONE))) continue;
          await this.prisma.interfone_Chamadas.update({ where: { id: c.id }, data: { foto: null } });
          apagadas++;
          await this.apagarFotosDosPedidos({ id_chamada: c.id, id_visita: null });
        } catch (e: any) {
          this.logger.warn(`Interfone: foto da chamada ${c.id} (sem visita) não apagada: ${e?.message ?? e}`);
        }
      }
      if (lote.length < LOTE_FOTOS) break;
    }
    if (apagadas) this.logger.log(`Interfone: ${apagadas} foto(s) de chamada sem visita apagada(s) depois de ${horas} h.`);
    return apagadas;
  }

  /** Transcrição da conversa com a IA (as falas) com mais de `dias`: zerada (R-lgpd). Resumo e métricas ficam. */
  async tickTranscricao(dias = IA_TRANSCRICAO_RETENCAO_DIAS): Promise<number> {
    const limite = new Date(this.agora() - dias * DIA_MS);
    let cursor = 0;
    let apagadas = 0;
    for (;;) {
      const lote = await this.prisma.interfone_Chamadas.findMany({
        where: { id: { gt: cursor }, created_at: { lt: limite }, ia_transcricao: { not: null } },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: LOTE_IA,
      });
      if (!lote.length) break;
      cursor = lote[lote.length - 1].id;
      const r = await this.prisma.interfone_Chamadas.updateMany({
        where: { id: { in: lote.map((c) => c.id) } },
        data: { ia_transcricao: null },
      });
      apagadas += r.count;
      if (lote.length < LOTE_IA) break;
    }
    if (apagadas) this.logger.log(`Interfone: transcrição da IA apagada em ${apagadas} chamada(s) com mais de ${dias} dias.`);
    return apagadas;
  }

  /**
   * Conversa da IA no portão (LGPD): em chamadas com mais de `dias`, zera
   * `ia_resumo`, `ia_transcricao` e `ia_metricas`. O resto da chamada
   * (resultado, classificação, quem atendeu, a marca `ia_iniciada_em`) fica.
   * Nos pedidos ao morador com mais de `dias` (qualquer estado, inclusive
   * negado/expirado), zera o `documento` e a `empresa` que o visitante disse
   * (revisão final, I3). Lotes por id; não depende do bucket. Devolve as linhas
   * limpas (chamadas + pedidos).
   */
  async tickIa(dias = IA_INTERFONE_RETENCAO_DIAS): Promise<number> {
    const limite = new Date(this.agora() - dias * DIA_MS);
    let cursor = 0;
    let apagadas = 0;
    for (;;) {
      const lote = await this.prisma.interfone_Chamadas.findMany({
        where: {
          id: { gt: cursor },
          created_at: { lt: limite },
          OR: [{ ia_resumo: { not: null } }, { ia_transcricao: { not: null } }, { ia_metricas: { not: null } }],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: LOTE_IA,
      });
      if (!lote.length) break;
      cursor = lote[lote.length - 1].id;
      const r = await this.prisma.interfone_Chamadas.updateMany({
        where: { id: { in: lote.map((c) => c.id) } },
        data: { ia_resumo: null, ia_transcricao: null, ia_metricas: null },
      });
      apagadas += r.count;
      if (lote.length < LOTE_IA) break;
    }
    if (apagadas) this.logger.log(`Interfone: conversa da IA apagada em ${apagadas} chamada(s) com mais de ${dias} dias.`);
    const pedidos = await this.limparDadosDosPedidos(limite);
    if (pedidos) this.logger.log(`Interfone: pedido(s) anonimizado(s) (nome em iniciais, sem motivo, recado, documento e empresa): ${pedidos}, com mais de ${dias} dias.`);
    const alertas = await this.limparAlertasDaIa(limite);
    if (alertas) this.logger.log(`Interfone: texto da conversa tirado de ${alertas} alerta(s) da portaria virtual com mais de ${dias} dias.`);
    return apagadas + pedidos + alertas;
  }

  /**
   * Pedidos ao morador criados antes de `limite`, em lotes por id (C07/C12, 12/12). A política promete
   * apagar a conversa em 90 dias, e o motivo (às vezes de saúde) e o recado são trechos dela: saem com o
   * documento e a empresa. O nome dito vira iniciais e o nome ouvido sai — fica o registro de que
   * alguém pediu entrada, quando, para qual unidade e o resultado (registro de acesso, como o da
   * visita). `respondido_por_nome` fica: é a auditoria de quem autorizou ou negou. `anonimizado_em`
   * marca a linha feita (cada uma passa uma vez só, qualquer estado).
   */
  private async limparDadosDosPedidos(limite: Date): Promise<number> {
    let cursor = 0;
    let limpos = 0;
    const agora = new Date(this.agora());
    for (;;) {
      const lote = await this.prisma.interfone_Pedidos.findMany({
        where: { id: { gt: cursor }, created_at: { lt: limite }, anonimizado_em: null },
        select: { id: true, nome_falado: true },
        orderBy: { id: 'asc' },
        take: LOTE_IA,
      });
      if (!lote.length) break;
      cursor = lote[lote.length - 1].id;
      // Um updateMany por iniciais (não um update por linha): poucas combinações por lote.
      const porIniciais = new Map<string, number[]>();
      for (const p of lote) {
        const ini = iniciaisDoNome(p.nome_falado);
        porIniciais.set(ini, [...(porIniciais.get(ini) ?? []), p.id]);
      }
      for (const [ini, ids] of porIniciais) {
        const r = await this.prisma.interfone_Pedidos.updateMany({
          where: { id: { in: ids } },
          data: {
            nome_falado: ini,
            nome_ouvido: null,
            motivo: null,
            mensagem: null,
            documento: null,
            empresa: null,
            // C06: a cópia da prova no pedido; a declaração (Consentimentos_Terceiros.prova) guarda a sua.
            consentimento_prova: null,
            anonimizado_em: agora,
          },
        });
        limpos += r.count;
      }
      if (lote.length < LOTE_IA) break;
    }
    return limpos;
  }

  /**
   * C07 (12/12): a chamada classificada como suspeita (e a emergência) copia o resumo da IA para
   * Guarita_Alertas.descricao, que não tinha prazo — a cópia anulava os 90 dias do resumo. Depois do
   * prazo a descrição vira a frase padrão; o alerta (tipo, portão, hora, id da chamada em `dados`)
   * continua como registro de segurança.
   */
  private async limparAlertasDaIa(limite: Date): Promise<number> {
    let limpos = 0;
    for (const tipo of ['ia_suspeita', 'ia_urgente'] as const) {
      const padrao = descricaoAlertaIaExpurgada(tipo);
      const r = await this.prisma.guarita_Alertas.updateMany({
        where: { tipo, created_at: { lt: limite }, descricao: { not: padrao } },
        data: { descricao: padrao },
      });
      limpos += r.count;
    }
    return limpos;
  }

  /**
   * Rotina diária de retenção (fotos e conversa da IA). Uma falha não impede a
   * outra; com falha, a exceção sobe para o lock não marcar a passada e a
   * próxima hora tentar de novo.
   */
  async tickRetencao(): Promise<void> {
    let erro: unknown = null;
    for (const passo of [() => this.tickFotos(), () => this.tickFotosSemVisita(), () => this.tickIa(), () => this.tickTranscricao()]) {
      try {
        await passo();
      } catch (e) {
        erro ??= e;
      }
    }
    if (erro) throw erro;
  }
}
