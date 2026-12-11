import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../common/mail/mail.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { comLock, executarComLock } from '../common/lock-distribuido';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela } from '../interfone/estado-interfone';
import { ResponsaveisService } from './responsaveis.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CargaAlarme, CargaFimAlarme, MotivoFimAlarme, ehIos } from './alarme-cargas';
import {
  AlarmeDetalhe,
  AlarmeDoDia,
  EstadoAlarme,
  JANELA_LEGADO_MS,
  JANELA_POS_CIENTE_MS,
  JANELA_POS_ESGOTADO_MS,
  LIMITE_POR_RODADA,
  MAX_CASCATAS_POR_HORA,
  MAX_TESTES_POR_HORA,
  MAX_TOQUES_PESSOA_HORA,
  MotivoAlarme,
  Negado,
  PASSO_ESPERA,
  PASSO_INDIVIDUAL_MS,
  PASSO_TODOS,
  TICK_MS,
  TOQUE_MIN_INTERVALO_PESSOA_MS,
  FASE_TODOS_MS,
  ESPERA_CURTA_MS,
  ESPERA_TOQUE_RODADA_MS,
  LIMITE_EMERGENCIA,
  isentoDoTetoPorHora,
  chaveDoAlertaGuarita,
  rodadaDaEmergencia,
  duracaoDoPasso,
  ehPassoIndividual,
  esperaEmergenciaMs,
  lerFila,
  proximoEm,
  proximoPasso,
} from './alarme-regras';

import type { AlarmesDoPlantao } from './alarme-plantao.tipos';
export type { AlarmeDetalhe, AlarmeDoDia, EstadoAlarme, MotivoAlarme, Negado } from './alarme-regras';

export interface EntradaAlarme {
  idCondominio: number;
  motivo: Exclude<MotivoAlarme, 'teste'>;
  /** O mesmo fato (ex.: `alarme:panico:device:10`): a mesma chave não vira outro alarme. */
  chave: string;
  titulo: string;
  corpo: string;
  origem?: { tipo: 'guarita_alerta' | 'chamada'; id: number };
  /** Hora do fato, para o "Quando" do e-mail; sem ela, `agora`. */
  quando?: Date;
}

export type ResultadoAcionar = 'tocando' | 'legado' | 'absorvido' | 'sem_responsavel' | 'erro';
/** `entregues`: avisos comuns (push/e-mail) que saíram a quem tem app antigo nesta chamada. */
export interface ResultadoAcionarDetalhado {
  resultado: ResultadoAcionar;
  entregues: number;
}
const R = (resultado: ResultadoAcionar, entregues = 0): ResultadoAcionarDetalhado => ({ resultado, entregues });

interface Aparelho {
  id_user: number;
  fcm_token: string;
  plataforma: string | null;
  alarme_critico: number | null;
}

interface Pessoa {
  id: number;
  name: string | null;
  email: string | null;
  fcm_token: string | null;
  interfone_receber?: number | null;
  /** Aparelhos com o alarme (alarme_versao >= 1). Vazio = legado (push comum + e-mail de hoje). */
  aparelhos: Aparelho[];
}

interface LinhaAlarme {
  id: number;
  id_condominio: number;
  motivo: string;
  chave: string;
  titulo: string;
  corpo: string;
  origem_tipo: string | null;
  origem_id: number | null;
  fila: string;
  passo: number;
  proximo_em: Date;
  passo_iniciado_em: Date;
  repeticoes: number;
  ciente_em: Date | null;
  ciente_por: number | null;
  ciente_nome: string | null;
  encerrado_em: Date | null;
  encerrado_motivo: string | null;
  created_at: Date;
}

const UMA_HORA_MS = 60 * 60_000;
const UM_DIA_MS = 24 * UMA_HORA_MS;

const FMT_QUANDO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const umaLinha = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cortar = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/**
 * Alarme de plantão que acorda, com "Ciente" e cascata (spec 5.2–5.6). O estado vive no banco
 * (`Plantao_Alarmes` + `Plantao_Alarmes_Toques`): sobrevive a deploy e roda com 2 réplicas (laço com
 * lock + escritas condicionais). Quem tem app antigo (alarme_versao = 0) recebe na hora o que recebe hoje.
 */
@Injectable()
export class AlarmePlantaoService implements OnModuleInit, OnModuleDestroy, AlarmesDoPlantao {
  private readonly logger = new Logger(AlarmePlantaoService.name);
  private intervalo?: ReturnType<typeof setInterval>;
  private readonly estado: EstadoCompartilhado;
  /** Envios em segundo plano (e-mail do "todos", fim do visto/cancelamento): fora do lock do laço. */
  private readonly pendentes = new Set<Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly responsaveis: ResponsaveisService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    @Optional() private readonly auditoria?: AuditoriaService,
    /** Ciente: avisa a central (`alerta:visto`) para a sirene dos operadores parar. */
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  /** Espera os envios em segundo plano (testes e desligamento). Nunca lança. */
  async ociosos(): Promise<void> {
    while (this.pendentes.size) await Promise.allSettled([...this.pendentes]);
  }

  private emSegundoPlano(rotulo: string, fn: () => Promise<unknown>): void {
    const p: Promise<unknown> = Promise.resolve()
      .then(fn)
      .catch((err) => this.logger.warn(`plantão: ${rotulo} falhou: ${err?.message ?? err}`))
      .finally(() => this.pendentes.delete(p));
    this.pendentes.add(p);
  }

  onModuleInit() {
    if (process.env['NODE_ENV'] === 'test') return;
    this.intervalo = setInterval(() => void this.rodada(), TICK_MS);
    this.intervalo.unref?.();
  }

  onModuleDestroy() {
    if (this.intervalo) clearInterval(this.intervalo);
  }

  private get db(): any {
    return this.prisma as any;
  }

  // ─────────────────────────────────────────── acionar

  /**
   * Um fato que pede gente (pânico, porta violada, voz fora, emergência). Nunca lança: falha → 'erro'
   * (o `avisar` cai no caminho antigo).
   */
  async acionar(e: EntradaAlarme, agora: Date = new Date()): Promise<ResultadoAcionar> {
    return (await this.acionarDetalhado(e, agora)).resultado;
  }

  /** O mesmo `acionar`, com quantos avisos comuns saíram (a fachada libera a janela de 1 h se nada saiu). */
  async acionarDetalhado(e: EntradaAlarme, agora: Date = new Date()): Promise<ResultadoAcionarDetalhado> {
    try {
      const daHora = await this.responsaveis.daHora(e.idCondominio, e.motivo === 'emergencia' ? 'emergencia' : 'alarmes', agora);
      const fila = daHora.map((r) => r.idUser);
      if (fila.length === 0) {
        this.logger.warn(`plantão: alarme "${e.titulo}" (${e.chave}) sem responsável no condomínio ${e.idCondominio}`);
        return R('sem_responsavel');
      }
      const r = await comLock(this.prisma as any, `plantao:alarme:${e.idCondominio}:${e.chave}`, () => this.acionarSobLock(e, fila, agora), {
        esperaSegundos: 5,
      });
      // Outra réplica está criando o mesmo fato agora.
      return r.obtido ? r.valor : R('absorvido');
    } catch (err: any) {
      this.logger.error(`plantão: alarme "${e?.titulo}" (${e?.chave}) falhou: ${err?.message ?? err}`);
      return R('erro');
    }
  }

