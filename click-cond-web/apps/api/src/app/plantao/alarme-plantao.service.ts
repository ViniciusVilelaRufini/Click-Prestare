import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../common/mail/mail.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { comLock, executarComLock } from '../common/lock-distribuido';
import { ResponsaveisService } from './responsaveis.service';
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
  MAX_TOCANDO_POR_CONDOMINIO,
  MAX_TOQUES_PESSOA_HORA,
  MotivoAlarme,
  Negado,
  PASSO_ESPERA,
  PASSO_INDIVIDUAL_MS,
  PASSO_TODOS,
  TICK_MS,
  TOQUE_MIN_INTERVALO_PESSOA_MS,
  FASE_TODOS_MS,
  duracaoDoPasso,
  ehPassoIndividual,
  esperaEmergenciaMs,
  lerFila,
  proximoEm,
  proximoPasso,
} from './alarme-regras';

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
export class AlarmePlantaoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlarmePlantaoService.name);
  private intervalo?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly responsaveis: ResponsaveisService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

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
    try {
      const daHora = await this.responsaveis.daHora(e.idCondominio, e.motivo === 'emergencia' ? 'emergencia' : 'alarmes', agora);
      const fila = daHora.map((r) => r.idUser);
      if (fila.length === 0) {
        this.logger.warn(`plantão: alarme "${e.titulo}" (${e.chave}) sem responsável no condomínio ${e.idCondominio}`);
        return 'sem_responsavel';
      }
      const r = await comLock(this.prisma as any, `plantao:alarme:${e.idCondominio}:${e.chave}`, () => this.acionarSobLock(e, fila, agora), {
        esperaSegundos: 5,
      });
      // Outra réplica está criando o mesmo fato agora.
      return r.obtido ? r.valor : 'absorvido';
    } catch (err: any) {
      this.logger.error(`plantão: alarme "${e?.titulo}" (${e?.chave}) falhou: ${err?.message ?? err}`);
      return 'erro';
    }
  }

  private async acionarSobLock(e: EntradaAlarme, fila: number[], agora: Date): Promise<ResultadoAcionar> {
    const pessoas = await this.pessoas(fila);
    if (pessoas.length === 0) {
      this.logger.warn(`plantão: alarme "${e.titulo}" (${e.chave}) sem responsável alcançável no condomínio ${e.idCondominio}`);
      return 'sem_responsavel';
    }
    // Anti-flood 1: o mesmo fato com um alarme aberto só conta.
    const aberto: LinhaAlarme | null = await this.db.plantao_Alarmes.findFirst({
      where: { id_condominio: e.idCondominio, chave: e.chave, encerrado_em: null },
      orderBy: { id: 'asc' },
    });
    if (aberto) {
      await this.contarRepeticao(aberto, agora);
      return 'absorvido';
    }
    // Anti-flood 2: depois do Ciente (10 min) ou do esgotado (30 min), a mesma chave só registra.
    const recente = await this.dentroDaJanela(e, agora);
    if (recente) {
      await this.contarRepeticao(recente, agora);
      return 'absorvido';
    }

    const nomeCond = await this.nomeDoCondominio(e.idCondominio);
    const emergencia = e.motivo === 'emergencia';
    let legado = pessoas.filter((p) => p.aparelhos.length === 0);
    let alarmaveis = pessoas.filter((p) => p.aparelhos.length > 0);

    if (alarmaveis.length) {
      // Anti-flood 3: no máximo 2 tocando por condomínio; o 3º é anexado ao mais antigo.
      const tocando: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
        where: { id_condominio: e.idCondominio, encerrado_em: null, motivo: { not: 'teste' } },
        orderBy: { id: 'asc' },
      });
      if (tocando.length >= MAX_TOCANDO_POR_CONDOMINIO) {
        const velho = tocando[0];
        await this.db.plantao_Alarmes.updateMany({
          where: { id: velho.id },
          data: {
            corpo: cortar(`${velho.corpo} + ${umaLinha(e.titulo)}`, 255),
            repeticoes: (velho.repeticoes ?? 0) + 1,
            ultimo_evento_em: agora,
          },
        });
        // Quem tem app antigo não perde o aviso em relação a hoje.
        if (!emergencia && legado.length) await this.avisarLegado(velho.id, velho.passo, legado, e, nomeCond, agora);
        this.logger.warn(`plantão: "${e.titulo}" (${e.chave}) anexado ao alarme #${velho.id} (${tocando.length} tocando no condomínio ${e.idCondominio})`);
        return 'absorvido';
      }
      // Teto de cascatas por hora: acima dele, só o caminho antigo.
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
      if (emergencia) return 'legado';
      const linha = await this.criar(e, [], 0, agora, { encerrado: true });
      await this.avisarLegado(linha.id, 0, legado, e, nomeCond, agora);
      return 'legado';
    }

    let passo = 0;
    if (emergencia) passo = (await this.chamadaTocando(e, agora)) ? PASSO_ESPERA : PASSO_TODOS;
    const linha = await this.criar(e, alarmaveis.map((p) => p.id), passo, agora, {});
    if (!emergencia && legado.length) await this.avisarLegado(linha.id, passo, legado, e, nomeCond, agora);
    // Toque na hora: o laço só age de novo no re-toque ou no fim do passo.
    if (passo !== PASSO_ESPERA) await this.entrarNoPasso(linha, passo, agora, alarmaveis, nomeCond);
    this.logger.log(`plantão: alarme #${linha.id} "${e.titulo}" (${e.chave}) tocando no condomínio ${e.idCondominio} (${alarmaveis.length} com alarme, ${legado.length} aviso comum)`);
    return 'tocando';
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

  /** Alarme da mesma chave encerrado há pouco (Ciente 10 min; esgotado 30 min, ou 10 min se foi só aviso comum). */
  private async dentroDaJanela(e: EntradaAlarme, agora: Date): Promise<LinhaAlarme | null> {
    const recentes: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
      where: { id_condominio: e.idCondominio, chave: e.chave, encerrado_em: { gte: new Date(agora.getTime() - JANELA_POS_ESGOTADO_MS) } },
      orderBy: { id: 'desc' },
      take: 5,
    });
    for (const r of recentes) {
      const ha = agora.getTime() - new Date(r.encerrado_em as Date).getTime();
      if (r.encerrado_motivo === 'ciente' && ha < JANELA_POS_CIENTE_MS) return r;
      if (r.encerrado_motivo !== 'esgotado') continue;
      if (lerFila(r.fila).length > 0) return r; // tocou como alarme: 30 min
      if (ha >= JANELA_LEGADO_MS) continue;
      // Só aviso comum: a janela de hoje (10 min), e só se algo saiu (senão o próximo tenta de novo).
      const saiu = await this.db.plantao_Alarmes_Toques.count({ where: { id_alarme: r.id, resultado: 'ok' } });
      if (saiu > 0) return r;
    }
    return null;
  }

  /** Emergência com a chamada do responsável tocando agora (a IA chamou `chamar_responsavel` de emergência). */
  private async chamadaTocando(e: EntradaAlarme, agora: Date): Promise<boolean> {
    if (e.origem?.tipo !== 'chamada') return false;
    const c = await this.db.interfone_Chamadas.findUnique({
      where: { id: e.origem.id },
      select: { ia_responsavel_motivo: true, ia_chamando_em: true, atendida_por_tipo: true },
    });
    if (!c || c.ia_responsavel_motivo !== 'emergencia' || !c.ia_chamando_em) return false;
    const espera = await this.esperaDoCondominio(e.idCondominio);
    return agora.getTime() - new Date(c.ia_chamando_em).getTime() < espera;
  }

  // ─────────────────────────────────────────── laço

  /** Um tick: só uma réplica por vez; nunca lança. */
  async rodada(agora?: Date): Promise<void> {
    try {
      await executarComLock(this.prisma as any, 'plantao:alarmes', async () => {
        const quando = agora ?? new Date();
        const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({
          where: { encerrado_em: null, ciente_em: null, proximo_em: { lte: quando } },
          orderBy: { proximo_em: 'asc' },
          take: LIMITE_POR_RODADA,
        });
        for (const a of linhas) {
          try {
            await this.processar(a, quando);
          } catch (err: any) {
            this.logger.error(`plantão: alarme #${a.id} falhou na rodada: ${err?.message ?? err}`);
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
      const espera = await this.esperaDoCondominio(a.id_condominio);
      if (t >= ini + espera) {
        await this.mudarPasso(a, PASSO_TODOS, agora);
        return;
      }
      await this.adiar(a, proximoEm(PASSO_ESPERA, ini, t, espera));
      return;
    }

    if (ehPassoIndividual(a.passo)) {
      if (t >= ini + PASSO_INDIVIDUAL_MS) {
        if (a.motivo === 'teste') {
          // O teste toca só a própria pessoa: sem cascata, sem e-mail.
          await this.encerrar(a, 'esgotado', agora, 'Teste do alarme encerrado.');
          return;
        }
        const anterior = fila[a.passo];
        const ok = await this.mudarPasso(a, proximoPasso(a.passo, fila.length), agora);
        if (ok && anterior && !(await this.disseNaoPosso(a.id, anterior))) {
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
  private async entrarNoPasso(a: LinhaAlarme, passo: number, agora: Date, pessoas?: Pessoa[], nomeCond?: string): Promise<void> {
    const r = await this.tocar(a, passo, agora, { pessoas, nomeCond });
    if (passo === PASSO_TODOS) {
      await this.emailDoTodos(a, pessoas, nomeCond, agora);
      return;
    }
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
   * Teto por pessoa: 1 toque a cada 20 s (somando os alarmes) e 20 por hora → registra `teto`.
   */
  private async tocar(
    a: LinhaAlarme,
    passo: number,
    agora: Date,
    o: { retoque?: boolean; pessoas?: Pessoa[]; nomeCond?: string } = {},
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
    let mortos = true;
    for (const p of alvos) {
      const aparelhos = o.retoque ? p.aparelhos.filter((d) => ehIos(d.plataforma)) : p.aparelhos;
      if (!aparelhos.length) {
        mortos = false;
        continue;
      }
      if (await this.passouDoTeto(p.id, agora)) {
        await this.registrarToque(a.id, p.id, passo, 'alarme', 'teto', agora);
        mortos = false;
        continue;
      }
      const resultados = await Promise.all(
        aparelhos.map((d) =>
          this.notifications
            .enviarAlarme(d.fcm_token, d.plataforma, carga, { ttlMs: resta, critico: d.alarme_critico === 1, agoraMs: agora.getTime() })
            .catch(() => 'falha' as const),
        ),
      );
      const ok = resultados.includes('ok');
      if (!resultados.every((r) => r === 'morto')) mortos = false;
      await this.registrarToque(a.id, p.id, passo, 'alarme', ok ? 'ok' : 'falha', agora);
    }
    return { mortos };
  }

  private async passouDoTeto(idUser: number, agora: Date): Promise<boolean> {
    const t = agora.getTime();
    const recentes: Array<{ criado_em: Date }> = await this.db.plantao_Alarmes_Toques.findMany({
      where: { id_user: idUser, canal: 'alarme', resultado: 'ok', criado_em: { gte: new Date(t - UMA_HORA_MS) } },
      select: { criado_em: true },
    });
    if (recentes.length >= MAX_TOQUES_PESSOA_HORA) return true;
    return recentes.some((r) => t - new Date(r.criado_em).getTime() < TOQUE_MIN_INTERVALO_PESSOA_MS);
  }

  /** Entrada no "todos": e-mail uma vez a quem está na fila e tem e-mail ("ninguém confirmou ainda"). */
  private async emailDoTodos(a: LinhaAlarme, pessoas?: Pessoa[], nomeCond?: string, agora: Date = new Date()): Promise<void> {
    const fila = lerFila(a.fila);
    const lista = pessoas ?? (await this.pessoas(fila));
    const cond = nomeCond ?? (await this.nomeDoCondominio(a.id_condominio));
    const quando = FMT_QUANDO.format(new Date(a.created_at ?? agora)).replace(', ', ' ');
    const vistos = new Set<string>();
    let saiu = 0;
    for (const p of lista) {
      const destino = (p.email ?? '').trim();
      if (!destino || vistos.has(destino.toLowerCase())) continue;
      vistos.add(destino.toLowerCase());
      const ok = await Promise.resolve()
        .then(() => this.mail.sendAlertaPlantao(destino, p.name?.trim() || 'responsável', cond, a.titulo, `${a.corpo} Ninguém confirmou ainda.`, quando))
        .then(() => true)
        .catch((err) => {
          this.logger.warn(`plantão: e-mail do alarme #${a.id} ao usuário #${p.id} falhou: ${err?.message ?? err}`);
          return false;
        });
      if (ok) saiu++;
      await this.registrarToque(a.id, p.id, PASSO_TODOS, 'email', ok ? 'ok' : 'falha', agora);
    }
    if (!saiu) this.logger.warn(`plantão: alarme #${a.id} chegou ao "todos" sem e-mail enviado`);
  }

  private async esgotar(a: LinhaAlarme, agora: Date): Promise<void> {
    const ok = await this.encerrar(a, 'esgotado', agora, 'Ninguém confirmou o alarme. Confira o console.');
    // D7: depois de esgotado, só o log de erro (o mesmo padrão de "não chegou a ninguém").
    if (ok) this.logger.error(`plantão: alarme #${a.id} "${a.titulo}" (${a.chave}) esgotado sem Ciente no condomínio ${a.id_condominio}`);
  }

  /** Encerra (condicional) e manda o fim a quem tocou. */
  private async encerrar(a: LinhaAlarme, motivo: 'esgotado' | 'resolvido' | 'cancelado', agora: Date, texto: string): Promise<boolean> {
    const w = await this.db.plantao_Alarmes.updateMany({
      where: { id: a.id, ciente_em: null, encerrado_em: null },
      data: { encerrado_em: agora, encerrado_motivo: motivo },
    });
    if (w.count !== 1) return false;
    await this.enviarFim(a, motivo, texto, {});
    return true;
  }

  /** Fim (`plantao_alarme_fim`) a quem recebeu o push de alarme, menos `exceto`; ou só a `so`. */
  private async enviarFim(a: LinhaAlarme, motivo: MotivoFimAlarme, texto: string, o: { exceto?: number; so?: number[]; cienteNome?: string | null }): Promise<void> {
    try {
      const ids = o.so ?? (await this.tocados(a.id)).filter((id) => id !== o.exceto);
      if (!ids.length) return;
      const pessoas = await this.pessoas(ids);
      const carga: CargaFimAlarme = { tipo: 'fim', id: a.id, motivo, texto, titulo: a.titulo, cienteNome: o.cienteNome ?? null };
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
    if (a.origem_tipo === 'guarita_alerta' && a.origem_id) {
      await this.db.guarita_Alertas
        .updateMany({ where: { id: a.origem_id, visto_em: null }, data: { visto_em: agora, visto_por: cortar(`Plantão: ${nome}`, 120) } })
        .catch((err: any) => this.logger.warn(`plantão: visto do alerta ${a.origem_id} não gravou: ${err?.message ?? err}`));
    }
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
    await this.enviarFim(a, 'ciente', texto, { exceto: idUser, cienteNome: nome });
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
      const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({ where: { origem_tipo: tipo, origem_id: id, encerrado_em: null } });
      for (const a of linhas) await this.encerrar(a, 'resolvido', new Date(), `Visto no console por ${umaLinha(quem) || 'alguém'}`);
    } catch (err: any) {
      this.logger.warn(`plantão: resolver o alarme do alerta ${id} falhou: ${err?.message ?? err}`);
    }
  }

  /** A causa sumiu (ex.: a central de voz voltou): encerra `cancelado`. Nunca lança. */
  async cancelarPorChave(idCondominio: number, chave: string, texto: string): Promise<void> {
    try {
      const linhas: LinhaAlarme[] = await this.db.plantao_Alarmes.findMany({ where: { id_condominio: idCondominio, chave, encerrado_em: null } });
      for (const a of linhas) await this.encerrar(a, 'cancelado', new Date(), texto);
    } catch (err: any) {
      this.logger.warn(`plantão: cancelar o alarme ${chave} do condomínio ${idCondominio} falhou: ${err?.message ?? err}`);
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

  /** Pode ver/confirmar: foi alcançado por este alarme ou é síndico atual do condomínio. */
  private async podeVer(a: LinhaAlarme, idUser: number): Promise<boolean> {
    if (!Number.isInteger(idUser) || idUser <= 0) return false;
    if (lerFila(a.fila).includes(idUser)) return true;
    const n = await this.db.plantao_Alarmes_Toques.count({ where: { id_alarme: a.id, id_user: idUser } });
    if (n > 0) return true;
    return (await this.condominiosComoSindico(idUser)).includes(a.id_condominio);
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
      where: { id_alarme: idAlarme, canal: 'alarme' },
      select: { id_user: true },
    });
    return [...new Set(l.map((x) => x.id_user))];
  }

  private async registrarToque(idAlarme: number, idUser: number, passo: number, canal: string, resultado: string, agora: Date): Promise<void> {
    await this.db.plantao_Alarmes_Toques
      .create({ data: { id_alarme: idAlarme, id_user: idUser, passo, canal, resultado, criado_em: agora } })
      .catch((err: any) => this.logger.warn(`plantão: toque do alarme #${idAlarme} não gravou: ${err?.message ?? err}`));
  }

  /**
   * Pessoas da fila, na ordem, com app (token) ou e-mail; com os aparelhos que têm o alarme.
   * Sem o filtro `interfone_receber`: estar na lista de alarmes é a adesão (F4/F14). Usuário
   * deslogado (Users.fcm_token nulo) não toca: fica com o e-mail.
   */
  private async pessoas(ids: number[]): Promise<Pessoa[]> {
    const unicos = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
    if (!unicos.length) return [];
    const users: Array<{ id: number; name: string | null; email: string | null; fcm_token: string | null }> = await this.db.users.findMany({
      where: { id: { in: unicos } },
      select: { id: true, name: true, email: true, fcm_token: true },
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
  private async avisarLegado(idAlarme: number, passo: number, pessoas: Pessoa[], e: EntradaAlarme, nomeCond: string, agora: Date): Promise<number> {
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
      const destino = (p.email ?? '').trim();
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
