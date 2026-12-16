import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EstadoCompartilhado } from '../common/estado-compartilhado';
import { CAPACIDADE_CREDENCIAL_TTL_MS, chaveAgenteCredencial } from './credencial-facial.util';

/**
 * Ponte entre a nuvem e o "Agente Local" instalado na LAN do condomínio.
 *
 * PROBLEMA QUE RESOLVE
 * --------------------
 * O backend roda na nuvem. Os dispositivos (facial/catraca/botoeira) ficam na
 * rede local do condomínio com IP privado (ex.: 192.168.1.50), que NÃO é
 * roteável pela internet. A nuvem não consegue abrir uma conexão direta até o
 * aparelho.
 *
 * SOLUÇÃO (outbound polling)
 * --------------------------
 * Um agente leve roda numa máquina sempre-ligada do condomínio. Ele conecta
 * PARA FORA (nuvem → não precisa liberar porta no roteador), faz polling de
 * comandos pendentes, executa no aparelho da LAN e devolve o resultado.
 *
 *   Operador clica "Acionar" → FacialService → AgentBridge.enqueue(...)
 *     → comando entra na fila do device (tabela agente_comandos)
 *   Agente faz GET /facial/agent/:token/poll → recebe o comando
 *     → executa http://192.168.1.50/... na LAN
 *     → POST /facial/agent/:token/result com o resultado
 *   enqueue() resolve a Promise com o resultado (ou timeout)
 *
 * VÁRIAS INSTÂNCIAS
 * -----------------
 * A API roda em 2 instâncias atrás do ALB: o operador enfileira numa e o
 * agente faz poll (e devolve o resultado) em qualquer uma. Por isso a fila de
 * comandos, o último poll e o status do aparelho moram no banco
 * (agente_comandos, agente_dispositivos_estado) e a telemetria em
 * estado_compartilhado. A instância que enfileirou espera o resultado
 * consultando a tabela a cada RESULTADO_POLL_MS (uma query para todos os
 * comandos em espera). `isOnline`/`isDeviceOnline` continuam síncronos: leem
 * um cache local atualizado do banco a cada CACHE_REFRESH_MS.
 *
 * Sem banco (modo offline / testes sem Prisma) tudo fica em memória, como
 * antes. Comandos continuam efêmeros: expiram em segundos e a faxina apaga.
 */
const RESULTADO_POLL_MS = 300;
const CACHE_REFRESH_MS = 5_000;
/**
 * Quanto um poll do boot espera a primeira leitura do cache (J8). Passou disso, a reconexão é
 * avaliada com o que houver em memória (o comportamento de antes) em vez de segurar o agente.
 */
const CACHE_INICIAL_ESPERA_MAX_MS = 5_000;
/** Heartbeat no banco no máximo a cada X por device (o agente faz poll a cada 2s). */
const HEARTBEAT_GRAVA_A_CADA_MS = 10_000;
const FAXINA_MS = 60_000;
const TELEMETRIA_TTL_MS = 24 * 60 * 60 * 1000;
/** Pedido de "Atualizar agora" espera o próximo poll do agente por até 2 min. */
const PEDIDO_ATUALIZACAO_TTL_MS = 2 * 60 * 1000;
/**
 * Primeira versão do agente que entende `verificar_atualizacao` no poll e
 * reporta `atualizacao` na telemetria. As anteriores ignoram o campo e seguem
 * no ciclo de 6 h.
 */
export const VERSAO_AGENTE_COM_ATUALIZAR_AGORA = '2026.11.11.1';
/**
 * Primeira versão do agente com o comando `interfone_config` (G1). A API só
 * oferece a configuração automática do facial a agente nesta versão ou acima
 * (pela telemetria). Ajustar quando a versão for de fato publicada.
 */
export const VERSAO_AGENTE_COM_INTERFONE_CONFIG = '2026.11.28';
/**
 * Primeira versão do agente com `interfone_copia`/`interfone_restaurar` e os
 * ajustes da bancada de 28/11 no `interfone_config` ("Usar como interfone").
 * A configuração automática só é oferecida a partir dela: sem cópia de
 * segurança, nada é aplicado no aparelho.
 */
export const VERSAO_AGENTE_COM_INTERFONE_COPIA = '2026.12.02';
/** Primeira versão do agente com `info`, `relogio_acertar` e `reiniciar` (suporte remoto, fase 2). */
export const VERSAO_AGENTE_COM_SUPORTE_APARELHO = '2026.12.15.1';
/** Primeira versão do agente com `diag_listagem` (diagnóstico só leitura da listagem de usuários do Dahua). */
export const VERSAO_AGENTE_COM_DIAG_LISTAGEM = '2026.12.15.2';
/**
 * Folga descontada do `ttl_ms` entregue ao agente: o trajeto do poll até o
 * agente e do resultado de volta. Sem ela o agente poderia executar um
 * comando no último instante e o resultado chegar com a nuvem já desistida.
 */
const FOLGA_TRAJETO_TTL_MS = 3_000;

/** `ttl_ms` de um comando que a nuvem abandona em `expiraEmMs` (nunca negativo). */
function ttlDoComando(expiraEmMs: number, agoraMs: number): number {
  return Math.max(0, Math.round(expiraEmMs - agoraMs - FOLGA_TRAJETO_TTL_MS));
}

