import { createHash } from 'crypto';
import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../common/mail/mail.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ResponsaveisService } from '../plantao/responsaveis.service';
import { AlarmePlantaoService } from '../plantao/alarme-plantao.service';
import { PASSO_ESPERA, SAIR_DA_ESPERA_MS, rodadaDaEmergencia } from '../plantao/alarme-regras';
import type { RodadaEmergencia } from '../plantao/alarme-regras';
import { unidadeDaChamada } from './interfone.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { adquirirJanela } from './estado-interfone';
import { mascararDocumentosNoTexto } from './documento-no-texto';
import { MOTIVO_PADRAO_ALERTA_IA, PREFIXO_ALERTA_IA } from './alerta-ia-padrao';

/** Tipos de alerta da portaria virtual em `Guarita_Alertas.tipo`. */
export const TIPOS_ALERTA_IA = ['ia_urgente', 'ia_suspeita', 'ia_indisponivel'] as const;
export type TipoAlertaIa = (typeof TIPOS_ALERTA_IA)[number];

/**
 * Alertas da IA por chamada e por tipo, na janela abaixo. Cotas separadas: suspeita nunca gasta
 * a vaga da emergência (2 urgentes por chamada sempre saem). O `ia_indisponivel` do fim não tem cota
 * por chamada: tem a janela por condomínio abaixo.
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
/**
 * 12/12 (C28): numa falha do Bedrock/ARI toda conversa termina em erro, e cada uma mandava um e-mail a
 * cada síndico (centenas por hora, a emergência some no meio e o SMTP compartilhado sofre). Agora o
 * primeiro `ia_indisponivel` do condomínio na janela vai por e-mail; os seguintes ficam só no console
 * (Guarita_Alertas e `alerta:novo`) — quem precisa agir já foi avisado.
 */
export const JANELA_INDISPONIVEL_MS = 30 * 60_000;
/** Sem registro no console, espera até isto o primeiro push/e-mail confirmado para dizer se entregou. */
const PRAZO_CONFIRMA_MS = 3000;
/**
 * Emergência com alarme (E2, 11/12): de quanto em quanto o alerta confere, dentro do prazo acima, se a
 * cascata já entregou (toque do alarme ou e-mail com resultado 'ok') ou se a rodada do responsável de
 * emergência desta chamada já tocou alguém. O acionar corre em segundo plano (E1): a confirmação à IA
 * não espera por ele.
 */
const VIGIA_ENTREGA_MS = 250;
/**
 * Rodada do responsável de emergência que conta como "já tocando" (o toque VoIP expira em 60 s,
 * `VOIP_EXPIRACAO_S` do InterfonePushService). Depois disso, só o alarme ou o aviso comum confirmam.
 */
const JANELA_RODADA_RESPONSAVEL_MS = 60_000;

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

const PREFIXO = PREFIXO_ALERTA_IA;
const MAX_DESCRICAO = 255;
/** Mesmo com portão/unidade de nome enorme, o motivo nunca some da descrição. */
const MIN_MOTIVO = 40;

const MOTIVO_PADRAO: Record<TipoAlertaIa, string> = MOTIVO_PADRAO_ALERTA_IA;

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
  /**
   * C03 (12/12): só o registro no console (Guarita_Alertas e `alerta:novo`), sem push nem e-mail e sem
   * gastar cota — quem chama já limitou a frequência (ex.: teto do plantão passou). Nem a da chamada:
   * `dados` sai com outro prefixo (dadosDoAlerta).
   */
  soConsole?: boolean;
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

const dormir = (ms: number) =>
  new Promise<void>((ok) => {
    const t = setTimeout(ok, ms);
    t.unref?.();
  });

type Destinatario = { id: number; name: string | null; email: string | null; fcm_token: string | null };

