import { ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { idFuncionarioPortariaDoToken, idUsuarioDoToken } from '../../auth/usuario-do-token.util';
import { executarComLock } from '../../common/lock-distribuido';
import { StorageService } from '../../common/storage/storage.service';
import { OcorrenciasService } from '../../ocorrencias/ocorrencias.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { PASTA_FOTO_AVISO } from './pasta-foto';
import { DadosDoTexto, TipoAviso, areaFechada, dentroDaFaixa, textoDoAviso } from './regras';

const MIN = 60_000;
export const SEM_IMAGEM_MS = 2 * MIN;
/** Depois de resolvido, a mesma câmera não repete o mesmo aviso por este tempo. */
export const SILENCIO_MS = 30 * MIN;
/** Aberto sem leitura nova por este tempo: a próxima é outra situação. */
const VALIDADE_MS = 30 * MIN;
/** Aviso que nasceu e ficou sem foto (envio falhou) pede de novo só enquanto é recente. */
const PEDIR_FOTO_ATE_MS = 2 * MIN;
/** O acesso liberado antes de as pessoas cruzarem, mais a janela que o agente conta (12 s). */
const JANELA_CARONA_MS = 25_000;
const RETENCAO_DIAS = 30;
const DIA_MS = 24 * 60 * MIN;

/** O que a câmera viu. Durações, e não horários: o relógio que vale é o do servidor. */
export interface Leitura {
  /** Há alguém agora. */
  pessoa?: boolean;
  /** Há quanto tempo a pessoa está ali, sem interrupção. */
  ha_ms?: number;
  /** Pessoas que passaram na linha na última janela (câmera IP). */
  cruzou?: number;
  /** Há quanto tempo a câmera não responde. Ausente = está respondendo. */
  sem_imagem_ms?: number;
}

export interface RespostaLeitura {
  aviso: number | null;
  quer_foto: boolean;
}

const NADA: RespostaLeitura = { aviso: null, quer_foto: false };
const PUBLICO = {
  id: true, id_camera: true, camera_nome: true, tipo: true, texto: true, foto: true, situacao: true, criado_em: true,
  ultima_em: true, resolvido_em: true, resolvido_por: true, id_ocorrencia: true,
} as const;

/** Decide, guarda e conta os avisos do Monitoramento. Quem lê a câmera (agente ou console) só informa o que viu. */
@Injectable()
export class AvisosService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AvisosService.name);
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeGateway,
    private readonly ocorrencias: OcorrenciasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  onModuleInit(): void {
    if (process.env['NODE_ENV'] === 'test') return;
    const tick = () => void executarComLock(this.prisma, 'monitoramento:retencao', () => this.expurgar(), { intervaloMinimoMs: DIA_MS });
    this.timers = [setTimeout(tick, 8 * MIN), setInterval(tick, 60 * MIN)];
  }

  onModuleDestroy(): void {
    this.timers.forEach((t) => clearTimeout(t));
  }

  async leitura(idCondominio: number, idCamera: number, l: Leitura, agora = new Date()): Promise<RespostaLeitura> {
    const cam = await this.prisma.monitoramento_Cameras.findFirst({
      where: { id: idCamera, id_condominio: idCondominio },
      include: { area: { select: { nome: true, horarios: true } } },
    });
    if (!cam) throw new NotFoundException('Câmera não encontrada.');

    const semImagemMs = duracao(l.sem_imagem_ms);
    const semImagem = l.sem_imagem_ms !== undefined;
    const desde = semImagem ? (cam.sem_imagem_desde ?? new Date(agora.getTime() - semImagemMs)) : null;
    const mudou = !!desde !== !!cam.sem_imagem_desde;
    if (mudou || !cam.visto_em || agora.getTime() - cam.visto_em.getTime() > 20_000) {
      await this.prisma.monitoramento_Cameras.updateMany({ where: { id: cam.id }, data: { visto_em: agora, sem_imagem_desde: desde } });
    }
    if (desde) {
      if (!cam.avisar_sem_imagem || agora.getTime() - desde.getTime() < SEM_IMAGEM_MS) return NADA;
      await this.abrir(cam, 'sem_imagem', {}, agora, desde);
      return NADA; // não há de onde tirar a foto
    }
    if (mudou) await this.encerrar({ chave_aberta: `${cam.id}:sem_imagem` }, 'voltou', agora, idCondominio);

    if (cam.avisar_carona && cam.id_device_passagem && (l.cruzou ?? 0) > 1) {
      const pessoas = Math.min(99, Math.floor(Number(l.cruzou)));
      const liberados = await this.prisma.acessos_Facial.count({
        where: { id_condominio: idCondominio, id_device: cam.id_device_passagem, evento: { in: ['entrada', 'saida'] }, timestamp: { gte: new Date(agora.getTime() - JANELA_CARONA_MS) } },
      });
      // Sem nenhum acesso no facial, a porta foi aberta por outro caminho (botoeira, interfone): não dá para dizer.
      if (liberados > 0 && pessoas > liberados) return this.abrir(cam, 'carona', { pessoas, liberados }, agora);
    }
    if (!l.pessoa) return NADA;
    const fechada = cam.area && areaFechada(cam.area.horarios, agora);
    if (cam.area && fechada) return this.abrir(cam, 'area_fechada', { area: cam.area.nome, desde: fechada.desde }, agora);
    const haMs = duracao(l.ha_ms);
    if (cam.avisar_parado && haMs >= cam.parado_seg * 1000 && dentroDaFaixa(cam.parado_de, cam.parado_ate, agora)) {
      return this.abrir(cam, 'parado', { segundos: Math.floor(haMs / 1000) }, agora);
    }
    return NADA;
  }

  private async abrir(
    cam: { id: number; id_condominio: number; nome: string },
    tipo: TipoAviso,
    dados: DadosDoTexto,
    agora: Date,
    /** Situação contínua (câmera fora): resolvida uma vez, só volta a avisar se cair de novo. */
    situacaoDesde?: Date,
  ): Promise<RespostaLeitura> {
    const chave = `${cam.id}:${tipo}`;
    const texto = textoDoAviso(tipo, dados).slice(0, 255);
    const aberto = await this.prisma.monitoramento_Avisos.findUnique({ where: { chave_aberta: chave } });
    if (aberto) {
      const parado = agora.getTime() - aberto.ultima_em.getTime();
      if (parado < VALIDADE_MS) {
        if (parado > 10_000) await this.prisma.monitoramento_Avisos.updateMany({ where: { id: aberto.id, situacao: 'aberto' }, data: { ultima_em: agora, texto } });
        return { aviso: aberto.id, quer_foto: !aberto.foto && tipo !== 'sem_imagem' && agora.getTime() - aberto.criado_em.getTime() < PEDIR_FOTO_ATE_MS };
      }
      await this.encerrar({ id: aberto.id }, 'sem_resposta', agora, cam.id_condominio);
    }
    // Cada carona é uma passagem diferente: não silencia.
    if (tipo !== 'carona') {
      const resolvido = await this.prisma.monitoramento_Avisos.findFirst({
        where: {
          id_camera: cam.id, tipo, situacao: { in: ['ok', 'ocorrencia'] },
          resolvido_em: { gte: situacaoDesde ?? new Date(agora.getTime() - SILENCIO_MS) },
        },
        select: { id: true },
      });
      if (resolvido) return NADA;
    }
    try {
      const novo = await this.prisma.monitoramento_Avisos.create({
        data: { id_condominio: cam.id_condominio, id_camera: cam.id, camera_nome: cam.nome, tipo, texto, chave_aberta: chave, criado_em: agora, ultima_em: agora },
        select: { id: true },
      });
      this.contar(cam.id_condominio, novo.id);
      return { aviso: novo.id, quer_foto: tipo !== 'sem_imagem' };
    } catch (e: any) {
      if (e?.code === 'P2002') return NADA; // outro console ou réplica abriu no mesmo instante
      throw e;
    }
  }

  async foto(idCondominio: number, id: number, jpeg: Buffer): Promise<{ ok: boolean }> {
    const onde = { id, id_condominio: idCondominio, foto: null, situacao: 'aberto' };
    if (!(await this.prisma.monitoramento_Avisos.findFirst({ where: onde, select: { id: true } }))) return { ok: false };
    const url = await this.storage.uploadDataUrl(`data:image/jpeg;base64,${jpeg.toString('base64')}`, PASTA_FOTO_AVISO);
    if (!url || !this.storage.ehArquivoDoBucket(url)) return { ok: false };
    const r = await this.prisma.monitoramento_Avisos.updateMany({ where: onde, data: { foto: url } });
    if (r.count === 0) await this.storage.deleteUrl(url, [PASTA_FOTO_AVISO]).catch(() => false); // outra foto chegou antes
    else this.contar(idCondominio, id);
    return { ok: r.count > 0 };
  }

  listar(idCondominio: number, soAbertos: boolean) {
    return this.prisma.monitoramento_Avisos.findMany({
      where: { id_condominio: idCondominio, ...(soAbertos ? { situacao: 'aberto' } : {}) },
      select: PUBLICO,
      orderBy: { id: 'desc' },
      take: soAbertos ? 50 : 100,
    });
  }

  async resolver(idCondominio: number, id: number, corpo: { acao?: unknown; tipo?: unknown; descricao?: unknown }, user: JwtPayload) {
    const aviso = await this.prisma.monitoramento_Avisos.findFirst({ where: { id, id_condominio: idCondominio } });
    if (!aviso) throw new NotFoundException('Aviso não encontrado.');
    const comOcorrencia = corpo?.acao === 'ocorrencia';
    if (comOcorrencia) await this.ocorrencias.exigirCategoria(corpo.tipo);
    const nome = (user?.nome ?? 'Portaria').slice(0, 255);
    // Quem clicar primeiro resolve; o segundo fica sabendo quem foi.
    const r = await this.prisma.monitoramento_Avisos.updateMany({
      where: { id, situacao: 'aberto' },
      data: { situacao: comOcorrencia ? 'ocorrencia' : 'ok', chave_aberta: null, resolvido_em: new Date(), resolvido_por: nome },
    });
    if (r.count === 0) {
      const atual = await this.prisma.monitoramento_Avisos.findFirst({ where: { id }, select: { resolvido_por: true } });
      throw new ConflictException(atual?.resolvido_por ? `Este aviso já foi resolvido por ${atual.resolvido_por}.` : 'Este aviso já foi encerrado.');
    }
    let idOcorrencia: number | null = null;
    if (comOcorrencia) {
      try {
        idOcorrencia = await this.registrarOcorrencia(aviso, corpo, user);
      } catch (e) {
        // O aviso volta a pedir ação. A chave pode já ser de outro aviso igual: aí este fica sem ela.
        const volta = { situacao: 'aberto', resolvido_em: null, resolvido_por: null };
        await this.prisma.monitoramento_Avisos
          .updateMany({ where: { id }, data: { ...volta, chave_aberta: aviso.chave_aberta } })
          .catch(() => this.prisma.monitoramento_Avisos.updateMany({ where: { id }, data: volta }));
        throw e;
      }
    }
    this.contar(idCondominio, id);
    await this.auditoria.registrar({
      id_condominio: idCondominio, usuario_nome: nome, acao: 'STATUS', modulo: 'monitoramento', entidade_id: id,
      descricao: `${comOcorrencia ? 'Registrou ocorrência do' : 'Conferiu o'} aviso "${aviso.texto}" (${aviso.camera_nome})`,
    });
    return { ok: true, id_ocorrencia: idOcorrencia };
  }

  private async registrarOcorrencia(
    aviso: { id: number; id_condominio: number; texto: string; camera_nome: string; foto: string | null },
    corpo: { tipo?: unknown; descricao?: unknown },
    user: JwtPayload,
  ): Promise<number> {
    const escrita = typeof corpo.descricao === 'string' ? corpo.descricao.trim().slice(0, 2000) : '';
    const idUser = idUsuarioDoToken(user);
    const idPorteiro = idFuncionarioPortariaDoToken(user);
    const oc = await this.ocorrencias.create(
      { descricao: escrita || `${aviso.texto} (${aviso.camera_nome})`, tipo: Number(corpo.tipo), id_condominio: aviso.id_condominio, ...(idUser ? { user: Number(idUser) } : {}) } as any,
      idPorteiro ? { origem: 'portaria', id_funcionario_portaria: idPorteiro } : undefined,
    );
    await this.prisma.monitoramento_Avisos.updateMany({ where: { id: aviso.id }, data: { id_ocorrencia: oc.id } });
    // A foto do aviso some em 30 dias; a ocorrência fica com uma cópia. Sem a cópia, a ocorrência vale do mesmo jeito.
    try {
      const bytes = aviso.foto && (await this.storage.lerArquivoBytes(aviso.foto));
      const copia = bytes && (await this.storage.uploadDataUrl(`data:image/jpeg;base64,${bytes.toString('base64')}`, 'ocorrencias'));
      if (copia && this.storage.ehArquivoDoBucket(copia)) await this.prisma.ocorrencias.update({ where: { id: oc.id }, data: { anexos: copia } });
    } catch (e: any) {
      this.logger.warn(`Ocorrência ${oc.id}: foto do aviso não copiada: ${e?.message ?? e}`);
    }
    return oc.id;
  }

  /** Apaga avisos e fotos com mais de 30 dias. false = ficou algo para a próxima hora. */
  async expurgar(agora = new Date()): Promise<boolean> {
    const antes = new Date(agora.getTime() - RETENCAO_DIAS * DIA_MS);
    let cursor = 0;
    let completo = true;
    try {
      for (;;) {
        const velhos = await this.prisma.monitoramento_Avisos.findMany({
          where: { criado_em: { lt: antes }, id: { gt: cursor } }, select: { id: true, foto: true }, orderBy: { id: 'asc' }, take: 200,
        });
        if (!velhos.length) return completo;
        cursor = velhos[velhos.length - 1].id;
        const apagar: number[] = [];
        for (const v of velhos) {
          if (!v.foto || (await this.storage.deleteUrl(v.foto, [PASTA_FOTO_AVISO]))) apagar.push(v.id);
          else completo = false; // a linha é o que lembra que a foto existe: fica até a foto sair
        }
        await this.prisma.monitoramento_Avisos.deleteMany({ where: { id: { in: apagar } } });
      }
    } catch (e: any) {
      this.logger.error(`Retenção dos avisos do Monitoramento falhou: ${e?.message ?? e}`);
      return false;
    }
  }

  private async encerrar(onde: { id: number } | { chave_aberta: string }, situacao: string, agora: Date, idCondominio: number): Promise<void> {
    const r = await this.prisma.monitoramento_Avisos.updateMany({ where: { ...onde, situacao: 'aberto' }, data: { situacao, chave_aberta: null, resolvido_em: agora } });
    if (r.count) this.contar(idCondominio, null);
  }

  /** Só diz que mudou: o console busca a lista (a foto sai assinada pela API). */
  private contar(idCondominio: number, id: number | null): void {
    try {
      this.realtime.emitirPortaria(idCondominio, 'monitoramento:aviso', { id });
    } catch {
      /* o console consulta de tempos em tempos */
    }
  }
}

function duracao(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 30 * DIA_MS) : 0;
}