@Injectable()
export class AgentBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentBridgeService.name);

  /** Janela em que o device é considerado "online" desde o último poll. */
  private readonly onlineTtlMs = Number(
    process.env.AGENT_ONLINE_TTL_MS ?? 45_000,
  );
  /**
   * BASE de quanto a nuvem espera o agente responder antes de desistir do
   * comando. O tempo de cada comando é a base × o fator do tipo — ver
   * {@link timeoutDoComando}.
   */
  private readonly commandTimeoutMs = Number(
    process.env.AGENT_COMMAND_TIMEOUT_MS ?? 15_000,
  );
  /** Intervalo sugerido de polling enviado ao agente. */
  readonly pollIntervalMs = Number(process.env.AGENT_POLL_INTERVAL_MS ?? 2_000);

  /** Janela para considerar o status do APARELHO (na LAN) ainda recente. */
  private readonly deviceStatusTtlMs = Number(
    process.env.AGENT_DEVICE_STATUS_TTL_MS ?? 60_000,
  );

  /** deviceId → timestamp do último poll (heartbeat). Cache do banco quando há banco. */
  private readonly lastSeen = new Map<number, number>();
  /** deviceId → quando ESTA instância gravou o heartbeat no banco pela última vez. */
  private readonly heartbeatGravadoEm = new Map<number, number>();
  /** deviceId → status do aparelho na LAN reportado pelo agente (ping periódico). */
  private readonly deviceStatus = new Map<
    number,
    { online: boolean; at: number }
  >();
  /** deviceId → timestamp de quando o aparelho ficou offline (modo memória). */
  private readonly deviceOfflineSince = new Map<number, number>();
  /** deviceId → se já abriu ocorrência para esta queda offline (modo memória). */
  private readonly deviceTicketOpened = new Map<number, boolean>();
  /** commandId → comando aguardando resposta (enfileirado POR ESTA instância). */
  private readonly pending = new Map<string, PendingCommand>();
  /** Comandos que expiraram nesta instância: o resultado atrasado ainda é aproveitado (Ruling 13). */
  private readonly expirados = new Map<string, { command: AgentCommand; deviceId: number; enfileiradoEm: number; ate: number }>();
  private readonly ouvintesAtrasados: Array<(r: ResultadoAtrasado) => void | Promise<void>> = [];
  /** deviceId → fila de commandIds ainda não entregues no poll (modo memória). */
  private readonly queue = new Map<number, string[]>();
  /** idCondominio → última telemetria recebida do Agente Local (tarefa 7). */
  private readonly estado: EstadoCompartilhado;

  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private conferindoResultados = false;

  constructor(@Optional() private readonly prisma?: PrismaService) {
    this.estado = new EstadoCompartilhado(prisma);
    if (prisma) {
      this.timers.push(setInterval(() => void this.conferirResultados(), RESULTADO_POLL_MS));
      this.timers.push(setInterval(() => void this.atualizarCache(), CACHE_REFRESH_MS));
      this.timers.push(setInterval(() => void this.faxina(), FAXINA_MS));
      // Sem unref, specs que instanciam o serviço com Prisma deixariam o Jest pendurado.
      for (const t of this.timers) t.unref?.();
    }
  }

  /**
   * J8: semeia o `lastSeen` do banco já no boot. Sem isso a instância nova (deploy) começava com o
   * mapa vazio e o primeiro poll de cada aparelho contava como reconexão. Não bloqueia o boot:
   * `reconectando` espera esta mesma leitura antes de decidir.
   */
  onModuleInit() {
    void this.garantirCacheInicial();
  }

  onModuleDestroy() {
    for (const t of this.timers) clearInterval(t);
  }

  /** true depois que o cache leu o banco com sucesso pelo menos uma vez. */
  private cacheCarregado = false;
  /** Leitura inicial em andamento, dividida entre os polls que chegam juntos no boot. */
  private cacheInicial?: Promise<void>;

  private garantirCacheInicial(): Promise<void> {
    if (this.cacheCarregado || !this.db) return Promise.resolve();
    if (!this.cacheInicial) {
      const leitura = this.atualizarCache().finally(() => {
        this.cacheInicial = undefined;
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const teto = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, CACHE_INICIAL_ESPERA_MAX_MS);
        timer.unref?.();
      });
      this.cacheInicial = Promise.race([leitura, teto]).finally(() => {
        if (timer) clearTimeout(timer);
      });
    }
    return this.cacheInicial;
  }

  /**
   * Dos `deviceIds`, quais estavam OFFLINE antes deste poll (= o agente acabou de reconectar).
   * Chamar ANTES de `poll`/`pollVarios`, que marcam o heartbeat. Diferente de `isOnline` puro, só
   * decide depois de ler do banco o último poll gravado (J8): na instância recém-subida o mapa em
   * memória está vazio, e o aparelho que fez poll na instância antiga segundos antes não reconectou
   * — só é reconexão se o último poll gravado for mais velho que o TTL de online.
   */
  async reconectando(deviceIds: readonly number[]): Promise<Set<number>> {
    await this.garantirCacheInicial();
    return new Set(deviceIds.filter((id) => !this.isOnline(id)));
  }

  /**
   * true depois que o banco respondeu "tabela não existe" (SQL
   * 2026-11-04-multi-instancia.sql ainda não aplicado). Daí em diante esta
   * instância usa a fila/estado em memória — o comportamento de antes, que
   * funciona com UMA instância. Mesmo padrão do EstadoCompartilhado.
   */
  private tabelasAusentes = false;

  /** Banco disponível e com as tabelas do modelo (Prisma falso de teste não tem). */
  private get db(): any | null {
    const p: any = this.prisma;
    if (this.tabelasAusentes) return null;
    if (!p || !p.isConnected || !p.agente_Comandos || !p.agente_Dispositivos_Estado) return null;
    return p;
  }

  /**
   * Erro de "tabela não existe" (Prisma P2021 / MySQL 1146)? Liga o modo
   * memória e loga ERROR uma vez só. Devolve true para o chamador cair no
   * caminho em memória; false = erro de outra natureza.
   */
  private tabelaAusente(err: any): boolean {
    const codigo = err?.code;
    const msg = String(err?.message ?? '');
    const ausente =
      codigo === 'P2021' || codigo === 'ER_NO_SUCH_TABLE' || /1146|does(?: not|n't) exist/i.test(msg);
    if (!ausente) return false;
    if (!this.tabelasAusentes) {
      this.tabelasAusentes = true;
      this.logger.error(
        'Tabelas agente_comandos/agente_dispositivos_estado não existem — aplicar prisma/sql/2026-11-04-multi-instancia.sql. ' +
          'Usando fila em memória (funciona com UMA instância; NÃO é seguro com mais de uma).',
      );
    }
    return true;
  }

  /** Registra que o agente desse device fez polling agora. */
  heartbeat(deviceId: number): void {
    const agora = Date.now();
    this.lastSeen.set(deviceId, agora);
    const db = this.db;
    if (!db) return;
    const ultima = this.heartbeatGravadoEm.get(deviceId) ?? 0;
    if (agora - ultima < HEARTBEAT_GRAVA_A_CADA_MS) return;
    this.heartbeatGravadoEm.set(deviceId, agora);
    const em = new Date(agora);
    db.agente_Dispositivos_Estado
      .upsert({
        where: { id_device: deviceId },
        create: { id_device: deviceId, ultimo_poll_em: em },
        update: { ultimo_poll_em: em },
      })
      .catch((err: any) => {
        this.heartbeatGravadoEm.delete(deviceId);
        if (this.tabelaAusente(err)) return;
        this.logger.warn(`Heartbeat do device ${deviceId} não gravou: ${err?.message ?? err}`);
      });
  }

  /** True se um agente fez poll deste device dentro da janela de TTL (em qualquer instância). */
  isOnline(deviceId: number): boolean {
    const t = this.lastSeen.get(deviceId);
    return t !== undefined && Date.now() - t < this.onlineTtlMs;
  }

  /** Timestamp (ms) do último poll do agente para este device, ou null se nunca visto. */
  lastSeenAt(deviceId: number): number | null {
    return this.lastSeen.get(deviceId) ?? null;
  }

  /**
   * Agente reportou o status do aparelho (alcançável ou não) na LAN. A
   * máquina de estados (offline há 10 min → abre ocorrência uma vez) fica no
   * banco: o agente reporta em instâncias alternadas e, com o estado em cada
   * processo, as duas abririam (ou nenhuma abriria) a ocorrência.
   */
  async reportDeviceStatus(deviceId: number, online: boolean): Promise<{
    changed: boolean;
    previous: boolean | null;
    shouldOpenTicket: boolean;
    shouldResolveTicket: boolean;
  }> {
    const db = this.db;
    if (!db) return this.reportDeviceStatusEmMemoria(deviceId, online);
    try {
      return await this.reportDeviceStatusNoBanco(db, deviceId, online);
    } catch (err: any) {
      if (this.tabelaAusente(err)) return this.reportDeviceStatusEmMemoria(deviceId, online);
      throw err;
    }
  }

  private async reportDeviceStatusNoBanco(db: any, deviceId: number, online: boolean) {
    const agora = Date.now();
    const linha = await db.agente_Dispositivos_Estado.findUnique({ where: { id_device: deviceId } });
    const lastKnownOnline =
      linha?.aparelho_online === null || linha?.aparelho_online === undefined ? null : linha.aparelho_online === 1;
    let offlineDesde: Date | null = linha?.offline_desde ? new Date(linha.offline_desde) : null;
    let ticketAberto = linha?.ticket_aberto === 1;
    let shouldOpenTicket = false;
    let shouldResolveTicket = false;

    if (online) {
      offlineDesde = null;
      if (ticketAberto) {
        ticketAberto = false;
        shouldResolveTicket = true;
      }
    } else if (!offlineDesde) {
      offlineDesde = new Date(agora);
    } else if (agora - offlineDesde.getTime() >= 10 * 60 * 1000 && !ticketAberto) {
      ticketAberto = true;
      shouldOpenTicket = true;
    }

    const dados = {
      aparelho_online: online ? 1 : 0,
      aparelho_status_em: new Date(agora),
      offline_desde: offlineDesde,
      ticket_aberto: ticketAberto ? 1 : 0,
    };
    if (shouldOpenTicket || shouldResolveTicket) {
      // Transição de ocorrência: UPDATE condicional para que só UM reporte
      // concorrente (duas instâncias ao mesmo tempo) abra/resolva o ticket.
      const r = await db.agente_Dispositivos_Estado.updateMany({
        where: { id_device: deviceId, ticket_aberto: shouldOpenTicket ? 0 : 1 },
        data: dados,
      });
      if (Number(r?.count ?? 0) !== 1) {
        shouldOpenTicket = false;
        shouldResolveTicket = false;
      }
    } else {
      await db.agente_Dispositivos_Estado.upsert({
        where: { id_device: deviceId },
        create: { id_device: deviceId, ...dados },
        update: dados,
      });
    }
    this.deviceStatus.set(deviceId, { online, at: agora });

    return {
      changed: lastKnownOnline !== null ? lastKnownOnline !== online : false,
      previous: lastKnownOnline,
      shouldOpenTicket,
      shouldResolveTicket,
    };
  }

  private reportDeviceStatusEmMemoria(deviceId: number, online: boolean) {
    const prev = this.deviceStatus.get(deviceId);
    const lastKnownOnline = prev ? prev.online : null;

    this.deviceStatus.set(deviceId, { online, at: Date.now() });

    let shouldOpenTicket = false;
    let shouldResolveTicket = false;

    if (online) {
      this.deviceOfflineSince.delete(deviceId);
      if (this.deviceTicketOpened.get(deviceId)) {
        this.deviceTicketOpened.delete(deviceId);
        shouldResolveTicket = true;
      }
    } else {
      if (!this.deviceOfflineSince.has(deviceId)) {
        this.deviceOfflineSince.set(deviceId, Date.now());
      } else {
        const offlineSince = this.deviceOfflineSince.get(deviceId)!;
        const offlineDuration = Date.now() - offlineSince;
        if (offlineDuration >= 10 * 60 * 1000 && !this.deviceTicketOpened.get(deviceId)) {
          this.deviceTicketOpened.set(deviceId, true);
          shouldOpenTicket = true;
        }
      }
    }

    // Só considera alterado se tinha status anterior conhecido e ele mudou
    const changed = lastKnownOnline !== null ? (lastKnownOnline !== online) : false;

    return {
      changed,
      previous: lastKnownOnline,
      shouldOpenTicket,
      shouldResolveTicket,
    };
  }

  /**
   * Status do APARELHO: true=online, false=offline (reporte recente do agente),
   * null=desconhecido (sem reporte recente — ex.: agente caiu). Diferente de
   * isOnline(), que é sobre o AGENTE estar fazendo polling.
   */
  isDeviceOnline(deviceId: number): boolean | null {
    const s = this.deviceStatus.get(deviceId);
    if (!s || Date.now() - s.at >= this.deviceStatusTtlMs) return null;
    return s.online;
  }

  /**
   * Quanto a nuvem espera o resultado de um comando deste tipo: a base
   * (AGENT_COMMAND_TIMEOUT_MS, 15 s) × o fator do tipo (FATOR_TIMEOUT_POR_TIPO).
   */
  timeoutDoComando(type: AgentCommandType): number {
    const fator = Object.prototype.hasOwnProperty.call(FATOR_TIMEOUT_POR_TIPO, type)
      ? FATOR_TIMEOUT_POR_TIPO[type]
      : 1;
    return Math.round(this.commandTimeoutMs * fator);
  }

  /**
   * Enfileira um comando para o agente e devolve uma Promise que resolve
   * quando o agente reporta o resultado — ou com {ok:false} se o agente não
   * estiver online ou estourar o timeout. NUNCA rejeita: o chamador decide o
   * que fazer com ok=false (ex.: trigger registra falha auditável).
   */
  enqueue(deviceId: number, command: AgentCommandInput): Promise<AgentResult> {
    if (!this.isOnline(deviceId)) {
      return Promise.resolve({
        ok: false,
        error: 'Agente local não está conectado para este dispositivo.',
      });
    }

    const id = randomBytes(8).toString('hex');
    const db = this.db;
    const timeoutMs = this.timeoutDoComando(command.type);
    return new Promise<AgentResult>((resolve) => {
      const enfileiradoEm = Date.now();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.lembrarExpirado(id, { ...command, id }, deviceId, enfileiradoEm);
        this.logger.warn(
          `Comando ${id} (${command.type}) device ${deviceId} expirou sem resposta do agente`,
        );
        const esgotado: AgentResult = { ok: false, error: 'Tempo esgotado: o agente local não respondeu.' };
        // Não entregue ainda? Some da fila — o agente não executa um comando
        // que a nuvem já deu como perdido (ex.: abrir a porta 1 min depois).
        // Grave 14/12: e só nesse caso é CERTO que nada chegou ao aparelho
        // (`naoEntregue`). Entregue e sem resposta, o driver pode ter aberto o
        // relé e a resposta se perdido: quem abre portão não tenta outro caminho.
        const q = this.queue.get(deviceId);
        const naFila = q ? q.indexOf(id) : -1;
        if (naFila >= 0) {
          q!.splice(naFila, 1);
          resolve({ ...esgotado, naoEntregue: true });
          return;
        }
        if (!db) {
          resolve(esgotado);
          return;
        }
        db.agente_Comandos
          .deleteMany({ where: { id, status: 'pendente' } })
          .then((r: any) => resolve(Number(r?.count ?? 0) === 1 ? { ...esgotado, naoEntregue: true } : esgotado))
          .catch(() => resolve(esgotado));
      }, timeoutMs);

      const pendente: PendingCommand = {
        command: { ...command, id },
        deviceId,
        resolve,
        timer,
        expiraEm: Date.now() + timeoutMs,
      };
      this.pending.set(id, pendente);

      const naFilaEmMemoria = () => {
        const q = this.queue.get(deviceId) ?? [];
        q.push(id);
        this.queue.set(deviceId, q);
      };
      if (!db) {
        naFilaEmMemoria();
        return;
      }
      db.agente_Comandos
        .create({
          data: {
            id,
            id_device: deviceId,
            comando: JSON.stringify(pendente.command),
            status: 'pendente',
            expira_em: new Date(Date.now() + timeoutMs),
          },
        })
        .catch((err: any) => {
          // SQL não aplicado: o comando vai para a fila em memória e o poll
          // (que também cai para memória) entrega — a porta abre igual.
          if (this.tabelaAusente(err)) {
            if (this.pending.has(id)) naFilaEmMemoria();
            return;
          }
          // Só o código/nome do erro: a mensagem do Prisma repete os dados do
          // create — o comando inteiro, com a senha SIP do interfone_config.
          this.logger.error(`Comando ${id} (${command.type}) não entrou na fila do banco: ${err?.code ?? err?.name ?? 'erro'}`);
          this.finalizar(id, { ok: false, error: 'Falha ao enfileirar o comando para o agente local.' });
        });
    });
  }

  /**
   * Chamado pelo agente. Marca heartbeat e drena a fila de comandos do device.
   * Os comandos continuam em `pending` (na instância que enfileirou)
   * aguardando o resultado.
   */
  async poll(deviceId: number): Promise<AgentCommand[]> {
    return (await this.pollVarios([deviceId])).get(deviceId) ?? [];
  }

  /**
   * Poll de VÁRIOS devices de uma vez (modo condomínio: o agente pergunta por
   * todos os aparelhos a cada ~2 s). Mesmo efeito de chamar {@link poll} para
   * cada um — heartbeat, fila em memória, entrega única — mas lê a fila do
   * banco numa consulta só, em vez de uma por device.
   * Devolve deviceId → comandos, na ordem em que foram enfileirados.
   */
  async pollVarios(deviceIds: readonly number[]): Promise<Map<number, AgentCommand[]>> {
    const porDevice = new Map<number, AgentCommand[]>();
    for (const deviceId of deviceIds) {
      if (porDevice.has(deviceId)) continue;
      this.heartbeat(deviceId);
      // Sempre drena a fila em memória: é onde caem os comandos quando não há
      // banco ou quando as tabelas ainda não existem.
      const ids = this.queue.get(deviceId) ?? [];
      this.queue.set(deviceId, []);
      const cmds: AgentCommand[] = [];
      const agora = Date.now();
      for (const id of ids) {
        const p = this.pending.get(id);
        // `ttl_ms`: quanto falta para ESTA instância desistir do comando. O
        // agente descarta o comando que esperar mais que isso na fila dele.
        if (p) cmds.push({ ...p.command, ttl_ms: ttlDoComando(p.expiraEm, agora) });
      }
      porDevice.set(deviceId, cmds);
    }
    const db = this.db;
    if (!db || porDevice.size === 0) return porDevice;
    try {
      const doBanco = await this.pollNoBanco(db, [...porDevice.keys()]);
      for (const [deviceId, cmds] of doBanco) porDevice.get(deviceId)?.push(...cmds);
    } catch (err: any) {
      if (!this.tabelaAusente(err)) throw err;
    }
    return porDevice;
  }

  private async pollNoBanco(db: any, deviceIds: number[]): Promise<Map<number, AgentCommand[]>> {
    // UMA leitura para todos os devices; `criado_em asc` global preserva a
    // ordem dentro de cada device ao agrupar.
    const linhas: Array<{ id: string; id_device: number; comando: string; expira_em: Date | string }> =
      await db.agente_Comandos.findMany({
        where: { id_device: { in: deviceIds }, status: 'pendente', expira_em: { gt: new Date() } },
        orderBy: { criado_em: 'asc' },
        select: { id: true, id_device: true, comando: true, expira_em: true },
      });
    const porDevice = new Map<number, AgentCommand[]>();
    for (const l of linhas) {
      // Entrega única: dois polls simultâneos (instâncias diferentes) não
      // entregam o mesmo comando duas vezes.
      const r = await db.agente_Comandos.updateMany({
        where: { id: l.id, status: 'pendente' },
        data: { status: 'entregue' },
      });
      if (Number(r?.count ?? 0) !== 1) continue;
      try {
        const cmd = JSON.parse(l.comando) as AgentCommand;
        // Mesmo prazo que a instância que enfileirou usa para desistir (expira_em).
        const expiraEm = new Date(l.expira_em).getTime();
        if (Number.isFinite(expiraEm)) cmd.ttl_ms = ttlDoComando(expiraEm, Date.now());
        const lista = porDevice.get(l.id_device);
        if (lista) lista.push(cmd);
        else porDevice.set(l.id_device, [cmd]);
      } catch {
        this.logger.warn(`Comando ${l.id} com JSON inválido — descartado`);
      }
    }
    return porDevice;
  }

  /**
   * Chamado pelo agente para reportar o resultado de um comando.
   *
   * `devicesDoToken`: ids dos devices que o token de quem postou pode operar
   * (o próprio device, ou os do condomínio). O resultado só vale se o comando
   * é de um deles — sem isso, quem tivesse o token de UM condomínio e um id de
   * comando resolveria (ou falsificaria "porta aberta" de) comando de outro.
   * Fora da lista é tratado como comando desconhecido: sem efeito, sem erro.
   * Omitido = sem restrição (só para chamadas internas/testes; as rotas do
   * agente SEMPRE passam).
   */
  async submitResult(
    commandId: string,
    result: AgentResult,
    devicesDoToken?: readonly number[],
  ): Promise<void> {
    // O corpo da rota é público: um objeto aqui viraria filtro do Prisma.
    if (typeof commandId !== 'string' || !commandId) return;
    // `naoEntregue` é só da nuvem (grave 14/12): o agente não diz que o comando não chegou nele.
    if (result && typeof result === 'object' && 'naoEntregue' in result) {
      result = { ...result };
      delete result.naoEntregue;
    }
    // Mesma instância que enfileirou: entrega direto, sem esperar a conferência.
    const pendente = this.pending.get(commandId);
    if (pendente) {
      if (devicesDoToken && !devicesDoToken.includes(pendente.deviceId)) return;
      this.finalizar(commandId, result);
      await this.db?.agente_Comandos.deleteMany({ where: { id: commandId } }).catch(() => undefined);
      return;
    }
    // Expirou NESTA instância: o resultado chegou tarde, mas o aparelho fez o trabalho (Ruling 13).
    const expirado = this.expirados.get(commandId);
    if (expirado && expirado.ate > Date.now()) {
      if (devicesDoToken && !devicesDoToken.includes(expirado.deviceId)) return;
      this.expirados.delete(commandId);
      await this.db?.agente_Comandos.deleteMany({ where: { id: commandId } }).catch(() => undefined);
      await this.avisarAtrasado(expirado, result);
      return;
    }
    const db = this.db;
    if (!db) return; // já expirou ou desconhecido — ignora
    if (devicesDoToken && devicesDoToken.length === 0) return;
    // Expirou em OUTRA instância (prazo do banco vencido, ainda entregue): esta trata o atraso.
    try {
      const [linha]: any[] = await db.agente_Comandos.findMany({
        where: {
          id: commandId,
          status: 'entregue',
          ...(devicesDoToken ? { id_device: { in: [...devicesDoToken] } } : {}),
        },
        select: { id: true, id_device: true, comando: true, expira_em: true },
      });
      const expiraEm = linha ? new Date(linha.expira_em).getTime() : NaN;
      if (linha && Number.isFinite(expiraEm) && expiraEm <= Date.now()) {
        const r = await db.agente_Comandos.deleteMany({ where: { id: commandId, status: 'entregue' } });
        if (Number(r?.count ?? 0) === 1) {
          let command: AgentCommand | null = null;
          try {
            command = JSON.parse(linha.comando) as AgentCommand;
          } catch {
            /* comando ilegível: nada a aproveitar */
          }
          if (command) {
            const timeout = this.timeoutDoComando(command.type);
            await this.avisarAtrasado(
              { command, deviceId: Number(linha.id_device), enfileiradoEm: expiraEm - timeout },
              result,
            );
          }
        }
        return;
      }
    } catch (err: any) {
      if (!this.tabelaAusente(err)) throw err;
    }
    try {
      await db.agente_Comandos.updateMany({
        where: {
          id: commandId,
          status: { in: ['pendente', 'entregue'] },
          ...(devicesDoToken ? { id_device: { in: [...devicesDoToken] } } : {}),
        },
        data: { status: 'concluido', resultado: JSON.stringify(result ?? {}) },
      });
    } catch (err: any) {
      if (!this.tabelaAusente(err)) throw err;
    }
  }

  /**
   * Inscreve quem precisa saber de um resultado que chegou depois do prazo (Ruling 13). O ouvinte
   * deve ser rápido (a resposta ao agente espera por ele) e nunca registrar segredos do comando.
   */
  aoResultadoAtrasado(fn: (r: ResultadoAtrasado) => void | Promise<void>): void {
    this.ouvintesAtrasados.push(fn);
  }

  private lembrarExpirado(id: string, command: AgentCommand, deviceId: number, enfileiradoEm: number) {
    const agora = Date.now();
    for (const [k, v] of this.expirados) if (v.ate <= agora) this.expirados.delete(k);
    // Sem a foto: só o que o ouvinte precisa para achar a linha (tipo, IDs, credencial).
    const { fotoBase64: _foto, ...semFoto } = command;
    this.expirados.set(id, { command: semFoto as AgentCommand, deviceId, enfileiradoEm, ate: agora + EXPIRADO_LEMBRADO_MS });
  }

  private async avisarAtrasado(
    e: { command: AgentCommand; deviceId: number; enfileiradoEm: number },
    result: AgentResult,
  ): Promise<void> {
    const { fotoBase64: _foto, ...command } = e.command;
    this.logger.warn(`Comando ${command.id} (${command.type}) device ${e.deviceId}: resultado chegou depois do prazo`);
    for (const fn of this.ouvintesAtrasados) {
      try {
        await fn({ command: command as AgentCommand, deviceId: e.deviceId, result, enfileiradoEm: new Date(e.enfileiradoEm) });
      } catch (err: any) {
        this.logger.warn(`Resultado atrasado do comando ${command.id} não aproveitado: ${err?.message ?? err}`);
      }
    }
  }

  private finalizar(id: string, result: AgentResult) {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.resolve(result);
  }

  /** Busca no banco os resultados dos comandos que ESTA instância espera. */
  private async conferirResultados() {
    const db = this.db;
    const agora = Date.now();
    const expirados = [...this.expirados.entries()].filter(([, v]) => v.ate > agora).map(([k]) => k);
    if (!db || (this.pending.size === 0 && expirados.length === 0) || this.conferindoResultados) return;
    this.conferindoResultados = true;
    try {
      const ids = [...this.pending.keys(), ...expirados];
      const prontos: Array<{ id: string; resultado: string | null }> = await db.agente_Comandos.findMany({
        where: { id: { in: ids }, status: 'concluido' },
        select: { id: true, resultado: true },
      });
      for (const l of prontos) {
        let r: AgentResult = { ok: false, error: 'Resultado ilegível do agente.' };
        try {
          r = JSON.parse(l.resultado ?? '{}');
        } catch {
          /* mantém o erro */
        }
        const expirado = this.expirados.get(l.id);
        if (expirado) {
          // Concluído no banco, mas esta instância já tinha desistido: resultado atrasado.
          this.expirados.delete(l.id);
          await this.avisarAtrasado(expirado, r);
        } else this.finalizar(l.id, r);
      }
      if (prontos.length) {
        await db.agente_Comandos.deleteMany({ where: { id: { in: prontos.map((l) => l.id) } } });
      }
    } catch (err: any) {
      if (!this.tabelaAusente(err)) this.logger.warn(`Conferência de resultados do agente falhou: ${err?.message ?? err}`);
    } finally {
      this.conferindoResultados = false;
    }
  }

  /** Traz do banco o último poll e o status do aparelho vistos por QUALQUER instância. */
  private async atualizarCache() {
    const db = this.db;
    if (!db) return;
    try {
      const linhas: any[] = await db.agente_Dispositivos_Estado.findMany();
      this.cacheCarregado = true;
      for (const l of linhas) {
        const poll = l.ultimo_poll_em ? new Date(l.ultimo_poll_em).getTime() : null;
        if (poll !== null && poll > (this.lastSeen.get(l.id_device) ?? 0)) this.lastSeen.set(l.id_device, poll);
        const statusEm = l.aparelho_status_em ? new Date(l.aparelho_status_em).getTime() : null;
        if (statusEm !== null && l.aparelho_online !== null && statusEm > (this.deviceStatus.get(l.id_device)?.at ?? 0)) {
          this.deviceStatus.set(l.id_device, { online: l.aparelho_online === 1, at: statusEm });
        }
      }
    } catch (err: any) {
      if (!this.tabelaAusente(err)) this.logger.warn(`Atualização do cache do agente falhou: ${err?.message ?? err}`);
    }
  }

  /** Apaga comandos vencidos (entregues sem resultado, ou de instância que morreu). */
  private async faxina() {
    const db = this.db;
    if (!db) return;
    try {
      await db.agente_Comandos.deleteMany({ where: { expira_em: { lt: new Date(Date.now() - 5 * 60 * 1000) } } });
    } catch (err: any) {
      if (!this.tabelaAusente(err)) this.logger.warn(`Faxina de agente_comandos falhou: ${err?.message ?? err}`);
    }
  }

  /**
   * Chamado pelo agente (POST condo/:token/telemetria, ~1x/min) para
   * atualizar o retrato de saúde do condomínio: versão, SO, saúde por
   * device e fila offline pendente. Guardado em estado_compartilhado (TTL
   * 24h) — o portal lê em qualquer instância.
   *
   * `payload` é `unknown` de propósito: a rota é `@Public()` (autenticada só
   * pelo token do device, sem JWT) e `@SkipThrottle()`, sob o limite global de
   * body (2 MB, common/limite-corpo.ts) — `AgentTelemetriaPayload` é só um tipo do TypeScript, apagado
   * em tempo de execução, então sem `sanitizarTelemetria()` um payload
   * malicioso ou de um agente com bug seria guardado do jeito que chegou
   * (string gigante, array enorme, campos a mais). Sanitiza SEMPRE, aqui
   * dentro — não depende do chamador lembrar de sanitizar antes de chamar.
   */
  async setTelemetria(idCondominio: number, payload: unknown): Promise<void> {
    const telemetria: AgentTelemetria = {
      recebido_em: new Date().toISOString(),
      ...sanitizarTelemetria(payload),
    };
    await this.estado.definir(`agente:telemetria:${idCondominio}`, telemetria, TELEMETRIA_TTL_MS);
  }

  /** Última telemetria do condomínio, ou null se o agente nunca reportou. */
  async getTelemetria(idCondominio: number): Promise<AgentTelemetria | null> {
    const e = await this.estado.obter<AgentTelemetria>(`agente:telemetria:${idCondominio}`);
    return e?.valor ?? null;
  }

  /**
   * "Atualizar agora" (portal): marca o pedido para o agente conferir a versão
   * no próximo poll. Fica no estado compartilhado, como o pedido de descoberta
   * (DescobertaService.pedirProcura): o portal pede numa instância e o agente
   * faz poll na outra.
   */
  async pedirVerificacaoDeAtualizacao(idCondominio: number): Promise<void> {
    await this.estado.definir(`agente:pedido-atualizacao:${idCondominio}`, true, PEDIDO_ATUALIZACAO_TTL_MS);
  }

  /** true uma vez por pedido, só enquanto válido (entrega única mesmo com as duas instâncias no poll). */
  async consumirPedidoDeAtualizacao(idCondominio: number): Promise<boolean> {
    return (await this.estado.consumirUmaVez<boolean>(`agente:pedido-atualizacao:${idCondominio}`)) !== null;
  }

  // ---- Módulo Guarita: agente que não fala com ele ----
  /** Só para não gravar a cada poll (a cada ~2 s): uma escrita por condomínio a cada minuto, por instância. */
  private readonly avisoGuaritaGravadoEm = new Map<string, number>();

  /**
   * O poll veio de um agente que NÃO declarou `capacidades=guarita` num
   * condomínio com Guarita (o Guarita foi omitido da lista). Fica 3 min no
   * estado compartilhado para o console avisar "atualize o agente".
   */
  async marcarAgenteSemGuarita(idCondominio: number, semSuporte: boolean): Promise<void> {
    const chave = `guarita:agente-sem-suporte:${idCondominio}`;
    const memo = `${chave}:${semSuporte ? 1 : 0}`;
    const agora = Date.now();
    if (agora - (this.avisoGuaritaGravadoEm.get(memo) ?? 0) < 60_000) return;
    this.avisoGuaritaGravadoEm.set(memo, agora);
    if (this.avisoGuaritaGravadoEm.size > 5000) this.avisoGuaritaGravadoEm.clear();
    if (semSuporte) await this.estado.definir(chave, true, 3 * 60 * 1000);
    else await this.estado.remover(chave);
  }

  /** O último agente deste condomínio fez poll sem a capacidade `guarita`? */
  async agenteSemGuarita(idCondominio: number): Promise<boolean> {
    return (await this.estado.obter<boolean>(`guarita:agente-sem-suporte:${idCondominio}`)) !== null;
  }

  // ---- PIN/QR no facial: agente que sabe gravar a credencial (C1) ----
  /** Uma escrita por condomínio e valor a cada minuto, por instância (o poll é a cada ~2 s). */
  private readonly capacidadeCredencialGravadaEm = new Map<string, number>();

  /**
   * O poll do condomínio declarou (ou não) `credencial_facial`. Guardado no estado compartilhado por
   * 15 min, renovado pelos polls: o último agente que falou vale. Sem a declaração, a nuvem trata os
   * terminais como "só rosto" — o agente antigo ignoraria a credencial e gravaria o ID = PIN.
   */
  async marcarCapacidadeCredencial(idCondominio: number, declara: boolean): Promise<void> {
    const memo = `${idCondominio}:${declara ? 1 : 0}`;
    const agora = Date.now();
    if (agora - (this.capacidadeCredencialGravadaEm.get(memo) ?? 0) < 60_000) return;
    this.capacidadeCredencialGravadaEm.set(memo, agora);
    this.capacidadeCredencialGravadaEm.delete(`${idCondominio}:${declara ? 0 : 1}`);
    if (this.capacidadeCredencialGravadaEm.size > 5000) this.capacidadeCredencialGravadaEm.clear();
    await this.estado.definir(chaveAgenteCredencial(idCondominio), declara, CAPACIDADE_CREDENCIAL_TTL_MS);
  }

  /**
   * O último agente do condomínio declarou `credencial_facial`? `null` = não se sabe (nenhum poll
   * nos últimos 15 min, ou leitura falhou): quem decide trata como agente fora (nada de credencial
   * é gravado nem citado).
   */
  async agenteFalaCredencial(idCondominio: number): Promise<boolean | null> {
    try {
      const e = await this.estado.obter<boolean>(chaveAgenteCredencial(idCondominio));
      return e === null ? null : e.valor === true;
    } catch {
      return null;
    }
  }

  // ---- Suporte remoto: agente que sabe executar pedidos de suporte ----
  private readonly capacidadeSuporteGravadaEm = new Map<string, number>();

  /** Mesmo padrão da credencial: uma escrita por condomínio e valor a cada minuto, por instância. */
  async marcarCapacidadeSuporte(idCondominio: number, declara: boolean): Promise<void> {
    const memo = `${idCondominio}:${declara ? 1 : 0}`;
    const agora = Date.now();
    if (agora - (this.capacidadeSuporteGravadaEm.get(memo) ?? 0) < 60_000) return;
    this.capacidadeSuporteGravadaEm.set(memo, agora);
    this.capacidadeSuporteGravadaEm.delete(`${idCondominio}:${declara ? 0 : 1}`);
    if (this.capacidadeSuporteGravadaEm.size > 5000) this.capacidadeSuporteGravadaEm.clear();
    await this.estado.definir(`agente:cap-suporte:${idCondominio}`, declara, CAPACIDADE_CREDENCIAL_TTL_MS);
  }

  /** O último agente do condomínio declarou `suporte`? `null` = não se sabe (sem poll recente ou leitura falhou). */
  async agenteFalaSuporte(idCondominio: number): Promise<boolean | null> {
    try {
      const e = await this.estado.obter<boolean>(`agente:cap-suporte:${idCondominio}`);
      return e === null ? null : e.valor === true;
    } catch {
      return null;
    }
  }

  // ---- Tela inteira do computador (forma B): agente que sabe subir o ajudante de tela ----
  private readonly capacidadeTelaGravadaEm = new Map<string, number>();

  /** Mesmo padrão do suporte: uma escrita por condomínio e valor a cada minuto, por instância. */
  async marcarCapacidadeTela(idCondominio: number, declara: boolean): Promise<void> {
    const memo = `${idCondominio}:${declara ? 1 : 0}`;
    const agora = Date.now();
    if (agora - (this.capacidadeTelaGravadaEm.get(memo) ?? 0) < 60_000) return;
    this.capacidadeTelaGravadaEm.set(memo, agora);
    this.capacidadeTelaGravadaEm.delete(`${idCondominio}:${declara ? 0 : 1}`);
    if (this.capacidadeTelaGravadaEm.size > 5000) this.capacidadeTelaGravadaEm.clear();
    await this.estado.definir(`agente:cap-tela:${idCondominio}`, declara, CAPACIDADE_CREDENCIAL_TTL_MS);
  }

  /** O último agente do condomínio declarou `tela`? `null` = não se sabe (sem poll recente ou leitura falhou). */
  async agenteFalaTela(idCondominio: number): Promise<boolean | null> {
    try {
      const e = await this.estado.obter<boolean>(`agente:cap-tela:${idCondominio}`);
      return e === null ? null : e.valor === true;
    } catch {
      return null;
    }
  }
}

