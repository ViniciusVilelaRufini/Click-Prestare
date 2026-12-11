import { createHash } from 'crypto';
import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../common/mail/mail.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ResponsaveisService } from '../plantao/responsaveis.service';
import { AlarmePlantaoService } from '../plantao/alarme-plantao.service';
import { unidadeDaChamada } from './interfone.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela } from './estado-interfone';
import { mascararDocumentosNoTexto } from './documento-no-texto';

/** Tipos de alerta da portaria virtual em `Guarita_Alertas.tipo`. */
export const TIPOS_ALERTA_IA = ['ia_urgente', 'ia_suspeita', 'ia_indisponivel'] as const;
export type TipoAlertaIa = (typeof TIPOS_ALERTA_IA)[number];

/**
 * Alertas da IA por chamada e por tipo, na janela abaixo. Cotas separadas: suspeita nunca gasta
 * a vaga da emergência (2 urgentes por chamada sempre saem). O `ia_indisponivel` do fim não tem cota.
 */
export const LIMITE_ALERTAS_POR_TIPO = { ia_urgente: 2, ia_suspeita: 2 } as const;
type TipoComCota = keyof typeof LIMITE_ALERTAS_POR_TIPO;
export const JANELA_ALERTAS_MS = 5 * 60_000;
/**
 * Auditoria 01/12 (B14): teto por hora entre chamadas (trote em série, "Socorro, assalto!" chamada
 * após chamada). Por tipo, então a suspeita nunca gasta a vaga da emergência. Passado o teto, o
 * alerta fica só no console (registro e `alerta:novo`), sem push nem e-mail ao síndico, e a IA ouve
 * `limite`. O primeiro alerta sempre passa (teto >= 1).
 */
export const TETO_ALERTAS_POR_HORA = {
  facial: { ia_urgente: 4, ia_suspeita: 4 },
  condominio: { ia_urgente: 10, ia_suspeita: 10 },
} as const;
export const JANELA_HORA_MS = 60 * 60_000;
/** Alerta igual (mesma descrição, já mascarada) do mesmo portão e tipo neste intervalo não sai de novo. */
export const JANELA_REPETIDO_MS = 2 * 60_000;
/** Sem registro no console, espera até isto o primeiro push/e-mail confirmado para dizer se entregou. */
const PRAZO_CONFIRMA_MS = 3000;

/**
 * O alerta chegou a algum destino? Em `ia_urgente`, só push aceito pelo FCM ou e-mail enviado a
 * um síndico (até 3 s): o console/central é complemento. Nos outros tipos, o registro em
 * Guarita_Alertas também conta. A rota não confirma à IA o que não aconteceu.
 */
export type ResultadoAlertaIa =
  | { entregue: true }
  | { entregue: false; motivo: 'limite' | 'tipo_invalido' | 'sem_destino' | 'falha' };
/** No desligamento, espera os avisos em andamento até isto. */
const ESPERA_DESLIGAR_MS = 10_000;

const PREFIXO = 'Portaria virtual: ';
const MAX_DESCRICAO = 255;
/** Mesmo com portão/unidade de nome enorme, o motivo nunca some da descrição. */
const MIN_MOTIVO = 40;

const MOTIVO_PADRAO: Record<TipoAlertaIa, string> = {
  ia_urgente: 'emergência relatada no portão',
  ia_suspeita: 'atendimento suspeito no portão',
  ia_indisponivel: 'a portaria virtual ficou indisponível',
};

/** Push ao síndico: urgente e suspeita. E-mail: urgente e indisponível. */
const COM_PUSH: ReadonlySet<TipoAlertaIa> = new Set<TipoAlertaIa>(['ia_urgente', 'ia_suspeita']);
const COM_EMAIL: ReadonlySet<TipoAlertaIa> = new Set<TipoAlertaIa>(['ia_urgente', 'ia_indisponivel']);
const TITULO_PUSH: Partial<Record<TipoAlertaIa, string>> = {
  ia_urgente: 'Emergência na portaria',
  ia_suspeita: 'Atenção na portaria',
};

const FMT_QUANDO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** O que o alerta usa da chamada (`InterfoneService.carregar` devolve isto e mais). */
export interface ChamadaDoAlerta {
  id: number;
  id_condominio: number;
  id_facial: number | null;
  condominio?: { nome?: string | null; central_contratada?: number | null } | null;
  apartamento?: { apto: string | null; bloco: string | null } | null;
  facial?: { nome?: string | null } | null;
}