  private async acionarSobLock(e: EntradaAlarme, fila: number[], agora: Date): Promise<ResultadoAcionarDetalhado> {
    let pessoas = await this.pessoas(fila);
    if (pessoas.length === 0) {
      this.logger.warn(`plantão: alarme "${e.titulo}" (${e.chave}) sem responsável alcançável no condomínio ${e.idCondominio}`);
      return R('sem_responsavel');
    }
    const emergencia = e.motivo === 'emergencia';
    // R7 (21): limite suave da emergência, o mesmo do chamar_responsavel — acima de 3 chamadas de
    // emergência em 10 min no condomínio, a cascata só alcança quem não desligou o interfone.
    if (emergencia && e.origem?.tipo === 'chamada' && (await this.acimaDoLimiteSuave(e.idCondominio, e.origem.id, agora))) {
      pessoas = pessoas.filter((p) => Number(p.interfone_receber ?? 1) === 1);
      this.logger.warn(`plantão: limite suave de emergência no condomínio ${e.idCondominio}; alarme só para quem recebe interfone`);
      if (!pessoas.length) return R('legado');
    }
    const nomeCond = await this.nomeDoCondominio(e.idCondominio);
    let legado = pessoas.filter((p) => p.aparelhos.length === 0);
    let alarmaveis = pessoas.filter((p) => p.aparelhos.length > 0);

    // Anti-flood 1: o mesmo fato com um alarme aberto só conta (o app antigo segue a janela de hoje).
    const aberto: LinhaAlarme | null = await this.db.plantao_Alarmes.findFirst({
      where: { id_condominio: e.idCondominio, chave: e.chave, encerrado_em: null },
      orderBy: { id: 'asc' },
    });
    if (aberto) {
      await this.contarRepeticao(aberto, agora);
      // R7 (20): 2ª emergência da mesma chamada com outra descrição → texto novo a quem está tocando.
      if (emergencia && cortar(umaLinha(e.corpo), 255) !== aberto.corpo) await this.novoTextoDaEmergencia(aberto, e.corpo, agora);
      const entregues = emergencia ? 0 : await this.legadoComJanela(aberto.id, aberto.passo, legado, e, nomeCond, agora);
      return R('absorvido', entregues);
    }
    // Anti-flood 2 (R4): depois do Ciente ou do esgotado (10 min), a mesma chave não toca de novo; o app
    // antigo segue exatamente a janela de hoje.
    const recente = await this.dentroDaJanela(e, agora);
    if (recente) {
      await this.contarRepeticao(recente, agora);
      const entregues = emergencia ? 0 : await this.legadoComJanela(recente.id, recente.passo, legado, e, nomeCond, agora);
      return R('absorvido', entregues);
    }

    // R3: cada fato vira o seu alarme; teto de cascatas por hora, com pânico, porta violada e emergência isentos.
    if (alarmaveis.length && !isentoDoTetoPorHora(e.motivo, e.chave)) {
      const naHora = await this.db.plantao_Alarmes.count({
        where: {
          id_condominio: e.idCondominio,
          motivo: { not: 'teste' },
          fila: { not: '[]' },
          created_at: { gte: new Date(agora.getTime() - UMA_HORA_MS) },
        },
      });
      if (naHora >= MAX_CASCATAS_POR_HORA) {
        this.logger.warn(`plantão: teto de ${MAX_CASCATAS_POR_HORA} alarmes/hora no condomínio ${e.idCondominio}; "${e.titulo}" vai só como aviso comum`);
        legado = pessoas;
        alarmaveis = [];
      }
    }

    if (alarmaveis.length === 0) {
      // Emergência sem ninguém com o alarme: o caminho de hoje (InterfoneIaAlertaService) já avisa.
      if (emergencia) return R('legado');
      if (!(await this.pegarJanelaLegado(e, agora))) return R('absorvido');
      const linha = await this.criar(e, [], 0, agora, { encerrado: true });
      const entregues = await this.avisarLegado(linha.id, 0, legado, e, nomeCond, agora);
      if (!entregues) await this.liberarJanelaLegado(e);
      return R('legado', entregues);
    }

    let passo = 0;
    if (emergencia) passo = (await this.deveEsperarChamada(e, agora)) ? PASSO_ESPERA : PASSO_TODOS;
    const linha = await this.criar(e, alarmaveis.map((p) => p.id), passo, agora, {});
    // Toque na hora (o laço só age de novo no re-toque ou no fim do passo), junto com o aviso comum de
    // quem tem app antigo: o SMTP lento desse aviso não pode atrasar o alarme.
    const [entregues] = await Promise.all([
      !emergencia ? this.legadoComJanela(linha.id, passo, legado, e, nomeCond, agora) : Promise.resolve(0),
      passo !== PASSO_ESPERA ? this.entrarNoPasso(linha, passo, agora, alarmaveis, nomeCond) : Promise.resolve(),
    ]);
    this.logger.log(`plantão: alarme #${linha.id} "${e.titulo}" (${e.chave}) tocando no condomínio ${e.idCondominio} (${alarmaveis.length} com alarme, ${legado.length} aviso comum)`);
    return R('tocando', entregues);
  }

  /** Aviso comum a quem tem app antigo, com a janela de hoje (10 min por chave). Nada saiu → libera a janela. */
  private async legadoComJanela(idAlarme: number, passo: number, legado: Pessoa[], e: EntradaAlarme, nomeCond: string, agora: Date): Promise<number> {
    if (!legado.length) return 0;
    if (!(await this.pegarJanelaLegado(e, agora))) return 0;
    const entregues = await this.avisarLegado(idAlarme, passo, legado, e, nomeCond, agora);
    if (!entregues) await this.liberarJanelaLegado(e);
    return entregues;
  }

  private chaveJanelaLegado(e: { idCondominio: number; chave: string }): string {
    return `plantao:alarme-legado:${e.idCondominio}:${e.chave}`;
  }

  private async pegarJanelaLegado(e: EntradaAlarme, agora: Date): Promise<boolean> {
    return adquirirJanela(this.estado, this.chaveJanelaLegado(e), agora.getTime(), JANELA_LEGADO_MS);
  }

  private async liberarJanelaLegado(e: EntradaAlarme): Promise<void> {
    await this.estado.remover(this.chaveJanelaLegado(e)).catch(() => undefined);
  }

  /** R7 (21): esta chamada já passou do limite suave de emergência do condomínio (estado do chamar_responsavel)? */
  private async acimaDoLimiteSuave(idCondominio: number, idChamada: number, agora: Date): Promise<boolean> {
    try {
      const v = (await this.estado.obter<{ em: number; ids: number[] }>(`interfone:ia:emergencia:${idCondominio}`))?.valor;
      if (!v || agora.getTime() - Number(v.em) >= LIMITE_EMERGENCIA.janelaMs) return false;
      const ids = Array.isArray(v.ids) ? v.ids.map(Number) : [];
      return !ids.includes(idChamada) && ids.length >= LIMITE_EMERGENCIA.chamadas;
    } catch {
      return false; // na dúvida, toca
    }
  }

  /** R7 (20): a descrição nova da mesma emergência vai a quem está tocando (respeita o intervalo de re-toque). */
  private async novoTextoDaEmergencia(a: LinhaAlarme, corpo: string, agora: Date): Promise<void> {
    const novo = cortar(umaLinha(corpo), 255);
    await this.db.plantao_Alarmes.updateMany({ where: { id: a.id }, data: { corpo: novo } });
    // Na espera, a chamada do responsável está tocando: só o texto muda.
    if (a.passo === PASSO_ESPERA || a.ciente_em || a.encerrado_em) return;
    await this.tocar({ ...a, corpo: novo }, a.passo, agora, { reenvio: true });
  }

  private async criar(e: EntradaAlarme | { idCondominio: number; motivo: MotivoAlarme; chave: string; titulo: string; corpo: string; origem?: EntradaAlarme['origem'] },
    fila: number[], passo: number, agora: Date, o: { encerrado?: boolean }): Promise<LinhaAlarme> {
    const espera = passo === PASSO_ESPERA ? await this.esperaDoCondominio(e.idCondominio) : 0;
    return this.db.plantao_Alarmes.create({
      data: {
        id_condominio: e.idCondominio,
        motivo: e.motivo,
        chave: cortar(e.chave, 120),
        titulo: cortar(umaLinha(e.titulo), 120),
        corpo: cortar(umaLinha(e.corpo), 255),
        origem_tipo: e.origem?.tipo ?? null,
        origem_id: e.origem?.id ?? null,
        fila: JSON.stringify(fila),
        passo,
        passo_iniciado_em: agora,
        proximo_em: o.encerrado ? agora : proximoEm(passo, agora.getTime(), agora.getTime(), espera),
        repeticoes: 0,
        created_at: agora,
        ...(o.encerrado ? { encerrado_em: agora, encerrado_motivo: 'esgotado' } : {}),
      },
    });
  }