export type AgentCommandType =
  | 'ping'
  | 'open_door'
  | 'enroll'
  | 'update'
  | 'remove'
  | 'snapshot'
  | 'list_users'
  | 'remove_users'
  // Módulo Guarita: aciona um relé pelo comando 13 (com gera_evt). Um clique =
  // um frame; o Guarita não responde ao 13, o agente confirma a escrita.
  | 'guarita_rele'
  // Interfone (G1): grava a conta SIP e a lista telefônica no facial Intelbras.
  // NÃO validado em aparelho — só pela rota manual do síndico até a bancada.
  | 'interfone_config'
  // "Usar como interfone": cópia de segurança (só leitura) e "Desfazer" (reaplica a cópia).
  | 'interfone_copia'
  | 'interfone_restaurar'
  // PIN no facial: lê/ajusta o "modo de verificação" do terminal (Dahua: AccessControl[0].Method).
  | 'modo_verificacao'
  // Suporte remoto (fase 2): informações, acerto do relógio e reinício do aparelho.
  | 'info'
  | 'relogio_acertar'
  | 'reiniciar'
  // Diagnóstico só leitura: 3 formas de listar os usuários do facial Dahua (orçamento de 17 s no agente).
  | 'diag_listagem';

/**
 * Fator sobre a base (AGENT_COMMAND_TIMEOUT_MS) por tipo de comando.
 *
 * 1× — uma ou duas requisições curtas ao aparelho, e o operador está
 * esperando (porta, teste de conexão, foto): falhar rápido vale mais.
 *
 * 5/3 (25 s com a base de 15 s) — comandos que fazem VÁRIAS requisições em sequência, cada uma com o
 * timeout de LAN do agente (8 s):
 *   - enroll/update: remove + grava usuário + sobe a foto (+ nova tentativa
 *     de update do rosto) — até 4 chamadas no Dahua, 2–3 no Hikvision/Control iD;
 *   - list_users: contagem + uma chamada por página de usuários;
 *   - remove_users: uma chamada por lote, ou por pessoa (Hikvision/Control iD);
 *   - diag_listagem: login RPC2 + contagem + página + logout, startFind/doFind/stopFind e recordFinder;
 *   - interfone_config: lê e grava a conta SIP, lê a lista telefônica e grava
 *     só os contatos que mudaram (uma chamada por contato).
 * Com 15 s a nuvem desistia de um cadastro que o agente ainda estava
 * terminando — e o rosto ficava "pendente" mesmo tendo entrado no aparelho.
 * 25 s fica abaixo dos 30 s de resposta da origem no CloudFront da API
 * (OriginReadTimeout conferido em 10/11/2026): acima disso a requisição que
 * espera o comando recebe 504 antes de a nuvem responder.
 *
 * 2/3 (10 s) — `guarita_rele`: abrir portão pelo Guarita. Abertura velha não
 * pode sair minutos depois do clique; 10 s na fila é o mesmo teto do
 * `open_door` no agente (core/despacho.js).
 */
