import { Logger } from '@nestjs/common';
import type { Server, Socket } from 'socket.io';
import type { Subscription } from 'rxjs';
import type { AuditoriaService } from '../auditoria/auditoria.service';
// Só tipos: o serviço importa o SuporteConversasService, que importa o gateway (ciclo de import).
import type { ConsoleAberto, PresencaConsoles, SessaoTela, SuporteTelaService, TransicaoTela } from '../suporte-tela/suporte-tela.service';

/** Estado do ajudante de tela do PC (forma B), como o CRM vê. */
export type EstadoAjudantePc = 'aguardando' | 'conectado' | 'bloqueada';

/**
 * O que esta parte precisa da tela inteira do computador (TelaPcNoSocket, tela-pc.gateway-parte.ts). Interface
 * aqui para o import entre as duas partes ser só de um lado (a do PC importa os helpers desta).
 */
export interface PcNaTela {
  /** `tela:quadro-pedido` para a sala do ajudante. */
  pedirQuadroCompleto(sid: number): void;
  /** Estado do ajudante pelo marcador (vale entre réplicas). */
  estadoAjudante(sid: number): Promise<EstadoAjudantePc>;
  /** Transição de uma sessão de PC: `tela:estado` para a operadora e o ajudante; encerrada derruba o ajudante. */
  aoTransicionar(t: TransicaoTela, estado: EstadoTela): void;
}

/**
 * A parte do RealtimeGateway que cuida da tela do console (suporte remoto, forma A):
 *
 *  - presença dos consoles abertos (quem mandou `console:onde`), local e, com Redis, num hash por condomínio;
 *  - sala `tela:<sid>`, onde só entra a operadora do CRM dona da sessão ativa (`tela:entrar`);
 *  - repasse console → operadora (`tela:eventos`, `tela:snapshot`), só do socket alvo da sessão ativa;
 *  - comandos operadora → console (`tela:comando`), auditados sem o valor digitado;
 *  - `tela:estado` a cada transição do serviço, para a sala e para o console alvo;
 *  - 30 s de graça quando o console alvo cai, e `tela:retomar` para o socket novo do F5.
 *
 * Nada da gravação é guardado: a API só repassa.
 */

export const PREFIXO_TELA = 'tela:';
export const salaTela = (sid: number) => `${PREFIXO_TELA}${sid}`;

/** Tempo que o console alvo tem para voltar (F5, rede) antes de a sessão encerrar. */
export const GRACA_CONSOLE_MS = 30_000;
export const MOTIVO_CONSOLE_FECHOU = 'console_fechou';

/** Validade de um console na presença do Redis; cada réplica renova os seus a cada RENOVAR_PRESENCA_MS (5 s). */
export const CONSOLE_TTL_MS = 30_000;
/** Hash do Redis com os consoles abertos do condomínio: campo = socketId, valor = JSON com `expira`. */
export const chaveConsoles = (idCondominio: number) => `rt:consoles:${idCondominio}`;

/** Cache da sessão para o repasse (lotes a cada 200 ms). Comandos e entrada sempre releem. */
const CACHE_SESSAO_MS = 2_000;
const TETO_REDIS_MS = 2_000;

/** Pedaço do snapshot: o console corta em 256 KB; folga para a serialização. */
export const MAX_PEDACO = 300_000;
export const MAX_PARTES = 400;
export const MAX_DIGITAR = 5_000;
/** Rótulo do alvo do comando (aria-label, title ou texto curto que a operadora viu), só para a auditoria. */
export const MAX_ROTULO = 80;
const MAX_ROTA = 200;

export const TIPOS_COMANDO = ['destacar', 'clicar', 'digitar', 'rolar'] as const;
export type TipoComando = (typeof TIPOS_COMANDO)[number];

export type ServicoTela = Pick<SuporteTelaService, 'porId' | 'atualDoConsole' | 'encerrar' | 'trocarSocket' | 'definirPresenca' | 'transicoes$'>;
/** `registrarObrigatorio` (a falha propaga) é usado pelos comandos de PC, que não saem sem auditoria. */
export type AuditoriaTela = Pick<AuditoriaService, 'registrar'> & Partial<Pick<AuditoriaService, 'registrarObrigatorio'>>;