  private async contarRepeticao(a: LinhaAlarme, agora: Date): Promise<void> {
    await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id },
      data: { repeticoes: (a.repeticoes ?? 0) + 1, ultimo_evento_em: agora },
    });
  }

  /** Alarme que tocou, da mesma chave, encerrado há menos de 10 min por Ciente ou esgotado (R4). */
  private async dentroDaJanela(e: EntradaAlarme, agora: Date): Promise<LinhaAlarme | null> {
    const recentes: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
      where: {
        id_condominio: e.idCondominio,
        chave: e.chave,
        fila: { not: '[]' },
        encerrado_motivo: { in: ['ciente', 'esgotado'] },
        encerrado_em: { gte: new Date(agora.getTime() - Math.max(JANELA_POS_CIENTE_MS, JANELA_POS_ESGOTADO_MS)) },
      },
      orderBy: { id: 'desc' },
      take: 1,
    });
    const r = recentes[0];
    if (!r) return null;
    const ha = agora.getTime() - new Date(r.encerrado_em as Date).getTime();
    const janela = r.encerrado_motivo === 'ciente' ? JANELA_POS_CIENTE_MS : JANELA_POS_ESGOTADO_MS;
    return ha < janela ? r : null;
  }

  /**
   * W1 (substitui a espera curta do R7 17): a emergência que nasce de uma chamada só fica em silêncio
   * (PASSO_ESPERA) enquanto a rodada do responsável de emergência está começando (< 5 s, push.tocar
   * saindo) ou já tocou alguém (tocou_ids) dentro da janela do toque. Rodada que não tocou ninguém em
   * 5 s → "todos". Sem rodada e chamada ainda na IA → espera curta: o alerta da IA tira da espera
   * (`sairDaEspera`) ~1,5 s depois se nenhuma rodada começar; o tick, aos 10–15 s, é a rede de segurança.
   */
  private async deveEsperarChamada(e: EntradaAlarme, agora: Date): Promise<boolean> {
    if (e.origem?.tipo !== 'chamada') return false;
    const c = await this.chamadaDaEmergencia(e.origem.id);
    if (!c) return false;
    const rodada = rodadaDaEmergencia(c, agora.getTime(), await this.esperaDoCondominio(e.idCondominio));
    if (rodada === 'tocando' || rodada === 'comecando') return true;
    if (rodada === 'muda') return false;
    return c.estado === 'ia';
  }

  /** Até quando a emergência espera a chamada (W1): fora da IA ou rodada muda → já. */
  private async fimDaEspera(a: LinhaAlarme, ini: number, t: number): Promise<number> {
    const c = a.origem_id ? await this.chamadaDaEmergencia(a.origem_id) : null;
    if (!c || c.estado !== 'ia') return t;
    const espera = await this.esperaDoCondominio(a.id_condominio);
    const rodada = rodadaDaEmergencia(c, t, espera);
    const chamandoEm = c.ia_chamando_em ? new Date(c.ia_chamando_em).getTime() : 0;
    if (rodada === 'tocando') return Math.max(ini + ESPERA_CURTA_MS, chamandoEm + espera);
    if (rodada === 'comecando') return chamandoEm + ESPERA_TOQUE_RODADA_MS;
    if (rodada === 'muda') return t;
    return ini + ESPERA_CURTA_MS;
  }

  private chamadaDaEmergencia(id: number): Promise<{ estado: string; ia_responsavel_motivo: string | null; ia_chamando_em: Date | null; tocou_ids: string | null } | null> {
    return this.db.interfone_Chamadas.findUnique({
      where: { id },
      select: { estado: true, ia_responsavel_motivo: true, ia_chamando_em: true, tocou_ids: true },
    });
  }

  /**
   * W1: o alerta da IA viu que nenhuma rodada de responsável começou (~1,5 s): o alarme da emergência
   * sai da espera e toca todos na hora (escrita condicional -1 → 100). true = saiu agora. Nunca lança.
   */
  async sairDaEspera(idCondominio: number, chave: string): Promise<boolean> {
    try {
      const a: LinhaAlarme | null = await this.db.plantao_Alarmes.findFirst({
        where: { id_condominio: idCondominio, chave, encerrado_em: null, ciente_em: null, passo: PASSO_ESPERA },
        orderBy: { id: 'desc' },
      });
      if (!a) return false;
      return await this.mudarPasso(a, PASSO_TODOS, new Date());
    } catch (err: any) {
      this.logger.warn(`plantão: tirar da espera o alarme ${chave} falhou: ${err?.message ?? err}`);
      return false;
    }
  }

  // ─────────────────────────────────────────── laço

  /**
   * Um tick: só uma réplica por vez; nunca lança. Cada alarme usa o relógio do momento em que é
   * processado (R6). Emergência com chamada: o atendimento é conferido a cada tick (R7).
   */
  async rodada(agora?: Date): Promise<void> {
    try {
      await executarComLock(this.prisma as any, 'plantao:alarmes', async () => {
        const relogio = () => agora ?? new Date();
        const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
          where: { encerrado_em: null, ciente_em: null, proximo_em: { lte: relogio() } },
          orderBy: { proximo_em: 'asc' },
          take: LIMITE_POR_RODADA,
        });
        for (const a of linhas) {
          try {
            await this.processar(a, relogio());
          } catch (err: any) {
            this.logger.error(`plantão: alarme #${a.id} falhou na rodada: ${err?.message ?? err}`);
          }
        }
        const vistos = new Set(linhas.map((l) => l.id));
        const emergencias: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
          where: { encerrado_em: null, ciente_em: null, motivo: 'emergencia', origem_tipo: 'chamada' },
          take: LIMITE_POR_RODADA,
        });
        for (const a of emergencias) {
          if (vistos.has(a.id)) continue;
          try {
            const quem = await this.atendeuEmergencia(a, lerFila(a.fila));
            if (quem) await this.registrarCiente(a, quem.id, quem.nome, 'chamada', relogio());
          } catch (err: any) {
            this.logger.error(`plantão: emergência #${a.id} falhou na rodada: ${err?.message ?? err}`);
          }
        }
      });
    } catch (err: any) {
      this.logger.warn(`plantão: rodada dos alarmes falhou: ${err?.message ?? err}`);
    }
  }

  private async processar(a: LinhaAlarme, agora: Date): Promise<void> {
    const fila = lerFila(a.fila);
    const ini = new Date(a.passo_iniciado_em).getTime();
    const t = agora.getTime();

    // Emergência: um responsável atendeu a chamada (na espera ou já no "todos") → ciente automático.
    if (a.motivo === 'emergencia' && a.origem_tipo === 'chamada') {
      const quem = await this.atendeuEmergencia(a, fila);
      if (quem) {
        await this.registrarCiente(a, quem.id, quem.nome, 'chamada', agora);
        return;
      }
    }

    if (a.passo === PASSO_ESPERA) {
      const fim = await this.fimDaEspera(a, ini, t);
      if (t >= fim) {
        await this.mudarPasso(a, PASSO_TODOS, agora);
        return;
      }
      await this.adiar(a, new Date(Math.min(fim, t + TICK_MS)));
      return;
    }

    // W3: a entrada no passo falhou (ex.: banco passageiro) → refaz o toque de entrada (sem o e-mail).
    if (await this.entradaPerdida(a, t)) await this.entrarNoPasso(a, a.passo, agora, undefined, undefined, { refazendo: true });

    if (ehPassoIndividual(a.passo)) {
      if (t >= ini + PASSO_INDIVIDUAL_MS) {
        if (a.motivo === 'teste') {
          // O teste toca só a própria pessoa: sem cascata, sem e-mail.
          await this.encerrar(a, 'esgotado', agora, 'Teste do alarme encerrado.');
          return;
        }
        const anterior = fila[a.passo];
        const proximo = proximoPasso(a.passo, fila.length);
        const ok = await this.mudarPasso(a, proximo, agora);
        // R1: no "todos" o anterior volta a tocar — nada de "passou". R5: só com o alarme ainda aberto.
        if (ok && proximo !== PASSO_TODOS && anterior && !(await this.disseNaoPosso(a.id, anterior)) && (await this.aberto(a.id))) {
          await this.enviarFim(a, 'passou', 'Alarme passou para o próximo responsável. Toque para ver.', { so: [anterior] });
        }
        return;
      }
      if (await this.adiar(a, proximoEm(a.passo, ini, t, 0))) await this.tocar(a, a.passo, agora, { retoque: true });
      return;
    }

    if (a.passo === PASSO_TODOS) {
      if (t >= ini + FASE_TODOS_MS) {
        await this.esgotar(a, agora);
        return;
      }
      if (await this.adiar(a, proximoEm(PASSO_TODOS, ini, t, 0))) await this.tocar(a, PASSO_TODOS, agora, { retoque: true });
    }
  }

  /**
   * W3: passo individual ou "todos" iniciado há ~5 s ou mais sem nenhum Toque de entrada (canal 'alarme',
   * qualquer resultado, inclusive 'teto'/'falha') neste passo. Teste e passo vencido não refazem.
   */
  private async entradaPerdida(a: LinhaAlarme, t: number): Promise<boolean> {
    if (!(ehPassoIndividual(a.passo) || a.passo === PASSO_TODOS)) return false;
    const ini = new Date(a.passo_iniciado_em).getTime();
    if (t - ini < TICK_MS || t >= ini + duracaoDoPasso(a.passo, 0)) return false;
    const n = await this.db.plantao_Alarmes_Toques.count({ where: { id_alarme: a.id, passo: a.passo, canal: 'alarme' } });
    if (n > 0) return false;
    // Ninguém para tocar (todos disseram "Não posso", sem aparelho com o alarme): nada a refazer.
    return (await this.alvos(a, a.passo)).some((p) => p.aparelhos.length > 0);
  }

  /** Re-agenda sem mudar o passo; só uma rodada consegue (escrita condicional). */
  private async adiar(a: LinhaAlarme, quando: Date): Promise<boolean> {
    const w = await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id, passo: a.passo, proximo_em: a.proximo_em, ciente_em: null, encerrado_em: null },
      data: { proximo_em: quando },
    });
    return w.count === 1;
  }

  /** Muda de passo (condicional) e toca quem é alvo do passo novo. */
  private async mudarPasso(a: LinhaAlarme, novo: number, agora: Date): Promise<boolean> {
    const espera = novo === PASSO_ESPERA ? await this.esperaDoCondominio(a.id_condominio) : 0;
    const proximo = proximoEm(novo, agora.getTime(), agora.getTime(), espera);
    const w = await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id, passo: a.passo, ciente_em: null, encerrado_em: null },
      data: { passo: novo, passo_iniciado_em: agora, proximo_em: proximo },
    });
    if (w.count !== 1) return false;
    const atual: LinhaAlarme = { ...a, passo: novo, passo_iniciado_em: agora, proximo_em: proximo };
    await this.entrarNoPasso(atual, novo, agora);
    return true;
  }

  /** Toque de entrada no passo (+ e-mail uma vez no "todos"). */
  private async entrarNoPasso(a: LinhaAlarme, passo: number, agora: Date, pessoas?: Pessoa[], nomeCond?: string, o: { refazendo?: boolean } = {}): Promise<void> {
    let r: { mortos: boolean };
    try {
      r = await this.tocar(a, passo, agora, { pessoas, nomeCond });
    } catch (err) {
      // W3: o laço refaz a entrada no próximo tick (processar → entradaPerdida), não no re-toque de 30 s.
      await this.db.plantao_Alarmes
        .updateMany({ where: { id: a.id, passo, ciente_em: null, encerrado_em: null }, data: { proximo_em: new Date(agora.getTime() + TICK_MS) } })
        .catch(() => undefined);
      throw err;
    } finally {
      // R6: o e-mail sai em segundo plano, fora do lock do laço (e do prazo da IA). W3: num finally, para
      // uma falha no toque não perder o único e-mail do "todos" (a entrada refeita não reenvia).
      if (passo === PASSO_TODOS && !o.refazendo) this.emSegundoPlano(`e-mail do alarme #${a.id}`, () => this.emailDoTodos(a, pessoas, nomeCond, agora));
    }
    if (passo === PASSO_TODOS) return;
    // Token morto: a pessoa não foi alcançada e a cascata não espera por ela (passo encurtado para 0).
    if (ehPassoIndividual(passo) && r.mortos && a.motivo !== 'teste') {
      await this.db.plantao_Alarmes.updateMany({
        where: { id: a.id, passo, ciente_em: null, encerrado_em: null },
        data: { passo_iniciado_em: new Date(agora.getTime() - PASSO_INDIVIDUAL_MS), proximo_em: agora },
      });
    }
  }

  /** Alvos do passo: o da vez (individual) ou todos menos quem disse "Não posso". */
  private async alvos(a: LinhaAlarme, passo: number, pessoas?: Pessoa[]): Promise<Pessoa[]> {
    const fila = lerFila(a.fila);
    const ids = ehPassoIndividual(passo) ? (fila[passo] ? [fila[passo]] : []) : fila;
    if (!ids.length) return [];
    const naoPodem = passo === PASSO_TODOS ? await this.quemDisseNaoPosso(a.id) : new Set<number>();
    const lista = pessoas ?? (await this.pessoas(ids));
    return lista.filter((p) => ids.includes(p.id) && !naoPodem.has(p.id));
  }

  /**
   * Manda o push de alarme aos alvos do passo. Re-toque: só iPhone (o Android segue tocando sozinho).
   * R2: o toque de ENTRADA sempre sai; acima de 20 entradas/hora a pessoa recebe o push comum + e-mail
   * (Toque `teto`). Re-toque: no máximo 1 a cada 20 s por pessoa, somando os alarmes (o reenvio do texto novo sempre sai).
   * R5: o Toque nasce `enviando` antes do envio; depois, se o alarme foi encerrado no meio, o fim vai
   * a quem acabou de ser tocado.
   */
  private async tocar(
    a: LinhaAlarme,
    passo: number,
    agora: Date,
    o: { retoque?: boolean; reenvio?: boolean; pessoas?: Pessoa[]; nomeCond?: string } = {},
  ): Promise<{ mortos: boolean }> {
    const alvos = await this.alvos(a, passo, o.pessoas);
    if (!alvos.length) return { mortos: false };
    const nomeCond = o.nomeCond ?? (await this.nomeDoCondominio(a.id_condominio));
    const ini = new Date(a.passo_iniciado_em).getTime();
    const espera = passo === PASSO_ESPERA ? await this.esperaDoCondominio(a.id_condominio) : 0;
    const resta = Math.max(1_000, ini + duracaoDoPasso(passo, espera) - agora.getTime());
    const carga: CargaAlarme = {
      tipo: 'alarme',
      id: a.id,
      titulo: this.tituloComCondominio(a.titulo, nomeCond),
      corpo: a.corpo,
      motivo: a.motivo as MotivoAlarme,
      criadoEm: new Date(a.created_at ?? agora),
      passo,
    };
    const entrada = !o.retoque && !o.reenvio;
    let mortos = true;
    const tocadosAgora: number[] = [];
    for (const p of alvos) {
      const aparelhos = o.retoque ? p.aparelhos.filter((d) => ehIos(d.plataforma)) : p.aparelhos;
      if (!aparelhos.length) {
        mortos = false;
        continue;
      }
      // W4: só o re-toque passa pelo limite de 20 s; o reenvio do texto novo da emergência sempre sai.
      if (o.retoque && (await this.tocadoHaPouco(p.id, agora))) {
        mortos = false;
        continue;
      }
      if (entrada && (await this.passouDoTetoHora(p.id, agora))) {
        mortos = false;
        await this.registrarToque(a.id, p.id, passo, 'alarme', 'teto', agora);
        // Nunca silêncio: acima do teto, o aviso comum de hoje — em segundo plano (W2: o SMTP não segura
        // o lock do laço). No "todos" só o push (o e-mail é o do "todos"); o teste só registra o teto.
        if (a.motivo !== 'teste') {
          const semEmail = passo === PASSO_TODOS;
          this.emSegundoPlano(`teto do alarme #${a.id}`, () => this.avisarLegado(a.id, passo, [p], this.entradaDaLinha(a), nomeCond, agora, { semEmail }));
        }
        continue;
      }
      const idToque = await this.registrarToque(a.id, p.id, passo, entrada ? 'alarme' : 'retoque', 'enviando', agora);
      tocadosAgora.push(p.id);
      const resultados = await Promise.all(
        aparelhos.map((d) =>
          this.notifications
            .enviarAlarme(d.fcm_token, d.plataforma, carga, { ttlMs: resta, critico: d.alarme_critico === 1, agoraMs: agora.getTime() })
            .catch(() => 'falha' as const),
        ),
      );
      const ok = resultados.includes('ok');
      if (!resultados.every((r) => r === 'morto')) mortos = false;
      if (idToque) {
        await this.db.plantao_Alarmes_Toques
          .updateMany({ where: { id: idToque }, data: { resultado: ok ? 'ok' : 'falha' } })
          .catch(() => undefined);
      }
    }
    // R5: Ciente/visto/cancelamento no meio do envio → o fim também vai a quem acabou de tocar.
    if (tocadosAgora.length) {
      const depois = await this.carregar(a.id);
      if (depois?.encerrado_em) {
        const motivo = (depois.encerrado_motivo as MotivoFimAlarme) || 'cancelado';
        const texto = depois.ciente_em ? `${depois.ciente_nome ?? 'Alguém'} está cuidando` : 'O alarme foi encerrado.';
        await this.enviarFim(depois, motivo, texto, { so: tocadosAgora, cienteNome: depois.ciente_nome, cientePor: depois.ciente_por });
      }
    }
    return { mortos };
  }

  /** A linha do alarme como entrada (para o aviso comum de quem passou do teto). */
  private entradaDaLinha(a: LinhaAlarme): EntradaAlarme {
    return {
      idCondominio: a.id_condominio,
      motivo: (a.motivo === 'teste' ? 'alarme' : a.motivo) as EntradaAlarme['motivo'],
      chave: a.chave,
      titulo: a.titulo,
      corpo: a.corpo,
      quando: new Date(a.created_at),
    };
  }

  /** Re-toque/reenvio a esta pessoa nos últimos 20 s (qualquer alarme)? */
  private async tocadoHaPouco(idUser: number, agora: Date): Promise<boolean> {
    const n = await this.db.plantao_Alarmes_Toques.count({
      where: {
        id_user: idUser,
        canal: { in: ['alarme', 'retoque'] },
        resultado: { in: ['ok', 'enviando'] },
        criado_em: { gte: new Date(agora.getTime() - TOQUE_MIN_INTERVALO_PESSOA_MS) },
      },
    });
    return n > 0;
  }

  /** 20 toques de ENTRADA na última hora (re-toques não contam). */
  private async passouDoTetoHora(idUser: number, agora: Date): Promise<boolean> {
    const n = await this.db.plantao_Alarmes_Toques.count({
      where: { id_user: idUser, canal: 'alarme', resultado: { in: ['ok', 'enviando'] }, criado_em: { gte: new Date(agora.getTime() - UMA_HORA_MS) } },
    });
    return n >= MAX_TOQUES_PESSOA_HORA;
  }

  /** Entrada no "todos": e-mail uma vez a quem está na fila e tem e-mail ("ninguém confirmou ainda"). */
  private async emailDoTodos(a: LinhaAlarme, pessoas?: Pessoa[], nomeCond?: string, agora: Date = new Date()): Promise<void> {
    // W4: o e-mail roda em segundo plano; se o alarme foi encerrado nesse meio-tempo (Ciente, visto), não sai.
    if (!(await this.aberto(a.id))) return;
    const fila = lerFila(a.fila);
    const lista = pessoas ?? (await this.pessoas(fila));
    const cond = nomeCond ?? (await this.nomeDoCondominio(a.id_condominio));
    const quando = FMT_QUANDO.format(new Date(a.created_at ?? agora)).replace(', ', ' ');
    const vistos = new Set<string>();
    let saiu = 0;
    const envios: Promise<void>[] = [];
    for (const p of lista) {
      const destino = (p.email ?? '').trim();
      if (!destino || vistos.has(destino.toLowerCase())) continue;
      vistos.add(destino.toLowerCase());
      // W4: em paralelo — um SMTP pendurado não segura os outros e-mails.
      envios.push(
        Promise.resolve()
          .then(() => this.mail.sendAlertaPlantao(destino, p.name?.trim() || 'responsável', cond, a.titulo, `${a.corpo} Ninguém confirmou ainda.`, quando))
          .then(() => true)
          .catch((err) => {
            this.logger.warn(`plantão: e-mail do alarme #${a.id} ao usuário #${p.id} falhou: ${err?.message ?? err}`);
            return false;
          })
          .then(async (ok) => {
            if (ok) saiu++;
            await this.registrarToque(a.id, p.id, PASSO_TODOS, 'email', ok ? 'ok' : 'falha', agora);
          }),
      );
    }
    await Promise.allSettled(envios);
    if (!saiu) this.logger.warn(`plantão: alarme #${a.id} chegou ao "todos" sem e-mail enviado`);
  }

  /**
   * Ciente (app ou automático): marca vistos TODOS os Guarita_Alertas pendentes do mesmo fato (o mesmo
   * tipo no mesmo aparelho do condomínio) criados desde 1 min antes do nascimento do alarme até agora,
   * e emite `alerta:visto` à central (como o visto da central) para a sirene dos operadores parar. Nunca lança.
   */
  private async vistoDoFato(a: LinhaAlarme, nome: string, agora: Date): Promise<void> {
    try {
      const origem = await this.db.guarita_Alertas.findUnique({ where: { id: a.origem_id }, select: { id_device: true, tipo: true } });
      const visto_por = cortar(`Plantão: ${nome}`, 120);
      const mesmoFato = origem?.id_device
        ? [{ id_condominio: a.id_condominio, id_device: origem.id_device, tipo: origem.tipo, created_at: { gte: new Date(new Date(a.created_at).getTime() - 60_000), lte: agora } }]
        : [];
      const pendentes: Array<{ id: number; id_condominio: number }> = await this.db.guarita_Alertas.findMany({
        where: { visto_em: null, OR: [{ id: a.origem_id }, ...mesmoFato] },
        select: { id: true, id_condominio: true },
      });
      for (const al of pendentes) {
        const w = await this.db.guarita_Alertas.updateMany({ where: { id: al.id, visto_em: null }, data: { visto_em: agora, visto_por } });
        if (w.count !== 1) continue; // outro visto chegou antes: quem viu primeiro fica
        try {
          this.realtime?.emitirCentral('alerta:visto', { id: al.id, id_condominio: al.id_condominio, visto_por, visto_em: agora.toISOString() });
        } catch (err: any) {
          this.logger.warn(`plantão: alerta:visto ${al.id} não emitido: ${err?.message ?? err}`);
        }
      }
    } catch (err: any) {
      this.logger.warn(`plantão: visto dos alertas do alarme #${a.id} não gravou: ${err?.message ?? err}`);
    }
  }

  private async esgotar(a: LinhaAlarme, agora: Date): Promise<void> {
    const ok = await this.encerrar(a, 'esgotado', agora, 'Ninguém confirmou o alarme. Confira o console.');
    // D7: depois de esgotado, só o log de erro (o mesmo padrão de "não chegou a ninguém").
    if (ok) this.logger.error(`plantão: alarme #${a.id} "${a.titulo}" (${a.chave}) esgotado sem Ciente no condomínio ${a.id_condominio}`);
  }

  /** Encerra (condicional) e manda o fim a quem tocou. */
  private async encerrar(a: LinhaAlarme, motivo: 'esgotado' | 'resolvido' | 'cancelado', agora: Date, texto: string, fundo = false): Promise<boolean> {
    const w = await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id, ciente_em: null, encerrado_em: null },
      data: { encerrado_em: agora, encerrado_motivo: motivo },
    });
    if (w.count !== 1) return false;
    // R9: visto/cancelamento não esperam os envios FCM do fim.
    if (fundo) this.emSegundoPlano(`fim do alarme #${a.id}`, () => this.enviarFim(a, motivo, texto, {}));
    else await this.enviarFim(a, motivo, texto, {});
    return true;
  }

  /**
   * Fim (`plantao_alarme_fim`) a todos os aparelhos de quem recebeu (ou está recebendo) o push de alarme,
   * inclusive quem deu Ciente (R5: o app dele mostra "você está cuidando" pelo `ciente_por`); ou só a `so`.
   */
  private async enviarFim(
    a: LinhaAlarme,
    motivo: MotivoFimAlarme,
    texto: string,
    o: { so?: number[]; cienteNome?: string | null; cientePor?: number | null },
  ): Promise<void> {
    try {
      const ids = o.so ?? (await this.tocados(a.id));
      if (!ids.length) return;
      const pessoas = await this.pessoas(ids);
      const carga: CargaFimAlarme = {
        tipo: 'fim',
        id: a.id,
        motivo,
        texto,
        titulo: a.titulo,
        cienteNome: o.cienteNome ?? null,
        cientePor: o.cientePor ?? null,
      };
      for (const p of pessoas) {
        if (!p.aparelhos.length) continue;
        const r = await Promise.all(p.aparelhos.map((d) => this.notifications.enviarAlarme(d.fcm_token, d.plataforma, carga).catch(() => 'falha' as const)));
        await this.registrarToque(a.id, p.id, a.passo, 'fim', r.includes('ok') ? 'ok' : 'falha', new Date());
      }
    } catch (err: any) {
      this.logger.warn(`plantão: fim do alarme #${a.id} falhou: ${err?.message ?? err}`);
    }
  }

  // ─────────────────────────────────────────── Ciente / Não posso

  async ciente(id: number, idUser: number): Promise<{ ok: true } | Negado> {
    const a = await this.carregar(id);
    if (!a) return { ok: false, motivo: 'nao_existe' };
    if (!(await this.podeVer(a, idUser))) return { ok: false, motivo: 'proibido' };
    if (a.ciente_em) return { ok: false, motivo: 'ja_ciente', ciente_nome: a.ciente_nome };
    if (a.encerrado_em) return { ok: false, motivo: 'encerrado' };
    const u = await this.db.users.findUnique({ where: { id: idUser }, select: { name: true } });
    const nome = umaLinha(u?.name) || 'Responsável';
    if (await this.registrarCiente(a, idUser, nome, 'app', new Date())) return { ok: true };
    const depois = await this.carregar(id);
    if (depois?.ciente_em) return { ok: false, motivo: 'ja_ciente', ciente_nome: depois.ciente_nome };
    return { ok: false, motivo: 'encerrado' };
  }

  /** Ciente atômico: duas pessoas ao mesmo tempo → uma ganha. Grava o visto do Guarita, auditoria e o fim aos outros. */
  private async registrarCiente(a: LinhaAlarme, idUser: number, nome: string, origem: 'app' | 'chamada', agora: Date): Promise<boolean> {
    const w = await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id, ciente_em: null, encerrado_em: null },
      data: {
        ciente_em: agora,
        ciente_por: idUser,
        ciente_nome: cortar(nome, 120),
        ciente_origem: origem,
        encerrado_em: agora,
        encerrado_motivo: 'ciente',
      },
    });
    if (w.count !== 1) return false;
    if (a.origem_tipo === 'guarita_alerta' && a.origem_id) await this.vistoDoFato(a, nome, agora);
    await this.auditoria
      ?.registrar({
        id_condominio: a.id_condominio,
        usuario_nome: nome,
        autor_id: idUser,
        autor_tipo: 'user',
        acao: 'PLANTAO_ALARME_CIENTE',
        modulo: 'plantao',
        entidade_id: a.id,
        descricao: origem === 'chamada' ? `Atendeu a emergência (alarme #${a.id})` : `Ciente no alarme "${a.titulo}" (#${a.id})`,
        detalhes: { motivo: a.motivo, chave: a.chave, origem },
      })
      .catch(() => undefined);
    const texto = origem === 'chamada' ? `${nome} atendeu a emergência` : `${nome} está cuidando`;
    await this.enviarFim(a, 'ciente', texto, { cienteNome: nome, cientePor: idUser });
    this.logger.log(`plantão: alarme #${a.id} com Ciente (${origem}) no condomínio ${a.id_condominio}`);
    return true;
  }

  async naoPosso(id: number, idUser: number): Promise<{ ok: true } | Negado> {
    const a = await this.carregar(id);
    if (!a) return { ok: false, motivo: 'nao_existe' };
    if (!(await this.podeVer(a, idUser))) return { ok: false, motivo: 'proibido' };
    if (a.encerrado_em || a.ciente_em) return { ok: false, motivo: 'encerrado' };
    const fila = lerFila(a.fila);
    const agora = new Date();
    if (a.passo === PASSO_TODOS) {
      if (!fila.includes(idUser)) return { ok: false, motivo: 'nao_e_a_vez' };
      // Sai dos re-toques do "todos"; os outros seguem tocando.
      if (!(await this.disseNaoPosso(a.id, idUser))) await this.registrarToque(a.id, idUser, a.passo, 'nao_posso', 'ok', agora);
      return { ok: true };
    }
    if (!ehPassoIndividual(a.passo) || fila[a.passo] !== idUser) return { ok: false, motivo: 'nao_e_a_vez' };
    await this.registrarToque(a.id, idUser, a.passo, 'nao_posso', 'ok', agora);
    // Avança já: o passo vence agora e a rodada desta chamada passa para o próximo.
    const w = await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id, passo: a.passo, ciente_em: null, encerrado_em: null },
      data: { passo_iniciado_em: new Date(agora.getTime() - PASSO_INDIVIDUAL_MS), proximo_em: agora },
    });
    if (w.count === 1) {
      const atual = await this.carregar(id);
      if (atual) await this.processar(atual, agora).catch((err) => this.logger.warn(`plantão: avanço do alarme #${id} falhou: ${err?.message ?? err}`));
    }
    return { ok: true };
  }

  // ─────────────────────────────────────────── consultas

  async detalhe(id: number, idUser: number): Promise<AlarmeDetalhe | Negado> {
    const a = await this.carregar(id);
    if (!a) return { ok: false, motivo: 'nao_existe' };
    if (!(await this.podeVer(a, idUser))) return { ok: false, motivo: 'proibido' };
    return this.montarDetalhe(a, idUser, await this.nomeDoCondominio(a.id_condominio));
  }

  /** Alarmes das últimas 24 h em que a pessoa foi alcançada (banner na home do app). */
  async abertosDoUsuario(idUser: number, agora: Date = new Date()): Promise<AlarmeDetalhe[]> {
    const toques: Array<{ id_alarme: number }> = await this.db.plantao_Alarmes_Toques.findMany({
      where: { id_user: idUser, canal: { in: ['alarme', 'push', 'email'] }, criado_em: { gte: new Date(agora.getTime() - UM_DIA_MS) } },
      select: { id_alarme: true },
    });
    const ids = [...new Set(toques.map((t) => t.id_alarme))];
    if (!ids.length) return [];
    const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({ where: { id: { in: ids } }, orderBy: { id: 'desc' } });
    const nomes = new Map<number, string>();
    const out: AlarmeDetalhe[] = [];
    for (const a of linhas) {
      if (!nomes.has(a.id_condominio)) nomes.set(a.id_condominio, await this.nomeDoCondominio(a.id_condominio));
      out.push(await this.montarDetalhe(a, idUser, nomes.get(a.id_condominio) ?? ''));
    }
    return out;
  }

  /** Console: alarmes das últimas 24 h do condomínio, com a linha do tempo dos toques. */
  async doDia(idCondominio: number, agora: Date = new Date()): Promise<AlarmeDoDia[]> {
    const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
      where: { id_condominio: idCondominio, motivo: { not: 'teste' }, created_at: { gte: new Date(agora.getTime() - UM_DIA_MS) } },
      orderBy: { id: 'desc' },
      take: 100,
    });
    if (!linhas.length) return [];
    const toques: Array<{ id_alarme: number; id_user: number; passo: number; canal: string; resultado: string; criado_em: Date }> =
      await this.db.plantao_Alarmes_Toques.findMany({ where: { id_alarme: { in: linhas.map((l) => l.id) } }, orderBy: { id: 'asc' } });
    const ids = [...new Set(toques.map((t) => t.id_user))];
    const users: Array<{ id: number; name: string | null }> = ids.length
      ? await this.db.users.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
      : [];
    const nomes = new Map(users.map((u) => [u.id, u.name]));
    const cond = await this.nomeDoCondominio(idCondominio);
    const out: AlarmeDoDia[] = [];
    for (const a of linhas) {
      const det = await this.montarDetalhe(a, 0, cond);
      out.push({
        ...det,
        toques: toques
          .filter((t) => t.id_alarme === a.id)
          .map((t) => ({
            id_user: t.id_user,
            nome: nomes.get(t.id_user) ?? null,
            passo: t.passo,
            canal: t.canal,
            resultado: t.resultado,
            criado_em: new Date(t.criado_em).toISOString(),
          })),
      });
    }
    return out;
  }

  /** "Testar alarme": toca só a própria pessoa, sem cascata; no máximo 3 por hora. */
  async teste(idUser: number, agora: Date = new Date()): Promise<{ ok: true; id: number } | Negado> {
    const idCondominio = await this.condominioDoResponsavel(idUser);
    if (!idCondominio) return { ok: false, motivo: 'nao_responsavel' };
    const chave = `teste:user:${idUser}`;
    const n = await this.db.plantao_Alarmes.count({
      where: { motivo: 'teste', chave, created_at: { gte: new Date(agora.getTime() - UMA_HORA_MS) } },
    });
    if (n >= MAX_TESTES_POR_HORA) return { ok: false, motivo: 'teto' };
    const linha = await this.criar(
      { idCondominio, motivo: 'teste', chave, titulo: 'Teste do alarme de plantão', corpo: 'Se o celular tocou, está tudo certo. Toque em Ciente para encerrar.' },
      [idUser],
      0,
      agora,
      {},
    );
    await this.tocar(linha, 0, agora, {});
    return { ok: true, id: linha.id };
  }

  /** O app só pede as permissões do alarme a quem é responsável. */
  async meuPlantao(idUser: number): Promise<{ responsavel: boolean; alarmes: boolean }> {
    const linhas: Array<{ id_condominio: number; alarmes: number }> = await this.db.portaria_Responsaveis.findMany({
      where: { id_user: idUser, ativo: 1 },
      select: { id_condominio: true, alarmes: true },
    });
    const sindicoEm = await this.condominiosComoSindico(idUser);
    let alarmes = linhas.some((l) => l.alarmes === 1);
    if (!alarmes) {
      // Síndico de condomínio sem configuração: o padrão dos síndicos atende os alarmes.
      for (const idCond of sindicoEm) {
        if (!(await this.responsaveis.configurado(idCond))) {
          alarmes = true;
          break;
        }
      }
    }
    return { responsavel: linhas.length > 0 || sindicoEm.length > 0, alarmes };
  }

  /** Console ou central deram visto no alerta do Guarita: encerra `resolvido`. Nunca lança. */
  async resolverPorOrigem(tipo: 'guarita_alerta', id: number, quem: string): Promise<void> {
    try {
      // O alarme nasce do 1º alerta do fato; as repetições (pânico apertado de novo) são outros alertas
      // no console. O visto em qualquer um deles resolve o alarme do mesmo fato (mesma chave).
      const alerta = await this.db.guarita_Alertas.findUnique({ where: { id }, select: { id_condominio: true, id_device: true, tipo: true, created_at: true } });
      // Só alarme que já existia quando este alerta chegou (o alerta antigo do mesmo aparelho, de antes do
      // alarme, não resolve o fato de agora). Folga de 1 min: o alarme nasce logo depois do 1º alerta.
      const mesmoFato =
        alerta?.id_device && alerta.created_at
          ? [{ id_condominio: alerta.id_condominio, chave: chaveDoAlertaGuarita(alerta.tipo, alerta.id_device), created_at: { lte: new Date(new Date(alerta.created_at).getTime() + 60_000) } }]
          : [];
      const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
        where: { encerrado_em: null, OR: [{ origem_tipo: tipo, origem_id: id }, ...mesmoFato] },
      });
      for (const a of linhas) await this.encerrar(a, 'resolvido', new Date(), `Visto no console por ${umaLinha(quem) || 'alguém'}`, true);
    } catch (err: any) {
      this.logger.warn(`plantão: resolver o alarme do alerta ${id} falhou: ${err?.message ?? err}`);
    }
  }

  /** A causa sumiu (ex.: a central de voz voltou): encerra `cancelado`. Nunca lança. */
  async cancelarPorChave(idCondominio: number, chave: string, texto: string): Promise<void> {
    try {
      const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({ where: { id_condominio: idCondominio, chave, encerrado_em: null } });
      for (const a of linhas) await this.encerrar(a, 'cancelado', new Date(), texto, true);
    } catch (err: any) {
      this.logger.warn(`plantão: cancelar o alarme ${chave} do condomínio ${idCondominio} falhou: ${err?.message ?? err}`);
    }
  }

  /**
   * Há na fila da hora (deste motivo) alguém com o app do alarme (alarme_versao >= 1, logado)? Barato e
   * sem efeito colateral (a emergência da IA decide o "entregue"). Falha → false.
   */
  async temAlarmaveis(idCondominio: number, motivo: 'emergencia'): Promise<boolean> {
    try {
      const fila = (await this.responsaveis.daHora(idCondominio, motivo, new Date())).map((r) => r.idUser);
      if (!fila.length) return false;
      return (await this.pessoas(fila)).some((p) => p.aparelhos.length > 0);
    } catch {
      return false;
    }
  }

  /** Quem está na fila do alarme aberto desta chave (a emergência da IA tira essas pessoas do aviso comum). */
  async filaAberta(idCondominio: number, chave: string): Promise<number[]> {
    const a: LinhaAlarme | null = await this.db.plantao_Alarmes.findFirst({
      where: { id_condominio: idCondominio, chave, encerrado_em: null },
      orderBy: { id: 'desc' },
    });
    return a ? lerFila(a.fila) : [];
  }

  // ─────────────────────────────────────────── apoio

  private async carregar(id: number): Promise<LinhaAlarme | null> {
    if (!Number.isInteger(Number(id)) || Number(id) <= 0) return null;
    return this.db.plantao_Alarmes.findUnique({ where: { id: Number(id) } });
  }

  private async montarDetalhe(a: LinhaAlarme, idUser: number, condominio: string): Promise<AlarmeDetalhe> {
    const estado: EstadoAlarme = a.ciente_em ? 'ciente' : a.encerrado_em ? 'encerrado' : 'tocando';
    let souAlvo = false;
    if (estado === 'tocando' && idUser) {
      const fila = lerFila(a.fila);
      if (ehPassoIndividual(a.passo)) souAlvo = fila[a.passo] === idUser;
      else if (a.passo === PASSO_TODOS) souAlvo = fila.includes(idUser) && !(await this.disseNaoPosso(a.id, idUser));
    }
    return {
      id: a.id,
      motivo: a.motivo as MotivoAlarme,
      titulo: a.titulo,
      corpo: a.corpo,
      condominio,
      criado_em: new Date(a.created_at).toISOString(),
      estado,
      ciente_nome: a.ciente_nome ?? null,
      encerrado_motivo: a.encerrado_motivo ?? null,
      sou_alvo_agora: souAlvo,
      repeticoes: a.repeticoes ?? 0,
    };
  }

  /**
   * Pode ver/confirmar: é síndico atual do condomínio, ou foi alcançado por este alarme E ainda é responsável
   * vigente (linha ativa na lista + vínculo atual). Seg-pessoas (11/12): ter estado na fila não basta — quem
   * foi removido durante a cascata não encerra o alarme de todos nem abre alarmes antigos pelo id.
   */
  private async podeVer(a: LinhaAlarme, idUser: number): Promise<boolean> {
    if (!Number.isInteger(idUser) || idUser <= 0) return false;
    if ((await this.condominiosComoSindico(idUser)).includes(a.id_condominio)) return true;
    let alcancado = lerFila(a.fila).includes(idUser);
    if (!alcancado) {
      const n = await this.db.plantao_Alarmes_Toques.count({ where: { id_alarme: a.id, id_user: idUser } });
      alcancado = n > 0;
    }
    if (!alcancado) return false;
    return this.responsaveis.ehResponsavelVigente(a.id_condominio, idUser).catch(() => false);
  }

  private async condominiosComoSindico(idUser: number): Promise<number[]> {
    const u = await this.db.users.findUnique({ where: { id: idUser }, select: { is_sindico: true } });
    if (!u || Number(u.is_sindico) !== 1) return [];
    const v: Array<{ id_condominio: number }> = await this.db.sindicos_Condominios.findMany({ where: { id_user: idUser }, select: { id_condominio: true } });
    return v.map((x) => x.id_condominio);
  }

  /** Condomínio em que a pessoa é responsável (linha ativa) ou síndica; null = não é. */
  private async condominioDoResponsavel(idUser: number): Promise<number | null> {
    const r = await this.db.portaria_Responsaveis.findFirst({ where: { id_user: idUser, ativo: 1 }, orderBy: { id: 'asc' }, select: { id_condominio: true } });
    if (r) return r.id_condominio;
    return (await this.condominiosComoSindico(idUser))[0] ?? null;
  }

  private async disseNaoPosso(idAlarme: number, idUser: number): Promise<boolean> {
    const n = await this.db.plantao_Alarmes_Toques.count({ where: { id_alarme: idAlarme, id_user: idUser, canal: 'nao_posso' } });
    return n > 0;
  }

  private async quemDisseNaoPosso(idAlarme: number): Promise<Set<number>> {
    const l: Array<{ id_user: number }> = await this.db.plantao_Alarmes_Toques.findMany({
      where: { id_alarme: idAlarme, canal: 'nao_posso' },
      select: { id_user: true },
    });
    return new Set(l.map((x) => x.id_user));
  }

  /** Quem recebeu o push de alarme deste alarme. */
  private async tocados(idAlarme: number): Promise<number[]> {
    const l: Array<{ id_user: number }> = await this.db.plantao_Alarmes_Toques.findMany({
      where: { id_alarme: idAlarme, canal: { in: ['alarme', 'retoque'] }, resultado: { in: ['ok', 'enviando', 'falha'] } },
      select: { id_user: true },
    });
    return [...new Set(l.map((x) => x.id_user))];
  }

  private async registrarToque(idAlarme: number, idUser: number, passo: number, canal: string, resultado: string, agora: Date): Promise<number | null> {
    try {
      const t = await this.db.plantao_Alarmes_Toques.create({ data: { id_alarme: idAlarme, id_user: idUser, passo, canal, resultado, criado_em: agora } });
      return t?.id ?? null;
    } catch (err: any) {
      this.logger.warn(`plantão: toque do alarme #${idAlarme} não gravou: ${err?.message ?? err}`);
      return null;
    }
  }

  private async aberto(id: number): Promise<boolean> {
    const a = await this.carregar(id);
    return !!a && !a.encerrado_em && !a.ciente_em;
  }

  /**
   * Pessoas da fila, na ordem, com app (token) ou e-mail; com os aparelhos que têm o alarme.
   * Sem o filtro `interfone_receber`: estar na lista de alarmes é a adesão (F4/F14). Usuário
   * deslogado (Users.fcm_token nulo) não toca: fica com o e-mail.
   */
  private async pessoas(ids: number[]): Promise<Pessoa[]> {
    const unicos = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
    if (!unicos.length) return [];
    const users: Array<{ id: number; name: string | null; email: string | null; fcm_token: string | null; interfone_receber: number | null }> =
      await this.db.users.findMany({
        where: { id: { in: unicos } },
        select: { id: true, name: true, email: true, fcm_token: true, interfone_receber: true },
      });
    const aparelhos: Aparelho[] = await this.db.users_Devices.findMany({
      where: { id_user: { in: unicos }, alarme_versao: { gte: 1 } },
      select: { id_user: true, fcm_token: true, plataforma: true, alarme_critico: true },
    });
    const porId = new Map(users.map((u) => [u.id, u]));
    const out: Pessoa[] = [];
    for (const id of unicos) {
      const u = porId.get(id);
      if (!u || (!u.fcm_token && !(u.email ?? '').trim())) continue;
      out.push({ ...u, aparelhos: u.fcm_token ? aparelhos.filter((d) => d.id_user === id && !!d.fcm_token) : [] });
    }
    return out;
  }

  /**
   * O caminho de hoje (alerta-plantao.service.ts antes do alarme): push comum `plantao_alerta` +
   * e-mail, na hora, a quem tem app antigo. Registra em Toques (`push` / `email`).
   */
  private async avisarLegado(
    idAlarme: number,
    passo: number,
    pessoas: Pessoa[],
    e: EntradaAlarme,
    nomeCond: string,
    agora: Date,
    o: { semEmail?: boolean } = {},
  ): Promise<number> {
    const titulo = this.tituloComCondominio(e.titulo, nomeCond);
    const quando = FMT_QUANDO.format(e.quando ?? agora).replace(', ', ' ');
    const dados = { type: 'plantao_alerta', id_condominio: String(e.idCondominio) };
    let entregues = 0;
    const tokens = new Set<string>();
    const emails = new Set<string>();
    const envios: Promise<unknown>[] = [];
    for (const p of pessoas) {
      const token = p.fcm_token;
      if (token && !tokens.has(token)) {
        tokens.add(token);
        envios.push(
          Promise.resolve()
            .then(() => this.notifications.sendPushNotification(token, titulo, e.corpo, dados))
            .then((id) => id != null)
            .catch((err) => {
              this.logger.warn(`plantão: push falhou (${e.chave}): ${err?.message ?? err}`);
              return false;
            })
            .then(async (ok) => {
              if (ok) entregues++;
              await this.registrarToque(idAlarme, p.id, passo, 'push', ok ? 'ok' : 'falha', agora);
            }),
        );
      }
      const destino = o.semEmail ? '' : (p.email ?? '').trim();
      if (destino && !emails.has(destino.toLowerCase())) {
        emails.add(destino.toLowerCase());
        envios.push(
          Promise.resolve()
            .then(() => this.mail.sendAlertaPlantao(destino, p.name?.trim() || 'responsável', nomeCond, e.titulo, e.corpo, quando))
            .then(() => true)
            .catch((err) => {
              this.logger.warn(`plantão: e-mail ao usuário #${p.id} falhou (${e.chave}): ${err?.message ?? err}`);
              return false;
            })
            .then(async (ok) => {
              if (ok) entregues++;
              await this.registrarToque(idAlarme, p.id, passo, 'email', ok ? 'ok' : 'falha', agora);
            }),
        );
      }
    }
    await Promise.all(envios);
    if (pessoas.length && entregues === 0) {
      this.logger.error(`plantão: "${e.titulo}" (${e.chave}) não chegou a ninguém com app antigo no condomínio ${e.idCondominio} (push e e-mail falharam)`);
    }
    return entregues;
  }

  /** A chamada da emergência foi atendida por um responsável (pelo app) → ciente automático. */
  private async atendeuEmergencia(a: LinhaAlarme, fila: number[]): Promise<{ id: number; nome: string } | null> {
    if (a.origem_tipo !== 'chamada' || !a.origem_id) return null;
    const c = await this.db.interfone_Chamadas.findUnique({
      where: { id: a.origem_id },
      select: { atendida_por_tipo: true, atendida_por_id: true, atendida_por_nome: true, ia_responsaveis_tocados: true },
    });
    if (!c || c.atendida_por_tipo !== 'morador' || !c.atendida_por_id) return null;
    const id = Number(c.atendida_por_id);
    if (!fila.includes(id) && !lerFila(c.ia_responsaveis_tocados).includes(id)) return null;
    let nome = umaLinha(c.atendida_por_nome);
    if (!nome) {
      const u = await this.db.users.findUnique({ where: { id }, select: { name: true } });
      nome = umaLinha(u?.name) || 'Responsável';
    }
    return { id, nome };
  }

  private async esperaDoCondominio(idCondominio: number): Promise<number> {
    const c = await this.db.condominios.findUnique({ where: { id: idCondominio }, select: { interfone_toque_apto_s: true } }).catch(() => null);
    return esperaEmergenciaMs(c?.interfone_toque_apto_s);
  }

  private async nomeDoCondominio(idCondominio: number): Promise<string> {
    const c = await this.db.condominios.findUnique({ where: { id: idCondominio }, select: { nome: true } });
    return umaLinha(c?.nome);
  }

  private tituloComCondominio(titulo: string, nomeCond: string): string {
    return `${titulo}${nomeCond ? ` — ${nomeCond}` : ''}`;
  }
}