const FATOR_TIMEOUT_POR_TIPO: Record<AgentCommandType, number> = {
  ping: 1,
  open_door: 1,
  remove: 1,
  snapshot: 1,
  enroll: 5 / 3,
  update: 5 / 3,
  list_users: 5 / 3,
  remove_users: 5 / 3,
  guarita_rele: 2 / 3,
  interfone_config: 5 / 3,
  interfone_copia: 5 / 3,
  interfone_restaurar: 5 / 3,
  modo_verificacao: 1,
  info: 1,
  relogio_acertar: 1,
  reiniciar: 1,
  diag_listagem: 5 / 3,
};

/** Contato da lista telefônica do facial (comando `interfone_config`). */
export interface ContatoInterfoneAgente {
  /** Texto na tela do facial (o agente tira acento e "·"). Nunca nome de morador. */
  nome: string;
  /** Ramal discado (só dígitos). */
  numero: string;
  bloco: string;
  andar: string;
}

/** Dados do comando `interfone_config`. A senha vai só ao agente, nunca ao log. */
export interface InterfoneConfigAgente {
  servidor: string;
  porta: number;
  conta: string;
  senha: string;
  contatos: ContatoInterfoneAgente[];
  /** Grava mesmo com conta SIP de outro servidor no aparelho (confirmado pelo síndico). */
  forcar?: boolean;
  /** Lista vazia só remove os contatos do Prestare com isto. */
  remover?: boolean;
}