export interface EntradaAlertaIa {
  motivo: string;
  tipo: TipoAlertaIa;
}

/**
 * Corpo da rota `POST ia/alerta` (`{ motivo, urgente }`, ferramenta `alertar_sindico`):
 * `urgente ? 'ia_urgente' : 'ia_suspeita'`. Inválido → null (a rota responde 400). O motivo
 * não é cortado aqui: o serviço ajusta o tamanho, e um alerta nunca se perde por texto longo.
 */
export function entradaDoAlertaDaIa(corpo: unknown): EntradaAlertaIa | null {
  const b = (corpo ?? null) as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return null;
  if (typeof b.motivo !== 'string' || typeof b.urgente !== 'boolean') return null;
  return { motivo: b.motivo, tipo: b.urgente ? 'ia_urgente' : 'ia_suspeita' };
}

/** Início de `Guarita_Alertas.dados` dos alertas da chamada; a vírgula separa a 50 da 500. */
const prefixoDados = (idChamada: number) => `{"id_chamada":${idChamada},`;

/** Resolve com `p`, ou `false` se `p` não resolver em `ms`. */
function comLimite(p: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<boolean>((ok) => {
    timer = setTimeout(() => ok(false), ms);
    timer.unref?.();
  });
  return Promise.race([p, prazo]).finally(() => clearTimeout(timer));
}