/** Chave do alarme da emergência desta chamada (uma cascata por chamada). */
const chaveDaEmergencia = (idChamada: number) => `emergencia:chamada:${idChamada}`;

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
 *    nos últimos 5 min (cobre a outra instância). `ia_indisponivel` não tem cota por chamada, só a
 *    janela por condomínio (JANELA_INDISPONIVEL_MS: o excedente fica só no console);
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
     * responsável já está tocando, o alarme espera por ela. Os demais seguem com push + e-mail, que
     * saem antes do acionar; o acionar corre em segundo plano e nunca segura a resposta à IA (E1).
     * A IA só ouve "entregue" pela cascata com entrega real (toque/e-mail 'ok' ou rodada do
     * responsável que já tocou alguém), conferida dentro do prazo de 3 s (E2).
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
      if (entrada.soConsole === true) {
        return (await this.registrar(c, tipo, descricao, true)) ? { entregue: true } : { entregue: false, motivo: 'sem_destino' };
      }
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
      } else {
        soConsole = !(await this.primeiroIndisponivelDaJanela(c, agora));
      }
      if (soConsole) {
        // B14: passado o teto por hora, fica no console (nada se perde) sem repetir no celular do síndico.
        // C28 (12/12): o mesmo para o indisponível repetido do condomínio dentro da janela.
        this.logger.warn(`portaria virtual: alerta ${tipo} da chamada ${c.id} só no console (teto por hora/janela do portão/condomínio)`);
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
   * O primeiro `ia_indisponivel` do condomínio em JANELA_INDISPONIVEL_MS (de qualquer instância)? Falha
   * do estado conta "sim": na dúvida, avisa.
   */
  private async primeiroIndisponivelDaJanela(c: ChamadaDoAlerta, agora: number): Promise<boolean> {
    try {
      return await adquirirJanela(this.estado, `interfone:ia-alerta:indisponivel:${c.id_condominio}`, agora, JANELA_INDISPONIVEL_MS);
    } catch (e) {
      this.logger.warn(`portaria virtual: janela do alerta de indisponível falhou (chamada ${c.id}): ${(e as Error)?.message ?? e}`);
      return true;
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

  /**
   * `{"id_chamada":50,"origem":"portaria_virtual"}`: o id vem primeiro, para a contagem achar a chamada pelo prefixo.
   * 12/12 (lente interação): o registro só de console começa por `{"so_console":true,` — fica fora do prefixo
   * e não gasta a cota da chamada (a varredura pelo nome e o teto do plantão calavam, na mesma chamada, o
   * alerta de pessoa bloqueada e o "não sou eu").
   */
  private dadosDoAlerta(idChamada: number, soConsole = false): string {
    return JSON.stringify({ ...(soConsole ? { so_console: true } : {}), id_chamada: idChamada, origem: 'portaria_virtual' });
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
  private async registrar(c: ChamadaDoAlerta, tipo: TipoAlertaIa, descricao: string, soConsole = false): Promise<boolean> {
    if (!c.id_facial) return false;
    let alerta: { id: number; created_at: Date };
    try {
      alerta = await this.prisma.guarita_Alertas.create({
        data: {
          id_condominio: c.id_condominio,
          id_device: c.id_facial,
          tipo,
          descricao,
          dados: this.dadosDoAlerta(c.id, soConsole),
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
   * Responsáveis de plantão de emergência (`fila`, na ordem do `daHora`, a mesma do alarme) e os que
   * ainda não são síndicos da lista (`novos`). Emergência ignora `Users.interfone_receber` (quem está
   * de plantão atende mesmo com os avisos do app desligados). Falha aqui nunca tira o aviso aos síndicos.
   */
  private async responsaveisDeEmergencia(idCondominio: number, agora: Date, jaTem: number[]): Promise<{ fila: number[]; novos: Destinatario[] }> {
    if (!this.responsaveis) return { fila: [], novos: [] };
    let fila: number[] = [];
    try {
      fila = (await this.responsaveis.daHora(idCondominio, 'emergencia', agora)).map((r) => r.idUser);
      const ids = fila.filter((id) => !jaTem.includes(id));
      if (ids.length === 0) return { fila, novos: [] };
      const novos = await this.prisma.users.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, email: true, fcm_token: true },
      });
      return { fila, novos };
    } catch (e) {
      this.logger.warn(`portaria virtual: responsáveis de emergência indisponíveis (condomínio ${idCondominio}): ${(e as Error)?.message ?? e}`);
      return { fila, novos: [] };
    }
  }

  /**
   * Quem pode tocar pela cascata do alarme: está na fila de emergência, tem sessão no app
   * (`Users.fcm_token`) e um aparelho com o alarme (`Users_Devices.alarme_versao >= 1`) — o mesmo
   * critério do AlarmePlantaoService. Só estes esperam o acionar; os demais recebem o aviso de hoje na
   * hora. Falha → ninguém (todos recebem na hora: na dúvida, avisa; no máximo em dobro, nunca mudo).
   */
  private async comAlarmeNoAparelho(c: ChamadaDoAlerta, pessoas: Destinatario[], fila: number[]): Promise<Set<number>> {
    const candidatos = pessoas.filter((p) => fila.includes(p.id) && !!p.fcm_token).map((p) => p.id);
    if (!candidatos.length) return new Set();
    try {
      const aparelhos = await this.prisma.users_Devices.findMany({
        where: { id_user: { in: candidatos }, alarme_versao: { gte: 1 } },
        select: { id_user: true, fcm_token: true },
      });
      return new Set(aparelhos.filter((d) => !!d.fcm_token).map((d) => d.id_user));
    } catch (e) {
      this.logger.warn(`portaria virtual: aparelhos com alarme indisponíveis (chamada ${c.id}): ${(e as Error)?.message ?? e}`);
      return new Set();
    }
  }

  /**
   * E1 (11/12): aciona o alarme da emergência (motivo `emergencia`, origem = a chamada) em segundo
   * plano em relação à resposta da IA. Quem podia tocar pela cascata e não ficou na fila aberta
   * (acionar falhou, foi para o legado, limite, outra réplica) recebe o aviso de hoje depois dele:
   * nunca fica mudo. Nunca lança.
   */
  private async cascataDaEmergencia(
    c: ChamadaDoAlerta,
    descricao: string,
    quando: Date,
    esperando: Destinatario[],
    confirmou: () => void,
    aoTerminar: () => void,
  ): Promise<void> {
    const chave = chaveDaEmergencia(c.id);
    let fila = new Set<number>();
    try {
      const r = await this.alarmes!.acionar(
        { idCondominio: c.id_condominio, motivo: 'emergencia', chave, titulo: TITULO_PUSH.ia_urgente ?? 'Emergência na portaria', corpo: descricao, origem: { tipo: 'chamada', id: c.id }, quando },
        quando,
      );
      if (r === 'tocando' || r === 'absorvido') fila = new Set(await this.alarmes!.filaAberta(c.id_condominio, chave));
    } catch (e) {
      this.logger.warn(`portaria virtual: alarme da emergência da chamada ${c.id} falhou: ${(e as Error)?.message ?? e}`);
    } finally {
      aoTerminar();
    }
    const fora = esperando.filter((s) => !fila.has(s.id));
    if (fora.length) await this.avisoComum(c, 'ia_urgente', descricao, quando, fora, confirmou);
  }

  /**
   * E2 + W1 (11/12): enquanto corre o prazo da IA, confere se a cascata entregou de verdade — algum
   * toque do alarme, e-mail ou push comum (teto por pessoa) desta emergência com resultado 'ok' — ou se
   * a rodada do responsável de emergência desta chamada já tocou alguém (tocou_ids).
   * W1: ~1,5 s depois do alerta, sem rodada de emergência começada e com o alarme em espera, tira o
   * alarme da espera (toca todos na hora) e segue conferindo o Toque 'ok' até o prazo. Com rodada
   * começada ou alarme em espera, não para quando o acionar termina: confere até o prazo. Sem rodada e
   * sem espera, para logo que o acionar termina e a última conferência deu não. Falha de consulta conta "não".
   */
  private async vigiarEntrega(c: ChamadaDoAlerta, ate: number, confirmou: () => void, parar: () => boolean, acionarTerminou: () => boolean): Promise<void> {
    const chave = chaveDaEmergencia(c.id);
    const sairEm = ate - PRAZO_CONFIRMA_MS + SAIR_DA_ESPERA_MS;
    let tirouDaEspera = false;
    for (;;) {
      // Já confirmado (ex.: o push comum de outro síndico): o vigia continua só para tirar o alarme da
      // espera sem rodada (W1) — senão os do alarme só tocariam no tick de 10–15 s.
      const jaConfirmado = parar();
      const terminou = acionarTerminou();
      const v = await this.conferirCascata(c, chave);
      // A própria cascata entregou (rodada tocando ou Toque 'ok'): nada mais a vigiar.
      if (v.entregou) {
        if (!jaConfirmado) confirmou();
        return;
      }
      const confirmado = jaConfirmado;
      const podeTirar = !tirouDaEspera && v.emEspera && v.rodada === 'nenhuma' && !!this.alarmes;
      if (podeTirar && Date.now() >= sairEm) {
        tirouDaEspera = true;
        await this.alarmes!.sairDaEspera(c.id_condominio, chave);
        continue;
      }
      if (confirmado && terminou && !podeTirar) return;
      const aguardando = v.emEspera || v.rodada === 'comecando';
      if (!confirmado && terminou && !aguardando) return;
      if (Date.now() + VIGIA_ENTREGA_MS > ate) return;
      await dormir(VIGIA_ENTREGA_MS);
    }
  }

  private async conferirCascata(c: ChamadaDoAlerta, chave: string): Promise<{ entregou: boolean; rodada: RodadaEmergencia; emEspera: boolean }> {
    let rodada: RodadaEmergencia = 'nenhuma';
    try {
      const ch = await this.prisma.interfone_Chamadas.findUnique({
        where: { id: c.id },
        select: { ia_responsavel_motivo: true, ia_chamando_em: true, tocou_ids: true },
      });
      rodada = rodadaDaEmergencia(ch, Date.now(), JANELA_RODADA_RESPONSAVEL_MS);
      if (rodada === 'tocando') return { entregou: true, rodada, emEspera: false };
    } catch (e) {
      this.logger.warn(`portaria virtual: rodada do responsável da chamada ${c.id} não conferiu: ${(e as Error)?.message ?? e}`);
    }
    try {
      const alarme = await this.prisma.plantao_Alarmes.findFirst({
        where: { id_condominio: c.id_condominio, chave },
        orderBy: { id: 'desc' },
        select: { id: true, passo: true, encerrado_em: true },
      });
      if (!alarme) return { entregou: false, rodada, emEspera: false };
      const emEspera = alarme.passo === PASSO_ESPERA && !alarme.encerrado_em;
      const ok = await this.prisma.plantao_Alarmes_Toques.count({ where: { id_alarme: alarme.id, resultado: 'ok', canal: { in: ['alarme', 'email', 'push'] } } });
      return { entregou: ok > 0, rodada, emEspera };
    } catch (e) {
      this.logger.warn(`portaria virtual: toques do alarme da chamada ${c.id} não conferiram: ${(e as Error)?.message ?? e}`);
      return { entregou: false, rodada, emEspera: false };
    }
  }

  private async enviarAosSindicos(
    c: ChamadaDoAlerta,
    tipo: TipoAlertaIa,
    descricao: string,
    quando: Date,
    confirmar: () => void,
  ): Promise<void> {
    let confirmado = false;
    const confirmou = () => {
      confirmado = true;
      confirmar();
    };
    const sindicos: Destinatario[] = await this.prisma.users.findMany({
      where: { is_sindico: 1, sindicosCondominios: { some: { id_condominio: c.id_condominio } } },
      select: { id: true, name: true, email: true, fcm_token: true },
    });
    if (tipo !== 'ia_urgente') {
      await this.avisoComum(c, tipo, descricao, quando, sindicos, confirmou);
      return;
    }
    const resp = await this.responsaveisDeEmergencia(c.id_condominio, quando, sindicos.map((s) => s.id));
    sindicos.push(...resp.novos);
    if (!this.alarmes) {
      await this.avisoComum(c, tipo, descricao, quando, sindicos, confirmou);
      return;
    }
    // Emergência com o alarme (spec 5.6): quem pode tocar pela cascata espera o acionar; os demais
    // (app antigo, sem o alarme, síndico fora da lista de emergência) recebem o aviso de hoje na hora.
    const comAlarme = await this.comAlarmeNoAparelho(c, sindicos, resp.fila);
    const agora = sindicos.filter((s) => !comAlarme.has(s.id));
    const esperando = sindicos.filter((s) => comAlarme.has(s.id));
    // E1: o aviso comum começa antes do acionar, e o acionar não segura a confirmação da IA.
    // Sem ninguém para avisar na hora e com gente na cascata, não é "sem síndico alcançável".
    const comum = this.avisoComum(c, tipo, descricao, quando, agora, confirmou, { semDestinoEhErro: !esperando.length });
    let acionarTerminou = false;
    const cascata = this.cascataDaEmergencia(c, descricao, quando, esperando, confirmou, () => (acionarTerminou = true));
    // E2: "entregue" pela cascata só com entrega real, conferida dentro do prazo da IA.
    const vigia = this.vigiarEntrega(c, quando.getTime() + PRAZO_CONFIRMA_MS, confirmou, () => confirmado, () => acionarTerminou);
    await Promise.all([comum, cascata, vigia]);
  }

  /** Push e e-mail de hoje (`portaria_virtual_alerta` + `sendAlertaPortariaVirtual`) a estas pessoas. */
  private async avisoComum(
    c: ChamadaDoAlerta,
    tipo: TipoAlertaIa,
    descricao: string,
    quando: Date,
    sindicos: Destinatario[],
    confirmou: () => void,
    o: { semDestinoEhErro?: boolean } = {},
  ): Promise<void> {
    const push = COM_PUSH.has(tipo);
    const email = COM_EMAIL.has(tipo);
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
      if (o.semDestinoEhErro === false) return;
      const msg = `sem nenhum síndico alcançável (${push ? 'push' : ''}${push && email ? '/' : ''}${email ? 'e-mail' : ''}) no condomínio ${c.id_condominio}`;
      if (tipo === 'ia_urgente') this.logger.error(`portaria virtual: emergência da chamada ${c.id} ${msg}`);
      else this.logger.warn(`portaria virtual: alerta ${tipo} da chamada ${c.id} ${msg}`);
      return;
    }
    await Promise.all(envios);
    this.logger.log(`portaria virtual: alerta ${tipo} da chamada ${c.id} avisado a ${sindicos.length} síndico(s)`);
  }
}