/**
 * Cópia de segurança do facial (resultado de `interfone_copia`, argumento de
 * `interfone_restaurar`): seções do configManager como o aparelho mostrou.
 * Leva a senha SIP que estava no aparelho — nunca vai para log, auditoria ou
 * resposta ao console.
 */
export interface CopiaInterfoneAgente {
  formato?: number;
  lido_em?: string;
  secoes: { SIP: Record<string, string>; Encode?: Record<string, string> | null };
}

export interface AgentCommandInput {
  type: AgentCommandType;
  externalId?: string;
  nome?: string;
  fotoBase64?: string;
  /** PIN/cartão do visitante (enroll/update). Contrato lido pelos drivers do agente; nunca logar. */
  credencial?: {
    senha: string;
    cartao?: string;
    modo: 'id_e_senha' | 'so_pin';
    /** ID ainda não confirmado como nosso: o agente confere conflito antes de gravar. */
    nova?: boolean;
    /** Cartões (QR) de visitas anteriores com o mesmo PIN, a apagar antes de gravar. */
    cartoesAntigos?: string[];
  };
  faceId?: string;
  faceIds?: string[];
  /** Validade no aparelho (Dahua "YYYY-MM-DD HH:MM:SS"). Default = permanente. */
  validFrom?: string;
  validTo?: string;
  userTimes?: number;
  /**
   * `guarita_rele`: receptor (tipo 1/2/3/6, endereço CAN **1..8**, como aparece
   * no Guarita e em Guarita_Portoes.num_receptor) e relé (1..4). Quem subtrai 1
   * para o byte do protocolo (0..7) é o AGENTE; converter aqui abriria o
   * receptor vizinho.
   */
  payload?: { tipo_receptor: number; num_receptor: number; rele: number };
  /** `interfone_config`: conta SIP e lista telefônica a gravar no facial. */
  interfone?: InterfoneConfigAgente;
  /** `interfone_restaurar`: a cópia guardada antes do Prestare. */
  copia?: CopiaInterfoneAgente;
  /** `modo_verificacao`: 'ler' só lê; 'ajustar' grava o modo que aceita senha/cartão. */
  acao?: 'ler' | 'ajustar';
}