/** O pedaço do node-redis usado aqui: só comandos de uma chave (o ElastiCache Serverless aceita). */
export interface ClienteConsoles {
  readonly isReady: boolean;
  hSet(chave: string, campo: string, valor: string): Promise<unknown>;
  hGetAll(chave: string): Promise<Record<string, string>>;
  hDel(chave: string, campos: string | string[]): Promise<unknown>;
  pExpire(chave: string, ms: number): Promise<unknown>;
}

/** Quem está no console, tirado do JWT do socket no handshake (client.data.console). */
export interface ConsoleDoSocket {
  idCondominio: number;
  tipo: 'funcionario_portaria' | 'sindico';
  id: number;
  nome: string;
}

/** Operadora do CRM, tirada do JWT do socket no handshake (client.data.crm). */
export interface OperadoraDoSocket {
  id: number;
  nome: string;
}

export interface EstadoTela {
  sid: number;
  status: string;
  controle: boolean;
  operadora: string | null;
  motivo?: string;
  /** Só sessão de PC: o ajudante do computador. */
  pc?: EstadoAjudantePc;
}

type Resposta = { ok: boolean; erro?: string; estado?: EstadoTela };

interface ConsoleLocal extends ConsoleAberto {
  idCondominio: number;
}

const NAO: Resposta = { ok: false };
const recusa = (erro: string): Resposta => ({ ok: false, erro });