/** Texto livre em uma linha: controle e quebras viram espaço. */
function umaLinha(v: unknown): string {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Alerta da portaria virtual ao síndico (`alertar_sindico`, e os `ia_suspeita`/`ia_indisponivel`
 * do fim da conversa). A central é operada só pela IA, sem humano: em emergência a IA orienta o
 * visitante a ligar 190/193 e este serviço avisa quem pode agir.
 *
 *  - `Guarita_Alertas` (id_device = o facial da chamada; sem facial, pula o registro) e
 *    `alerta:novo` no console do prédio e na central, com o mesmo payload do Guarita;
 *  - síndicos do condomínio (`is_sindico = 1` com vínculo em Sindicos_Condominios): push em
 *    `ia_urgente` e `ia_suspeita`, e-mail em `ia_urgente` e `ia_indisponivel`;
 *  - cotas por chamada e por tipo (LIMITE_ALERTAS_POR_TIPO: 2 urgentes e 2 suspeitas, separadas):
 *    memória desta instância (cobre pedidos simultâneos) + contagem em Guarita_Alertas da chamada
 *    nos últimos 5 min (cobre a outra instância). `ia_indisponivel` não tem cota;
 *  - entre chamadas (auditoria 01/12 B14): o mesmo alerta do mesmo portão em JANELA_REPETIDO_MS
 *    não sai de novo, e o teto por hora (TETO_ALERTAS_POR_HORA, portão e condomínio) deixa o
 *    excedente só no console; os dois no estado_compartilhado (memória sem a tabela);
 *  - o documento no motivo sai mascarado (o telefone de retorno fica).
 *
 * `alertar` devolve `{ entregue }`: na emergência, no primeiro envio confirmado ao síndico (até
 * 3 s); nos outros tipos, logo depois do registro (ou do primeiro envio, sem registro). O resto do
 * push e do e-mail segue em segundo plano (o SMTP pode levar segundos e o serviço de voz espera a
 * rota por 5 s). Nunca lança.
 */
@Injectable()
export class InterfoneIaAlertaService implements OnModuleDestroy {
  private readonly logger = new Logger(InterfoneIaAlertaService.name);
  /** Instantes dos alertas da IA por chamada e tipo (`<id>:<tipo>`, só a janela de 5 min). */
  private readonly recentes = new Map<string, number[]>();
  private readonly avisos = new Set<Promise<void>>();
  /** Teto por hora e repetição: tabela estado_compartilhado (vale entre as instâncias); sem ela, memória. */
  private readonly estado: EstadoCompartilhado;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    @Optional() private readonly realtime?: RealtimeGateway,
    /** Emergência também toca os responsáveis de plantão (não só os síndicos). */
    @Optional() private readonly responsaveis?: ResponsaveisService,
    /**
     * Emergência: quem tem o app com o alarme toca pela cascata (com "Ciente"); se a chamada do
     * responsável já está tocando, o alarme espera por ela. Os demais seguem com push + e-mail.
     */
    @Optional() private readonly alarmes?: AlarmePlantaoService,
  ) {
    this.estado = new EstadoCompartilhado(prisma as any);
  }

  async alertar(c: ChamadaDoAlerta, entrada: EntradaAlertaIa): Promise<ResultadoAlertaIa> {
    try {
      const tipo = entrada?.tipo;
      if (!(TIPOS_ALERTA_IA as readonly string[]).includes(tipo)) {
        this.logger.warn(`portaria virtual: tipo de alerta desconhecido na chamada ${c?.id}`);
        return { entregue: false, motivo: 'tipo_invalido' };
      }
      const agora = Date.now();
      const descricao = this.descricao(c, entrada.motivo, tipo);
      let soConsole = false;
      if (tipo !== 'ia_indisponivel') {
        // B14: o mesmo alerta de novo em pouco tempo não sai (nem gasta a cota da chamada).
        if (await this.repetido(c, tipo, descricao, agora)) {
          this.logger.warn(`portaria virtual: alerta ${tipo} repetido ignorado (chamada ${c.id})`);
          return { entregue: false, motivo: 'limite' };
        }
        // Reserva na memória (síncrona): dois pedidos ao mesmo tempo não passam juntos.
        if (!this.reservar(c.id, tipo, agora)) {
          this.logger.warn(`portaria virtual: alerta ${tipo} ignorado, limite da chamada ${c.id}`);
          return { entregue: false, motivo: 'limite' };
        }
        if ((await this.contarNoBanco(c, tipo, agora)) >= LIMITE_ALERTAS_POR_TIPO[tipo]) {
          this.logger.warn(`portaria virtual: alerta ${tipo} ignorado, limite da chamada ${c.id} (banco)`);
          return { entregue: false, motivo: 'limite' };
        }
        soConsole = !(await this.dentroDoTetoPorHora(c, tipo));
      }
      if (soConsole) {
        // B14: passado o teto por hora, fica no console (nada se perde) sem repetir no celular do síndico.
        this.logger.warn(`portaria virtual: alerta ${tipo} da chamada ${c.id} só no console (teto por hora do portão/condomínio)`);
        await this.registrar(c, tipo, descricao);
        return { entregue: false, motivo: 'limite' };
      }
      // Síndicos e envios começam junto com o registro (não esperam o banco gravar).
      const aviso = this.avisarSindicos(c, tipo, descricao, new Date(agora));
      this.emSegundoPlano(aviso.todos);
      // O prazo da confirmação conta desde o início do alerta (a contagem no banco já gastou
      // parte dele) e corre junto com o registro: o serviço de voz desiste da rota em 5 s.
      const confirmado = comLimite(aviso.primeiro, Math.max(0, PRAZO_CONFIRMA_MS - (Date.now() - agora)));
      let registrado = false;
      const registro = this.registrar(c, tipo, descricao).then((ok) => {
        registrado = ok;
      });
      if (tipo !== 'ia_urgente') {
        await registro;
        if (registrado || (await confirmado)) return { entregue: true };
        return { entregue: false, motivo: 'sem_destino' };
      }
      // Emergência: o console é complemento (a central não tem humano) — só conta push aceito
      // ou e-mail enviado a um síndico. O registro termina em segundo plano.
      this.emSegundoPlano(registro);
      if (await confirmado) return { entregue: true };
      this.logger.error(
        `portaria virtual: emergência da chamada ${c.id} sem aviso confirmado ao síndico (push/e-mail)${registrado ? '; só no console' : ''}`,
      );
      return { entregue: false, motivo: 'sem_destino' };
    } catch (e) {
      this.logger.error(`portaria virtual: alerta da chamada ${c?.id} falhou: ${(e as Error)?.message ?? e}`);
      return { entregue: false, motivo: 'falha' };
    }
  }

  /** Espera push e e-mail ainda em andamento (testes e desligamento). Nunca lança. */
  async aguardarAvisos(): Promise<void> {
    await Promise.allSettled([...this.avisos]);
  }

  async onModuleDestroy(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.aguardarAvisos(), new Promise<void>((r) => (timer = setTimeout(r, ESPERA_DESLIGAR_MS)))]);
    clearTimeout(timer);
  }

  // ---------------------------------------------------------------- limite

  private reservar(idChamada: number, tipo: TipoComCota, agora: number): boolean {
    for (const [chave, lista] of this.recentes) {
      const vivos = lista.filter((t) => agora - t < JANELA_ALERTAS_MS);
      if (vivos.length) this.recentes.set(chave, vivos);
      else this.recentes.delete(chave);
    }
    const chave = `${idChamada}:${tipo}`;
    const lista = this.recentes.get(chave) ?? [];
    if (lista.length >= LIMITE_ALERTAS_POR_TIPO[tipo]) return false;
    lista.push(agora);
    this.recentes.set(chave, lista);
    return true;
  }

  /**
   * Mesmo alerta (descrição mascarada igual, sem diferença de caixa) do mesmo portão e tipo nos
   * últimos JANELA_REPETIDO_MS, de qualquer instância. Falha do estado conta "não": na dúvida, avisa.
   */
  private async repetido(c: ChamadaDoAlerta, tipo: TipoComCota, descricao: string, agora: number): Promise<boolean> {
    const hash = createHash('sha256').update(descricao.toLowerCase()).digest('hex').slice(0, 32);
    const chave = `interfone:ia-alerta:repetido:${c.id_condominio}:${c.id_facial ?? '-'}:${tipo}:${hash}`;
    try {
      return !(await adquirirJanela(this.estado, chave, agora, JANELA_REPETIDO_MS));
    } catch (e) {
      this.logger.warn(`portaria virtual: conferência de alerta repetido falhou (chamada ${c.id}): ${(e as Error)?.message ?? e}`);
      return false;
    }
  }

  /**
   * Soma 1 no teto por hora do condomínio e do portão (TETO_ALERTAS_POR_HORA). false = passou de
   * algum (o do condomínio volta, se foi o do portão). Falha do estado conta "dentro": na dúvida, avisa.
   */
  private async dentroDoTetoPorHora(c: ChamadaDoAlerta, tipo: TipoComCota): Promise<boolean> {
    const chaveCond = `interfone:ia-alerta:hora:c:${c.id_condominio}:${tipo}`;
    try {
      if (!(await this.estado.incrementarSeAbaixo(chaveCond, TETO_ALERTAS_POR_HORA.condominio[tipo], JANELA_HORA_MS))) return false;
      if (!c.id_facial) return true;
      const chaveFacial = `interfone:ia-alerta:hora:f:${c.id_facial}:${tipo}`;
      if (await this.estado.incrementarSeAbaixo(chaveFacial, TETO_ALERTAS_POR_HORA.facial[tipo], JANELA_HORA_MS)) return true;
      await this.estado.decrementar(chaveCond).catch(() => undefined);
      return false;
    } catch (e) {
      this.logger.warn(`portaria virtual: teto por hora dos alertas falhou (chamada ${c.id}): ${(e as Error)?.message ?? e}`);
      return true;
    }
  }

  /** Alertas deste tipo desta chamada nos últimos 5 min (de qualquer instância). Falha conta 0: na dúvida, avisa. */
  private async contarNoBanco(c: ChamadaDoAlerta, tipo: TipoComCota, agora: number): Promise<number> {
    if (!c.id_facial) return 0;
    try {
      return await this.prisma.guarita_Alertas.count({
        where: {
          id_condominio: c.id_condominio,
          id_device: c.id_facial,
          tipo,
          created_at: { gte: new Date(agora - JANELA_ALERTAS_MS) },
          dados: { startsWith: prefixoDados(c.id) },
        },
      });
    } catch (e) {
      this.logger.warn(`portaria virtual: contagem de alertas da chamada ${c.id} falhou: ${(e as Error)?.message ?? e}`);
      return 0;
    }
  }

  /** `{"id_chamada":50,"origem":"portaria_virtual"}`: o id vem primeiro, para a contagem achar a chamada pelo prefixo. */
  private dadosDoAlerta(idChamada: number): string {
    return JSON.stringify({ id_chamada: idChamada, origem: 'portaria_virtual' });
  }

  // ---------------------------------------------------------------- registro

  /**
   * "Portaria virtual: <motivo> — <portão> (<unidade>)", até 255; corta o motivo, nunca o portão.
   * O documento no motivo sai mascarado (B14: vai a push, e-mail e Guarita_Alertas); o telefone fica.
   */
  private descricao(c: ChamadaDoAlerta, motivo: string, tipo: TipoAlertaIa): string {
    const texto = mascararDocumentosNoTexto(umaLinha(motivo)) || MOTIVO_PADRAO[tipo];
    const portao = umaLinha(c.facial?.nome);
    const unidade = umaLinha(unidadeDaChamada(c));
    const sufixo = `${portao ? ` — ${portao}` : ''}${unidade ? ` (${unidade})` : ''}`;
    const cabe = Math.max(MIN_MOTIVO, MAX_DESCRICAO - PREFIXO.length - sufixo.length);
    const motivoCabe = texto.length > cabe ? `${texto.slice(0, cabe - 1).trimEnd()}…` : texto;
    return `${PREFIXO}${motivoCabe}${sufixo}`.slice(0, MAX_DESCRICAO);
  }

  /**
   * Guarita_Alertas + `alerta:novo` (console do prédio; central quando contratada). Devolve se
   * gravou. Falha só vai ao log.
   */
  private async registrar(c: ChamadaDoAlerta, tipo: TipoAlertaIa, descricao: string): Promise<boolean> {
    if (!c.id_facial) return false;
    let alerta: { id: number; created_at: Date };
    try {
      alerta = await this.prisma.guarita_Alertas.create({
        data: {
          id_condominio: c.id_condominio,
          id_device: c.id_facial,
          tipo,
          descricao,
          dados: this.dadosDoAlerta(c.id),
        },
        select: { id: true, created_at: true },
      });
    } catch (e) {
      this.logger.error(`portaria virtual: registro do alerta da chamada ${c.id} falhou: ${(e as Error)?.message ?? e}`);
      return false;
    }
    if (!this.realtime) return true;
    try {
      const dados = {
        id: alerta.id,
        id_condominio: c.id_condominio,
        condominio: c.condominio?.nome ?? '',
        tipo,
        descricao,
        created_at: alerta.created_at,
        // R-emerg (30/11): na emergência, a chamada e a marca para o console/central TOCAREM (não só listar).
        ...(tipo === 'ia_urgente' ? { id_chamada: c.id, urgente: true, tocar: true } : {}),
      };
      this.realtime.emitirPortaria(c.id_condominio, 'alerta:novo', dados);
      if (c.condominio?.central_contratada === 1) this.realtime.emitirCentral('alerta:novo', dados);
    } catch (e) {
      this.logger.warn(`portaria virtual: aviso do alerta ${alerta.id} em tempo real falhou: ${(e as Error)?.message ?? e}`);
    }
    return true;
  }

  // ---------------------------------------------------------------- síndicos

  private emSegundoPlano(p: Promise<void>): void {
    const aviso = p.catch((e) => this.logger.error(`portaria virtual: aviso aos síndicos falhou: ${(e as Error)?.message ?? e}`));
    this.avisos.add(aviso);
    void aviso.finally(() => this.avisos.delete(aviso));
  }

  /**
   * Push e e-mail aos síndicos. `primeiro` resolve `true` no primeiro envio confirmado (push
   * aceito pelo FCM ou e-mail enviado) e `false` quando todos terminaram sem nenhum; `todos`
   * termina com o último envio (fica em segundo plano).
   */
  private avisarSindicos(
    c: ChamadaDoAlerta,
    tipo: TipoAlertaIa,
    descricao: string,
    quando: Date,
  ): { primeiro: Promise<boolean>; todos: Promise<void> } {
    let confirmar!: (ok: boolean) => void;
    const primeiro = new Promise<boolean>((ok) => (confirmar = ok));
    const todos = (async () => {
      try {
        await this.enviarAosSindicos(c, tipo, descricao, quando, () => confirmar(true));
      } finally {
        confirmar(false); // sem efeito se algum envio já confirmou
      }
    })();
    return { primeiro, todos };
  }

  /**
   * Responsáveis de plantão de emergência que ainda não são síndicos da lista. Emergência ignora
   * `Users.interfone_receber` (quem está de plantão atende mesmo com os avisos do app desligados).
   * Falha aqui nunca tira o aviso aos síndicos.
   */
  private async responsaveisDeEmergencia(idCondominio: number, agora: Date, jaTem: number[]) {
    if (!this.responsaveis) return [];
    try {
      const ids = (await this.responsaveis.daHora(idCondominio, 'emergencia', agora)).map((r) => r.idUser).filter((id) => !jaTem.includes(id));
      if (ids.length === 0) return [];
      return await this.prisma.users.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, email: true, fcm_token: true },
      });
    } catch (e) {
      this.logger.warn(`portaria virtual: responsáveis de emergência indisponíveis (condomínio ${idCondominio}): ${(e as Error)?.message ?? e}`);
      return [];
    }
  }

  /**
   * Aciona o alarme da emergência (motivo `emergencia`, origem = a chamada). Devolve quem está na fila
   * do alarme (tocando ou esperando a chamada). Falha → vazio: todos seguem com o aviso de hoje.
   */
  private async alarmeDaEmergencia(c: ChamadaDoAlerta, descricao: string, quando: Date): Promise<Set<number>> {
    if (!this.alarmes) return new Set();
    try {
      const chave = `emergencia:chamada:${c.id}`;
      const r = await this.alarmes.acionar(
        { idCondominio: c.id_condominio, motivo: 'emergencia', chave, titulo: TITULO_PUSH.ia_urgente ?? 'Emergência na portaria', corpo: descricao, origem: { tipo: 'chamada', id: c.id }, quando },
        quando,
      );
      if (r !== 'tocando' && r !== 'absorvido') return new Set();
      return new Set(await this.alarmes.filaAberta(c.id_condominio, chave));
    } catch (e) {
      this.logger.warn(`portaria virtual: alarme da emergência da chamada ${c.id} falhou: ${(e as Error)?.message ?? e}`);
      return new Set();
    }
  }

  private async enviarAosSindicos(
    c: ChamadaDoAlerta,
    tipo: TipoAlertaIa,
    descricao: string,
    quando: Date,
    confirmou: () => void,
  ): Promise<void> {
    const push = COM_PUSH.has(tipo);
    const email = COM_EMAIL.has(tipo);
    let sindicos = await this.prisma.users.findMany({
      where: { is_sindico: 1, sindicosCondominios: { some: { id_condominio: c.id_condominio } } },
      select: { id: true, name: true, email: true, fcm_token: true },
    });
    if (tipo === 'ia_urgente') sindicos.push(...(await this.responsaveisDeEmergencia(c.id_condominio, quando, sindicos.map((s) => s.id))));
    if (tipo === 'ia_urgente') {
      const noAlarme = await this.alarmeDaEmergencia(c, descricao, quando);
      if (noAlarme.size) {
        // Quem está na cascata do alarme não recebe também o push/e-mail comum (o e-mail sai no "todos").
        confirmou();
        sindicos = sindicos.filter((s) => !noAlarme.has(s.id));
        if (!sindicos.length) return;
      }
    }
    const condominio = umaLinha(c.condominio?.nome);
    const envios: Promise<unknown>[] = [];

    if (push) {
      const titulo = `${TITULO_PUSH[tipo]}${condominio ? ` — ${condominio}` : ''}`;
      const dados = { type: 'portaria_virtual_alerta', id_condominio: String(c.id_condominio), id_chamada: String(c.id), tipo };
      // sendPushNotification já leva aos outros aparelhos do mesmo dono.
      const tokens = new Set(sindicos.map((s) => s.fcm_token).filter((t): t is string => !!t));
      for (const token of tokens) {
        envios.push(
          this.notifications
            .sendPushNotification(token, titulo, descricao, dados)
            // null = Firebase desligado ou token morto: não conta como entregue.
            .then((id) => id != null && confirmou())
            .catch((e) => this.logger.warn(`portaria virtual: push ao síndico falhou (chamada ${c.id}): ${(e as Error)?.message ?? e}`)),
        );
      }
    }

    if (email) {
      const texto = FMT_QUANDO.format(quando).replace(', ', ' ');
      const vistos = new Set<string>();
      for (const s of sindicos) {
        const destino = (s.email ?? '').trim();
        if (!destino || vistos.has(destino.toLowerCase())) continue;
        vistos.add(destino.toLowerCase());
        envios.push(
          this.mail
            .sendAlertaPortariaVirtual(destino, s.name?.trim() || 'síndico', condominio, descricao, texto)
            .then(() => confirmou())
            // O MailService já registra o destinatário mascarado; aqui só o id.
            .catch((e) => this.logger.warn(`portaria virtual: e-mail ao síndico #${s.id} falhou (chamada ${c.id}): ${(e as Error)?.message ?? e}`)),
        );
      }
    }

    if (!envios.length) {
      const msg = `sem nenhum síndico alcançável (${push ? 'push' : ''}${push && email ? '/' : ''}${email ? 'e-mail' : ''}) no condomínio ${c.id_condominio}`;
      if (tipo === 'ia_urgente') this.logger.error(`portaria virtual: emergência da chamada ${c.id} ${msg}`);
      else this.logger.warn(`portaria virtual: alerta ${tipo} da chamada ${c.id} ${msg}`);
      return;
    }
    await Promise.all(envios);
    this.logger.log(`portaria virtual: alerta ${tipo} da chamada ${c.id} avisado a ${sindicos.length} síndico(s)`);
  }
}