export interface AgentCommand extends AgentCommandInput {
  id: string;
  /**
   * Só na ENTREGA (poll): milissegundos que faltam para a nuvem desistir do
   * comando, já descontada a folga de trajeto (mínimo 0). O agente não executa
   * o comando que esperar mais que isso na fila dele — sem isso um "abrir
   * porta" preso atrás de um aparelho mudo executava depois do timeout da
   * nuvem. Opcional: agente antigo ignora o campo.
   */
  ttl_ms?: number;
}

export interface AgentResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  /**
   * Só da nuvem (nunca do agente — `submitResult` descarta): o prazo acabou com o comando ainda na
   * fila, sem ter sido entregue ao agente. Certeza de que nada chegou ao aparelho (grave 14/12).
   */
  naoEntregue?: boolean;
  /**
   * Classificação da falha feita pelo agente (ex.: 'credencial',
   * 'sem_resposta', 'recusado', 'protocolo_inesperado'). Agente antigo não
   * manda — ver FacialDeviceClientService.diagnosticar.
   */
  motivo?: string;
  faceId?: string;
  /** enroll/update com credencial: o ID já existia no aparelho e não é nosso — nada gravado (ok:false). */
  conflito?: boolean;
  /** enroll/update com credencial (ok:true): o cartão (QR) entrou no aparelho? */
  cartao?: 'gravado' | 'nao_gravado';
  /** JPEG em base64 (resposta do comando 'snapshot'). */
  imageBase64?: string;
  /** `interfone_config`: a conta SIP foi regravada? (campos sem a senha) */
  sip?: { alterado: boolean; campos?: string[] };
  /** `interfone_config`: o que mudou na lista telefônica. */
  contatos?: { inseridos: number; atualizados: number; removidos: number; iguais: number };
  /** `interfone_config`: ficou trabalho para a próxima execução (prazo ou lote). */
  parcial?: boolean;
  restantes?: number;
  /** `interfone_config`: números que o instalador já tem no facial (contato manual, não mexido). */
  conflitos?: string[];
  avisos?: string[];
  /** `interfone_config` com `error:'sip_de_outro_servidor'`: o servidor que está no aparelho. */
  servidor_atual?: string;
  /** `interfone_config`: o vídeo principal foi ajustado? */
  video?: { alterado?: boolean; restaurado?: boolean; campos?: string[] };
  /** `interfone_copia`: a configuração lida do aparelho (com a senha antiga: não logar). */
  copia?: CopiaInterfoneAgente;
  /** `modo_verificacao`: o modo é por usuário (Hikvision/Control iD) — nada a ajustar. */
  porUsuario?: boolean;
  /** `modo_verificacao` (Dahua): o modo do terminal aceita senha/cartão? */
  aceitaSenhaCartao?: boolean;
  /** `info`/`relogio_acertar`/`reiniciar`: dados do resultado (campos ausentes = null). */
  dados?: unknown;
}