export function sidValido(v: unknown): number | null {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Só o caminho: query e fragmento podem levar dado pessoal (CPF, telefone) e não interessam à lista. */
function rotaValida(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const caminho = v.trim().split(/[?#]/)[0];
  if (!caminho.startsWith('/') || caminho.length > MAX_ROTA) return null;
  return caminho;
}

function publico(c: ConsoleLocal | (ConsoleAberto & { idCondominio?: number; expira?: number })): ConsoleAberto {
  return { socketId: c.socketId, tipo: c.tipo, id: c.id, nome: c.nome, rota: c.rota ?? null, desde: c.desde ?? null };
}

export function estadoDe(s: SessaoTela, motivo?: string): EstadoTela {
  const e: EstadoTela = { sid: s.id, status: s.status, controle: s.controle, operadora: s.operador_nome };
  if (motivo) e.motivo = motivo;
  return e;
}

export async function comTeto<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const teto = new Promise<null>((r) => {
    timer = setTimeout(() => r(null), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([p, teto]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const DESCRICAO_COMANDO: Record<TipoComando, string> = {
  destacar: 'destacou um ponto',
  clicar: 'clicou',
  digitar: 'digitou num campo',
  rolar: 'rolou',
};

/** Com o rótulo do alvo: "clicou em «Salvar»". */
const DESCRICAO_COM_ROTULO: Record<TipoComando, string> = {
  destacar: 'destacou',
  clicar: 'clicou em',
  digitar: 'digitou no campo',
  rolar: 'rolou',
};

/** Rótulo do alvo: texto de até MAX_ROTULO, sem quebras nem caracteres de controle; senão null (o comando segue). */
export function rotuloValido(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const limpo = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!limpo || limpo.length > MAX_ROTULO) return null;
  return limpo;
}

export class TelaNoSocket implements PresencaConsoles {
  logger: Pick<Logger, 'warn' | 'log' | 'error'> = new Logger('TelaNoSocket');
  private readonly consolesLocais = new Map<string, ConsoleLocal>();
  /** sid → timer da graça do console alvo que caiu. */
  private readonly gracas = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly cache = new Map<number, { s: SessaoTela | null; em: number }>();
  /** Fila do repasse por socket: lotes e partes do snapshot saem na ordem em que chegaram. */
  private readonly filas = new Map<string, Promise<unknown>>();
  private servico: ServicoTela | null = null;
  private auditoria: AuditoriaTela | null = null;
  private assinatura?: Subscription;
  private redis: ClienteConsoles | null = null;

  constructor(
    private readonly servidor: () => Server | undefined,
    /** Tela inteira do computador (forma B); sem ela, sessão de PC é só recusada aqui. */
    private readonly pc: PcNaTela | null = null,
  ) {}

  // ------------------------------------------------------------ ligação

  /** Liga ao serviço de sessões: a presença passa a ser esta e as transições viram `tela:estado`. */
  ligar(servico: ServicoTela | null, auditoria: AuditoriaTela | null): void {
    this.auditoria = auditoria ?? this.auditoria;
    if (!servico || servico === this.servico || typeof servico.definirPresenca !== 'function' || !servico.transicoes$) return;
    this.assinatura?.unsubscribe();
    this.servico = servico;
    servico.definirPresenca(this);
    this.assinatura = servico.transicoes$.subscribe((t) => this.aoTransicionar(t));
  }

  usarRedis(redis: ClienteConsoles | null): void {
    this.redis = redis;
  }

  /** Destroy do módulo: para as graças, solta o serviço e tira (best-effort) os consoles locais do Redis. */
  async parar(): Promise<void> {
    for (const t of this.gracas.values()) clearTimeout(t);
    this.gracas.clear();
    this.assinatura?.unsubscribe();
    this.assinatura = undefined;
    const locais = [...this.consolesLocais.values()];
    this.consolesLocais.clear();
    await Promise.allSettled(locais.map((c) => this.removerDoRedis(c.idCondominio, c.socketId)));
  }

  // ------------------------------------------------------------ presença

  /** `console:onde {rota}`: o console entra (ou atualiza a rota) na presença. Só socket de console. */
  async registrarConsole(client: Socket, dados: unknown): Promise<Resposta> {
    const c = client.data?.console as ConsoleDoSocket | undefined;
    if (!c) return NAO;
    const anterior = this.consolesLocais.get(client.id);
    const local: ConsoleLocal = {
      socketId: client.id,
      idCondominio: c.idCondominio,
      tipo: c.tipo,
      id: c.id,
      nome: c.nome,
      rota: rotaValida((dados as any)?.rota),
      desde: anterior?.desde ?? new Date().toISOString(),
    };
    this.consolesLocais.set(client.id, local);
    await this.gravarNoRedis(local);
    // Caiu enquanto o Redis gravava: o handleDisconnect já apagou; apaga de novo o que acabou de entrar.
    if (client.disconnected) {
      this.consolesLocais.delete(client.id);
      await this.removerDoRedis(c.idCondominio, client.id);
      return NAO;
    }
    return { ok: true };
  }

  /** Consoles abertos no condomínio: os desta réplica e, com Redis, os das outras (dentro da validade). */
  async listar(idCondominio: number): Promise<ConsoleAberto[]> {
    const vistos = new Map<string, ConsoleAberto>();
    for (const c of this.consolesLocais.values()) if (c.idCondominio === idCondominio) vistos.set(c.socketId, publico(c));
    const chave = chaveConsoles(idCondominio);
    const todos = await this.noRedis((r) => r.hGetAll(chave));
    const vencidos: string[] = [];
    const agora = Date.now();
    for (const [campo, json] of Object.entries(todos ?? {})) {
      let c: any = null;
      try {
        c = JSON.parse(json);
      } catch {
        /* lixo: some com a validade da chave */
      }
      if (!c || typeof c.expira !== 'number' || c.expira <= agora || c.idCondominio !== idCondominio) {
        vencidos.push(campo);
        continue;
      }
      if (!vistos.has(campo)) vistos.set(campo, publico(c));
    }
    if (vencidos.length) void this.noRedis((r) => r.hDel(chave, vencidos));
    return [...vistos.values()].sort((a, b) => String(a.desde ?? '').localeCompare(String(b.desde ?? '')));
  }

  async existe(idCondominio: number, socketId: string): Promise<boolean> {
    const local = this.consolesLocais.get(socketId);
    if (local) return local.idCondominio === idCondominio;
    return (await this.listar(idCondominio)).some((c) => c.socketId === socketId);
  }

  /** Renovação periódica (junto da presença por sala): reanuncia os consoles desta réplica. Nunca lança. */
  async renovar(): Promise<void> {
    await Promise.allSettled([...this.consolesLocais.values()].map((c) => this.gravarNoRedis(c)));
  }

  private async noRedis<T>(fn: (r: ClienteConsoles) => Promise<T>): Promise<T | null> {
    const r = this.redis;
    if (!r || !r.isReady) return null;
    try {
      return await comTeto(fn(r), TETO_REDIS_MS);
    } catch (err: any) {
      this.logger.warn(`Presença dos consoles no Redis: ${err?.message ?? err}`);
      return null;
    }
  }

  private async gravarNoRedis(c: ConsoleLocal): Promise<void> {
    const chave = chaveConsoles(c.idCondominio);
    await this.noRedis(async (r) => {
      await r.hSet(chave, c.socketId, JSON.stringify({ ...c, expira: Date.now() + CONSOLE_TTL_MS }));
      await r.pExpire(chave, 2 * CONSOLE_TTL_MS);
    });
  }

  private async removerDoRedis(idCondominio: number, socketId: string): Promise<void> {
    await this.noRedis((r) => r.hDel(chaveConsoles(idCondominio), socketId));
  }

  // ------------------------------------------------------------ sessão

  private async sessao(sid: number, fresca = false): Promise<SessaoTela | null> {
    const servico = this.servico;
    if (!servico) return null;
    const c = this.cache.get(sid);
    if (!fresca && c && Date.now() - c.em < CACHE_SESSAO_MS) return c.s;
    let s: SessaoTela | null;
    try {
      s = await servico.porId(sid);
    } catch (err: any) {
      this.logger.warn(`Sessão de tela ${sid}: ${err?.message ?? err}`);
      return null;
    }
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(sid, { s, em: Date.now() });
    return s;
  }

  /** O socket é o console alvo da sessão ativa (no mesmo condomínio do token)? */
  private async ehAlvoAtivo(client: Socket, sid: number): Promise<boolean> {
    const c = client.data?.console as ConsoleDoSocket | undefined;
    if (!c) return false;
    const s = await this.sessao(sid);
    return !!s && s.status === 'ativa' && s.alvo_socket === client.id && s.id_condominio === c.idCondominio;
  }

  // ------------------------------------------------------------ console → operadora

  /** Encadeia o repasse do mesmo socket: a leitura da sessão de um lote não deixa o seguinte passar na frente. */
  private emFila(client: Socket, fn: () => Promise<Resposta>): Promise<Resposta> {
    const anterior = this.filas.get(client.id) ?? Promise.resolve();
    const atual = anterior.then(fn, fn).catch((err: any) => {
      this.logger.warn(`Repasse da tela (${client.id}): ${err?.message ?? err}`);
      return NAO;
    });
    this.filas.set(client.id, atual);
    void atual.then(() => {
      if (this.filas.get(client.id) === atual) this.filas.delete(client.id);
    });
    return atual;
  }

  eventos(client: Socket, dados: any): Promise<Resposta> {
    return this.emFila(client, () => this.repassarEventos(client, dados));
  }

  snapshot(client: Socket, dados: any): Promise<Resposta> {
    return this.emFila(client, () => this.repassarSnapshot(client, dados));
  }

  private async repassarEventos(client: Socket, dados: any): Promise<Resposta> {
    const sid = sidValido(dados?.sid);
    const lote = dados?.lote;
    if (!sid || (!Array.isArray(lote) && typeof lote !== 'string')) return NAO;
    if (!(await this.ehAlvoAtivo(client, sid))) return NAO;
    this.servidor()?.to(salaTela(sid)).emit('tela:eventos', { sid, lote });
    return { ok: true };
  }

  private async repassarSnapshot(client: Socket, dados: any): Promise<Resposta> {
    const sid = sidValido(dados?.sid);
    const total = dados?.total;
    const parte = dados?.parte;
    const pedaco = dados?.dados;
    if (!sid || !Number.isInteger(total) || total < 1 || total > MAX_PARTES) return NAO;
    if (!Number.isInteger(parte) || parte < 0 || parte >= total) return NAO;
    if (typeof pedaco !== 'string' || pedaco.length > MAX_PEDACO) return NAO;
    if (!(await this.ehAlvoAtivo(client, sid))) return NAO;
    this.servidor()?.to(salaTela(sid)).emit('tela:snapshot', { sid, parte, total, dados: pedaco });
    return { ok: true };
  }

  /**
   * `tela:retomar {sid}`: o console voltou (F5, rede) com outro socket. Vale para a mesma pessoa no mesmo
   * condomínio, depois do `console:onde`, e só se o socket antigo não estiver mais aberto (outra aba não rouba
   * a sessão). Responde com o estado (e emite `tela:estado` para o socket novo).
   */
  async retomar(client: Socket, dados: any): Promise<Resposta> {
    const c = client.data?.console as ConsoleDoSocket | undefined;
    const servico = this.servico;
    if (!c || !servico) return NAO;
    if (!this.consolesLocais.has(client.id)) return recusa('mande console:onde antes');
    const sid = sidValido(dados?.sid);
    if (!sid) return NAO;
    let s = await this.sessao(sid, true);
    if (!s || s.status === 'encerrada' || s.id_condominio !== c.idCondominio || s.alvo_tipo !== c.tipo || s.alvo_id !== c.id) {
      return recusa('sessão não encontrada');
    }
    if (s.alvo_socket !== client.id) {
      try {
        if (await this.existe(c.idCondominio, s.alvo_socket)) return recusa('a sessão está em outra aba aberta');
        if (await servico.atualDoConsole(c.idCondominio, client.id)) return recusa('este console já tem uma sessão');
        const nova = await servico.trocarSocket(sid, s.alvo_socket, client.id);
        if (!nova) return recusa('sessão não encontrada');
        s = nova;
      } catch (err: any) {
        this.logger.warn(`Retomar sessão de tela ${sid}: ${err?.message ?? err}`);
        return NAO;
      }
      this.cache.delete(sid);
      this.cancelarGraca(sid);
    }
    const estado = estadoDe(s);
    client.emit('tela:estado', estado);
    return { ok: true, estado };
  }

  // ------------------------------------------------------------ operadora

  private operadora(client: Socket): OperadoraDoSocket | null {
    return (client.data?.crm as OperadoraDoSocket | undefined) ?? null;
  }

  /** `tela:entrar {sid}`: só a operadora dona da sessão ativa entra na sala; o console manda um snapshot novo. */
  async entrar(client: Socket, dados: any): Promise<Resposta> {
    const op = this.operadora(client);
    if (!op) return recusa('só o CRM');
    const sid = sidValido(dados?.sid);
    if (!sid) return NAO;
    const s = await this.sessao(sid, true);
    if (!s || s.status !== 'ativa') return recusa('sessão não está ativa');
    if (s.operador_id !== op.id) return recusa('outra operadora está nesta sessão');
    if (s.forma === 'pc') {
      // Tela inteira: o quadro completo é pedido ao ajudante (sala tela-pc:<sid>), não a um console.
      if (!this.pc) return recusa('tela inteira indisponível');
      client.join(salaTela(sid));
      this.pc.pedirQuadroCompleto(sid);
      return { ok: true, estado: { ...estadoDe(s), pc: await this.pc.estadoAjudante(sid) } };
    }
    client.join(salaTela(sid));
    this.servidor()?.to(s.alvo_socket).emit('tela:snapshot-pedido', { sid });
    return { ok: true, estado: estadoDe(s) };
  }

  async sair(client: Socket, dados: any): Promise<Resposta> {
    const sid = sidValido(dados?.sid);
    if (!this.operadora(client) || !sid) return NAO;
    client.leave(salaTela(sid));
    return { ok: true };
  }

  /**
   * `tela:comando {sid, tipo, alvo, valor?}`: da operadora dona da sessão ativa para o console alvo. Só com o
   * controle ligado, menos `destacar` (vale no modo ver). A sessão é relida a cada comando (o controle pode ter
   * sido desligado em outra réplica). Audita tipo e alvo, nunca o valor.
   */
  async comando(client: Socket, dados: any): Promise<Resposta> {
    const op = this.operadora(client);
    if (!op) return recusa('só o CRM');
    const sid = sidValido(dados?.sid);
    const tipo = dados?.tipo as TipoComando;
    const alvo = dados?.alvo;
    if (!sid || !TIPOS_COMANDO.includes(tipo) || !Number.isInteger(alvo) || alvo < 0) return recusa('comando inválido');
    let valor: unknown;
    if (tipo === 'digitar') {
      valor = dados?.valor ?? '';
      if (typeof valor !== 'string' || valor.length > MAX_DIGITAR) return recusa('comando inválido');
    } else if (tipo === 'rolar' && dados?.valor != null) {
      const x = dados.valor?.x;
      const y = dados.valor?.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return recusa('comando inválido');
      valor = { x, y };
    }
    const s = await this.sessao(sid, true);
    if (!s || s.status !== 'ativa' || s.operador_id !== op.id) return recusa('sessão não é sua ou não está ativa');
    if (s.forma === 'pc') return recusa('sessão de computador: use tela:comando-pc');
    if (tipo !== 'destacar' && !s.controle) return recusa('controle desligado');
    const rotulo = rotuloValido(dados?.rotulo);
    const detalhes: Record<string, unknown> = { sessao: sid, evento: 'comando', tipo, alvo };
    if (rotulo) detalhes['rotulo'] = rotulo;
    const acao = rotulo ? `${DESCRICAO_COM_ROTULO[tipo]} «${rotulo}»` : DESCRICAO_COMANDO[tipo];
    await this.auditoria
      ?.registrar({
        id_condominio: s.id_condominio,
        usuario_nome: op.nome,
        autor_id: op.id,
        autor_tipo: 'crm_admin',
        acao: 'SUPORTE_REMOTO',
        modulo: 'suporte-tela',
        entidade_id: sid,
        descricao: `Suporte da Prestare (${op.nome}) ${acao} na tela do console`,
        detalhes,
      })
      .catch(() => undefined);
    const enviado: Record<string, unknown> = { sid, tipo, alvo };
    if (valor !== undefined) enviado['valor'] = valor;
    this.servidor()?.to(s.alvo_socket).emit('tela:comando', enviado);
    return { ok: true };
  }

  // ------------------------------------------------------------ transições e desconexão

  /** Transição do serviço → `tela:estado` para a sala e para o console alvo; encerrada esvazia a sala. */
  aoTransicionar(t: TransicaoTela): void {
    this.cache.delete(t.sid);
    try {
      const estado: EstadoTela = { sid: t.sid, status: t.status, controle: t.controle, operadora: t.operadora };
      if (t.motivo) estado.motivo = t.motivo;
      if (t.forma === 'pc') {
        // Sessão de PC: a operadora e o ajudante (sala tela-pc:<sid>); o alvo_socket não é um socket.
        this.pc?.aoTransicionar(t, estado);
        return;
      }
      const srv = this.servidor();
      srv?.to([salaTela(t.sid), t.alvoSocketId]).emit('tela:estado', estado);
      if (t.status === 'encerrada') {
        this.cancelarGraca(t.sid);
        srv?.in(salaTela(t.sid)).socketsLeave(salaTela(t.sid));
      }
    } catch (err: any) {
      this.logger.warn(`tela:estado da sessão ${t.sid}: ${err?.message ?? err}`);
    }
  }

  /** O console caiu: sai da presença e, se era alvo de sessão aberta, ganha GRACA_CONSOLE_MS para voltar. Nunca lança. */
  async aoDesconectar(client: Socket): Promise<void> {
    const c = client.data?.console as ConsoleDoSocket | undefined;
    if (!c) return;
    this.filas.delete(client.id);
    try {
      // Sem presença local (nunca mandou console:onde) o socket não pode ser alvo de sessão: nada a consultar.
      if (!this.consolesLocais.delete(client.id)) return;
      await this.removerDoRedis(c.idCondominio, client.id);
      const servico = this.servico;
      if (!servico) return;
      const s = await servico.atualDoConsole(c.idCondominio, client.id);
      if (s) this.agendarGraca(s.id, client.id);
    } catch (err: any) {
      this.logger.warn(`Desconexão do console ${client.id}: ${err?.message ?? err}`);
    }
  }

  private agendarGraca(sid: number, socketAntigo: string): void {
    this.cancelarGraca(sid);
    const timer = setTimeout(() => {
      this.gracas.delete(sid);
      void this.encerrarSeNaoVoltou(sid, socketAntigo);
    }, GRACA_CONSOLE_MS);
    timer.unref?.();
    this.gracas.set(sid, timer);
  }

  private cancelarGraca(sid: number): void {
    const t = this.gracas.get(sid);
    if (t) clearTimeout(t);
    this.gracas.delete(sid);
  }

  /** Fim da graça: se a sessão segue aberta no socket que caiu (não foi retomada), o serviço encerra. */
  private async encerrarSeNaoVoltou(sid: number, socketAntigo: string): Promise<void> {
    const servico = this.servico;
    if (!servico) return;
    try {
      const s = await servico.porId(sid);
      if (!s || s.status === 'encerrada' || s.alvo_socket !== socketAntigo) return;
      await servico.encerrar(sid, 'servidor', MOTIVO_CONSOLE_FECHOU);
    } catch (err: any) {
      this.logger.warn(`Encerrar sessão de tela ${sid} (console fechou): ${err?.message ?? err}`);
    }
  }
}
