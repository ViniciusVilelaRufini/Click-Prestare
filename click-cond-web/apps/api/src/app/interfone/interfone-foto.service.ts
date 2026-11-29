import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { executarComLock } from '../common/lock-distribuido';
import { AgentBridgeService } from '../facial/agent-bridge.service';
import { temCapacidade } from '../facial/fabricantes';
import type { CapturadorFotoInterfone } from './interfone.service';
import { DetectorRekognition, PASTA_FOTO_ROSTO, conferirFoto } from './foto-rosto';
import type { DetectorRostos, MotivoRosto } from './foto-rosto';

/** Resposta de `tirar_foto` à IA: só ok ou o motivo (nunca imagem nem dados do rosto). */
export type RespostaFotoRosto = { ok: true } | { ok: false; motivo: MotivoRosto | 'sem_camera' | 'falhou' };

/** Foto do visitante: apagada depois disto (Global Constraints). */
export const FOTO_INTERFONE_RETENCAO_DIAS = 90;
/** Resumo, transcrição e métricas da conversa com a IA no portão: apagados depois disto (LGPD). */
export const IA_INTERFONE_RETENCAO_DIAS = 90;
/** Só apaga objetos que o interfone gravou. */
export const PREFIXOS_FOTO_INTERFONE: readonly string[] = ['interfone/'];
const DIA_MS = 24 * 3_600_000;
const FOTOS_VERIFICA_MS = 3_600_000;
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

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly agent?: AgentBridgeService,
    @Optional() private readonly storage?: StorageService,
  ) {}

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
   * recorte centralizado sobe em `interfone/rosto/` e passa a ser a foto da chamada (e dos pedidos
   * dela que tinham a anterior); a anterior é apagada do bucket. A pasta é a marca da foto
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

  /** Tentativas da troca atômica da foto (cada uma relê a coluna). */
  private static readonly TROCA_TENTATIVAS = 5;

  /**
   * Troca atômica da foto da chamada pela aprovada `url`: lê a coluna e grava só se ela ainda for a
   * lida (`updateMany where foto = atual`); se outro escritor (o snapshot do começo, outro
   * tirar_foto) mexeu no meio, relê e tenta de novo. Quem sai da coluna é apagado do bucket e os
   * pedidos da chamada que a tinham passam para a nova. Sem conseguir, apaga a própria `url` (nada
   * fica órfão fora da retenção) e devolve false.
   */
  private async trocarFoto(idChamada: number, url: string): Promise<boolean> {
    for (let i = 0; i < InterfoneFotoService.TROCA_TENTATIVAS; i++) {
      const atual = (await this.prisma.interfone_Chamadas.findFirst({ where: { id: idChamada }, select: { foto: true } }))?.foto ?? null;
      if (atual === url) return true;
      const w = await this.prisma.interfone_Chamadas.updateMany({ where: { id: idChamada, foto: atual }, data: { foto: url } });
      if (w.count !== 1) continue;
      if (atual) {
        await this.prisma.interfone_Pedidos.updateMany({ where: { id_chamada: idChamada, foto: atual }, data: { foto: url } });
        await this.apagar(atual);
      }
      return true;
    }
    this.logger.warn(`Interfone: foto aprovada da chamada ${idChamada} não gravada (coluna mudando sem parar).`);
    await this.apagar(url);
    return false;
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
    if (pedidos) this.logger.log(`Interfone: documento/empresa apagados em ${pedidos} pedido(s) com mais de ${dias} dias.`);
    return apagadas + pedidos;
  }

  /** Documento e empresa ditos ao interfone, nos pedidos criados antes de `limite`, em lotes por id. */
  private async limparDadosDosPedidos(limite: Date): Promise<number> {
    let cursor = 0;
    let limpos = 0;
    for (;;) {
      const lote = await this.prisma.interfone_Pedidos.findMany({
        where: {
          id: { gt: cursor },
          created_at: { lt: limite },
          OR: [{ documento: { not: null } }, { empresa: { not: null } }],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: LOTE_IA,
      });
      if (!lote.length) break;
      cursor = lote[lote.length - 1].id;
      const r = await this.prisma.interfone_Pedidos.updateMany({
        where: { id: { in: lote.map((p) => p.id) } },
        data: { documento: null, empresa: null },
      });
      limpos += r.count;
      if (lote.length < LOTE_IA) break;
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
    for (const passo of [() => this.tickFotos(), () => this.tickIa()]) {
      try {
        await passo();
      } catch (e) {
        erro ??= e;
      }
    }
    if (erro) throw erro;
  }
}