/**
 * Resultado que chegou DEPOIS de a nuvem desistir do comando (prazo estourado). O aparelho pode ter
 * feito o trabalho (ex.: gravou a credencial do visitante): quem se inscreve em
 * {@link AgentBridgeService.aoResultadoAtrasado} corrige o próprio estado. `command` vai sem a foto.
 */
export interface ResultadoAtrasado {
  command: AgentCommand;
  deviceId: number;
  result: AgentResult;
  /** Quando o comando foi enfileirado (o resultado é dele, não de algo gravado depois). */
  enfileiradoEm: Date;
}

/** Quanto tempo esta instância lembra um comando que expirou, à espera de um resultado atrasado. */
const EXPIRADO_LEMBRADO_MS = 15 * 60 * 1000;

interface PendingCommand {
  command: AgentCommand;
  deviceId: number;
  resolve: (r: AgentResult) => void;
  timer: ReturnType<typeof setTimeout>;
  /** Instante (ms) em que esta instância desiste do comando — origem do `ttl_ms`. */
  expiraEm: number;
}

/** Saúde de UM device, no formato que a telemetria do agente monta
 *  (agent/src/core/telemetria.js): `online` = último heartbeat (ping) do
 *  aparelho; `ouvinte_ativo` = a assinatura de eventos faciais está aberta
 *  (sempre false para device sem ouvinte — LPR, catraca...). */
export interface AgentTelemetriaDispositivo {
  id: number;
  driver: string | null;
  online: boolean;
  ouvinte_ativo: boolean;
  ultimo_evento_em: string | null;
  ultimo_erro: string | null;
  /** N2: relógio do aparelho − hora da nuvem, em segundos (só quando o agente mediu). */
  relogio_desvio_s?: number;
}

/** Corpo de POST condo/:token/telemetria (ver agent/src/core/telemetria.js). */
export interface AgentTelemetriaPayload {
  versao: string;
  so: string;
  iniciado_em: string;
  dispositivos: AgentTelemetriaDispositivo[];
  eventos_pendentes: number;
  /** Em que pé está a auto-atualização. Ausente em agente anterior à VERSAO_AGENTE_COM_ATUALIZAR_AGORA. */
  atualizacao?: AgentTelemetriaAtualizacao;
  /** Ajudantes de tela (forma B), um por sessão do Windows. Ausente em agente sem a capacidade `tela`. */
  tela?: AgentTelemetriaTela;
}

/** Um ajudante de tela: sessão do Windows, usuário e máquina vêm do sistema (o agente confere o processo). */
export interface AgentTelemetriaAjudanteTela {
  sessao: number;
  usuario: string;
  maquina: string;
  /** Sem sessão de tela em andamento. */
  livre: boolean;
  /** Tela de bloqueio, UAC ou Ctrl+Alt+Del: sem quadro. */
  bloqueada: boolean;
  desde: string | null;
  versao: string | null;
}

export interface AgentTelemetriaTela {
  ajudantes: AgentTelemetriaAjudanteTela[];
}

export const ESTADOS_ATUALIZACAO_AGENTE = [
  'ocioso',
  'verificando',
  'em_dia',
  'baixando',
  'instalando',
  'falhou',
  'indisponivel',
] as const;
export type EstadoAtualizacaoAgente = (typeof ESTADOS_ATUALIZACAO_AGENTE)[number];

export interface AgentTelemetriaAtualizacao {
  estado: EstadoAtualizacaoAgente;
  versao_alvo: string | null;
  erro: string | null;
  /** Quando o agente entrou neste estado (ISO). */
  em: string;
}

/** O que fica guardado por condomínio: o payload do agente + quando chegou. */
export interface AgentTelemetria extends AgentTelemetriaPayload {
  recebido_em: string;
}

// ----- Sanitização de POST condo/:token/telemetria (entrada não confiável) -----

const TELEMETRIA_MAX_VERSAO = 32;
const TELEMETRIA_MAX_SO = 100;
const TELEMETRIA_MAX_INICIADO_EM = 40;
const TELEMETRIA_MAX_DISPOSITIVOS = 200;
const TELEMETRIA_MAX_DRIVER = 40;
const TELEMETRIA_MAX_ULTIMO_EVENTO_EM = 40;
const TELEMETRIA_MAX_ULTIMO_ERRO = 500;
const TELEMETRIA_MAX_ERRO_ATUALIZACAO = 200;

function strTruncada(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function strOuNull(v: unknown, max: number): string | null {
  return typeof v === 'string' ? v.slice(0, max) : null;
}

/** Um device da telemetria: só entra com `id` numérico — sem ele não dá para casar com o dispositivo no portal. */
function sanitizarDispositivo(v: unknown): AgentTelemetriaDispositivo | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  if (typeof d['id'] !== 'number' || !Number.isFinite(d['id'])) return null;
  return {
    id: d['id'],
    driver: strOuNull(d['driver'], TELEMETRIA_MAX_DRIVER),
    online: d['online'] === true,
    ouvinte_ativo: d['ouvinte_ativo'] === true,
    ultimo_evento_em: strOuNull(d['ultimo_evento_em'], TELEMETRIA_MAX_ULTIMO_EVENTO_EM),
    ultimo_erro: strOuNull(d['ultimo_erro'], TELEMETRIA_MAX_ULTIMO_ERRO),
    ...desvioDoRelogio(d['relogio_desvio_s']),
  };
}

/** N2: desvio do relógio só entra como número inteiro plausível (±10 anos). */
function desvioDoRelogio(v: unknown): { relogio_desvio_s?: number } {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 10 * 365 * 86400) return {};
  return { relogio_desvio_s: Math.round(v) };
}

/**
 * Sanitiza o corpo de POST condo/:token/telemetria ANTES de guardar: monta um
 * objeto NOVO só com os campos esperados, no tipo e tamanho certos — qualquer
 * coisa a mais é descartada, qualquer coisa do tipo errado vira o default
 * seguro (nunca lança). Ver `setTelemetria()` para o porquê (rota pública,
 * sem rate-limit, sob o limite genérico de body).
 */
export function sanitizarTelemetria(raw: unknown): AgentTelemetriaPayload {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const eventosPendentes = Number(body['eventos_pendentes']);
  const dispositivosBrutos = Array.isArray(body['dispositivos']) ? body['dispositivos'] : [];
  const dispositivos = dispositivosBrutos
    .slice(0, TELEMETRIA_MAX_DISPOSITIVOS)
    .map(sanitizarDispositivo)
    .filter((d): d is AgentTelemetriaDispositivo => d !== null);
  const atualizacao = sanitizarAtualizacao(body['atualizacao']);
  const tela = sanitizarTela(body['tela']);
  return {
    versao: strTruncada(body['versao'], TELEMETRIA_MAX_VERSAO),
    so: strTruncada(body['so'], TELEMETRIA_MAX_SO),
    iniciado_em: strTruncada(body['iniciado_em'], TELEMETRIA_MAX_INICIADO_EM),
    eventos_pendentes: Number.isFinite(eventosPendentes) && eventosPendentes >= 0 ? eventosPendentes : 0,
    dispositivos,
    // Só entra quando o agente mandou um estado válido: agente antigo não manda.
    ...(atualizacao ? { atualizacao } : {}),
    // Só com `tela.ajudantes` em lista: agente sem a capacidade não manda.
    ...(tela ? { tela } : {}),
  };
}

const TELEMETRIA_MAX_AJUDANTES_TELA = 8;
const TELEMETRIA_MAX_NOME_TELA = 64;

/** Nome de máquina/usuário: texto de até 64, sem caractere de controle; senão null (o ajudante é descartado). */
function nomeTela(v: unknown, podeVazio: boolean): string | null {
  if (typeof v !== 'string' || v.length > TELEMETRIA_MAX_NOME_TELA) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(v)) return null;
  if (!podeVazio && !v.trim()) return null;
  return v;
}

function sanitizarAjudanteTela(v: unknown): AgentTelemetriaAjudanteTela | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const a = v as Record<string, unknown>;
  const sessao = a['sessao'];
  if (typeof sessao !== 'number' || !Number.isInteger(sessao) || sessao < 0 || sessao > 65535) return null;
  const livre = a['livre'];
  const bloqueada = a['bloqueada'];
  if (typeof livre !== 'boolean' || typeof bloqueada !== 'boolean') return null;
  const maquina = nomeTela(a['maquina'], false);
  const usuario = nomeTela(a['usuario'], true);
  if (maquina === null || usuario === null) return null;
  return {
    sessao,
    usuario,
    maquina,
    livre,
    bloqueada,
    desde: strOuNull(a['desde'], TELEMETRIA_MAX_INICIADO_EM),
    versao: strOuNull(a['versao'], TELEMETRIA_MAX_VERSAO),
  };
}

/** `tela` da telemetria: só `ajudantes`, no máximo 8, cada um montado campo a campo (lixo descartado). */
function sanitizarTela(v: unknown): AgentTelemetriaTela | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const brutos = (v as Record<string, unknown>)['ajudantes'];
  if (!Array.isArray(brutos)) return null;
  return {
    ajudantes: brutos
      .slice(0, TELEMETRIA_MAX_AJUDANTES_TELA)
      .map(sanitizarAjudanteTela)
      .filter((a): a is AgentTelemetriaAjudanteTela => a !== null),
  };
}

/**
 * `atualizacao` da telemetria: estado fora da lista descarta o objeto inteiro
 * (não dá para mostrar um estado que a tela não conhece); o resto é texto
 * truncado, montado campo a campo — nada do corpo passa como veio.
 */
function sanitizarAtualizacao(v: unknown): AgentTelemetriaAtualizacao | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const a = v as Record<string, unknown>;
  const estado = ESTADOS_ATUALIZACAO_AGENTE.find((e) => e === a['estado']);
  if (!estado) return null;
  return {
    estado,
    versao_alvo: strOuNull(a['versao_alvo'], TELEMETRIA_MAX_VERSAO),
    erro: strOuNull(a['erro'], TELEMETRIA_MAX_ERRO_ATUALIZACAO),
    em: strTruncada(a['em'], TELEMETRIA_MAX_INICIADO_EM),
  };
}
