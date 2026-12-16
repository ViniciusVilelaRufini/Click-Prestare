import { DestroyRef, Injectable, InjectionToken, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription, filter, firstValueFrom } from 'rxjs';
import { API_BASE } from '../../shared/api.config';
import { AuthService } from '../../auth/auth.service';
import { RealtimeService } from '../../shared/realtime.service';
import { ToastService } from '../../shared/toast.service';
import { caminhoSemQuery } from '../coletor-erros';
import { mensagemDoErro } from '../ajuda.service';
import { SELETOR_BLOQUEADO, TIPOS_COMANDO, TipoComando, executarComando } from './comandos-tela';

export { SELETOR_BLOQUEADO };

/**
 * Suporte da Prestare vendo (e, se a operadora ligar, controlando) a tela do console — forma A, co-navegação.
 *
 * Regras que este serviço garante no console:
 *  - Nunca acesso silencioso. Só se liga com a faixa montada (FaixaTelaComponent, no shell): é ela que chama
 *    `ligar()`, e só então o console se anuncia (`console:onde`). A gravação só começa com a sessão `ativa` E a
 *    faixa daquele sid já desenhada na tela com status `ativa` (conferido no DOM). Sem faixa, nada sai.
 *  - Encerrar sempre vence: o botão para a gravação e os comandos NA HORA, antes da resposta do REST; depois disso
 *    qualquer `tela:estado` daquele sid é ignorado.
 *  - Comandos só com a sessão `ativa` localmente; clicar, digitar e rolar só com o controle ligado.
 *  - Privacidade da captura: todo input mascarado (senha sempre) e bloqueados vídeo, canvas, a área do guia e o que
 *    estiver marcado com `data-tela-bloqueado`. Nada é guardado aqui: os lotes vão pelo socket e somem.
 *  - F5 e reconexão: o id do socket muda; o sid fica no sessionStorage (com a pessoa e o condomínio) e o console
 *    manda `console:onde` e depois `tela:retomar` (com novas tentativas por ~60 s até o ack ok). Retomado ativo,
 *    manda um snapshot novo.
 *
 * Formato no socket (o CRM monta o replay com ele):
 *  - `tela:eventos {sid, lote}`: `lote` é um array de eventos do rrweb (a cada 200 ms).
 *  - `tela:snapshot {sid, parte, total, dados}`: juntando `dados` das partes 0..total-1, sai o JSON de um array de
 *    eventos do rrweb (Meta + FullSnapshot). Partes de até 256 KB, enviadas em sequência.
 *  - Snapshot novo também a cada troca de rota (SNAPSHOT_ROTA_MS depois) e a cada CHECKOUT_MS, além de quando a
 *    operadora pede (`tela:snapshot-pedido`, que o CRM também manda quando o replay diverge).
 *
 * O rrweb é carregado sob demanda (import dinâmico), só quando uma sessão fica ativa.
 */

export type StatusTela = 'pedida' | 'ativa' | 'encerrada';

export interface EstadoTela {
  sid: number;
  status: StatusTela;
  controle: boolean;
  operadora: string | null;
  motivo?: string;
}

/** Evento do rrweb (só o que este serviço lê). */
export interface EventoGravacao {
  type: number;
  timestamp?: number;
  data?: unknown;
}

/** O `record` do rrweb (só o que é usado aqui). */
export interface FuncaoGravar {
  (opcoes: Record<string, unknown> & { emit: (e: EventoGravacao, checkout?: boolean) => void }): (() => void) | undefined;
  takeFullSnapshot(isCheckout?: boolean): void;
  mirror: { getNode(id: number): Node | null };
}

/** Carrega o gravador sob demanda (fora do bundle inicial). Os testes trocam por um falso. */
export const CARREGAR_GRAVADOR = new InjectionToken<() => Promise<FuncaoGravar>>('CARREGAR_GRAVADOR', {
  providedIn: 'root',
  factory: () => () => import('rrweb').then((m) => m.record as unknown as FuncaoGravar),
});

// SELETOR_BLOQUEADO (elementos que nunca saem na gravação nem recebem comando) mora em comandos-tela.ts.
export const LOTE_MS = 200;
/** Pedaço do snapshot (a API aceita até 300.000 caracteres por parte). */
export const PEDACO_SNAPSHOT = 256 * 1024;
export const MAX_PARTES_SNAPSHOT = 400;
/** Lote grande demais para uma mensagem: vira vários; um evento sozinho acima disto vira um snapshot novo. */
export const MAX_LOTE = 512 * 1024;
/**
 * Rede de segurança do replay da operadora: snapshot completo novo um pouco depois de cada troca de rota (a tela nova
 * já desenhada) e, de qualquer jeito, a cada CHECKOUT_MS (checkout do rrweb).
 */
export const SNAPSHOT_ROTA_MS = 600;
export const CHECKOUT_MS = 60_000;
/** Quanto a gravação espera a faixa aparecer na tela antes de desistir. */
export const ESPERA_FAIXA_MS = 3_000;
const PASSO_FAIXA_MS = 50;
/** `tela:retomar` recusado (socket antigo ainda na presença): tenta de novo a cada 5 s por até ~60 s. */
export const RETOMAR_INTERVALO_MS = 5_000;
export const RETOMAR_TOTAL_MS = 60_000;
export const CHAVE_SID = 'prestare.suporte-tela';

/** Eventos do rrweb que formam um snapshot completo. */
const EVENTO_META = 4;
const EVENTO_SNAPSHOT = 2;

const TEXTO_SEM_CONEXAO = 'Sem conexão com o servidor agora. Tente de novo em instantes.';

type Resposta = { ok?: boolean; erro?: string; estado?: EstadoTela };

interface SessaoDaApi {
  id: number;
  status: StatusTela;
  controle?: boolean | number;
  operador_nome?: string | null;
}

interface Gravacao {
  sid: number;
  gravar: FuncaoGravar;
  parar?: () => void;
  pendentes: EventoGravacao[];
  /** Meta recebido, esperando o FullSnapshot que vem logo atrás. */
  snapshot: EventoGravacao[] | null;
  /** Algo ficou sem ir (sem conexão, faixa fora da tela): o próximo envio começa por um snapshot novo. */
  precisaSnapshot: boolean;
  timer: ReturnType<typeof setInterval>;
}

function statusValido(v: unknown): v is StatusTela {
  return v === 'pedida' || v === 'ativa' || v === 'encerrada';
}

function estadoValido(d: unknown): EstadoTela | null {
  const e = d as Partial<EstadoTela> | null;
  if (!e || !Number.isInteger(e.sid) || (e.sid as number) <= 0 || !statusValido(e.status)) return null;
  return {
    sid: e.sid as number,
    status: e.status,
    controle: e.controle === true,
    operadora: typeof e.operadora === 'string' && e.operadora ? e.operadora : null,
    ...(typeof e.motivo === 'string' ? { motivo: e.motivo } : {}),
  };
}

@Injectable({ providedIn: 'root' })
export class TelaSuporteService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly realtime = inject(RealtimeService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly carregarGravador = inject(CARREGAR_GRAVADOR);

  /** Sessão aberta deste console (pedida ou ativa). null: nenhuma (a faixa some). */
  readonly sessao = signal<EstadoTela | null>(null);
  readonly pedindo = signal(false);
  readonly erroPedido = signal<string | null>(null);
  /** A gravação está rodando (a tela está saindo para a Prestare). */
  readonly gravando = signal(false);

  private ligado = false;
  private desligadores: (() => void)[] = [];
  private rotas?: Subscription;
  private gravacao: Gravacao | null = null;
  /** sid cuja gravação está sendo iniciada (carregando o rrweb, esperando a faixa). */
  private iniciando: number | null = null;
  /** Sessões que o porteiro encerrou aqui: nada mais delas é aceito, mesmo que o servidor ainda diga ativa. */
  private readonly encerradasAqui = new Set<number>();
  /** Muda a cada (re)conexão e troca de sessão: tentativas de retomar antigas param. */
  private geracaoRetomar = 0;
  private chaveSessao: string | null | undefined;
  private esperandoFaixa: (() => void)[] = [];
  private timerSnapshotRota?: ReturnType<typeof setTimeout>;

  constructor() {
    // Troca de pessoa/condomínio (logout, outro login): a sessão anterior para aqui na hora.
    effect(() => {
      const chave = this.chaveAtual();
      untracked(() => this.aoTrocarSessao(chave));
    });
    inject(DestroyRef).onDestroy(() => this.desligar());
  }

  private aoTrocarSessao(chave: string | null): void {
    if (chave === this.chaveSessao) return;
    const primeira = this.chaveSessao === undefined;
    this.chaveSessao = chave;
    if (primeira) return;
    this.geracaoRetomar++;
    const s = this.sessao();
    if (s) this.encerradasAqui.add(s.sid);
    this.pararGravacao();
    this.sessao.set(null);
    this.erroPedido.set(null);
    this.limparSidGuardado();
  }

  /** Pessoa e condomínio desta sessão do console (o sid guardado só vale para eles). */
  private chaveAtual(): string | null {
    const info = this.auth.porteiroInfo();
    return info?.id_condominio ? `${info.id ?? ''}:${info.id_condominio}` : null;
  }

  private get idCondominio(): number | null {
    return this.auth.porteiroInfo()?.id_condominio ?? null;
  }

  private base(idCondominio = this.idCondominio): string | null {
    return idCondominio ? `${API_BASE}/condominios/${idCondominio}/suporte/tela` : null;
  }

  // ------------------------------------------------------------ ligar e presença

  /** Chamado pela faixa ao montar: ouve o socket, anuncia o console e retoma a sessão do F5. */
  ligar(): void {
    if (this.ligado) return;
    this.ligado = true;
    this.desligadores = [
      this.realtime.on('connect', () => void this.aoConectar()),
      this.realtime.on('tela:estado', (d: unknown) => this.aoEstado(d)),
      this.realtime.on('tela:comando', (d: unknown) => this.aoComando(d)),
      this.realtime.on('tela:snapshot-pedido', (d: unknown) => this.aoPedirSnapshot(d)),
      // Logout com sessão aberta: avisa a API (best-effort) enquanto o token ainda vale.
      this.auth.aoSair?.(() => {
        if (this.sessao()) void this.encerrar();
      }) ?? (() => undefined),
    ];
    this.rotas = this.router.events
      ?.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => {
        void this.anunciar();
        this.agendarSnapshotDaRota();
      });
    if (this.realtime.conectado()) void this.aoConectar();
  }

  /** A faixa saiu (logout, rota fora do shell): para tudo aqui. Sem faixa, nada pode sair. */
  desligar(): void {
    if (!this.ligado) return;
    this.ligado = false;
    this.geracaoRetomar++;
    for (const d of this.desligadores) d();
    this.desligadores = [];
    this.rotas?.unsubscribe();
    this.rotas = undefined;
    this.pararGravacao();
  }

  private rotaAtual(): string {
    return caminhoSemQuery(this.router.url || '/');
  }

  /** `console:onde` com a rota atual; devolve o id do socket confirmado (ou null). */
  private anunciar(): Promise<string | null> {
    if (!this.ligado) return Promise.resolve(null);
    return this.realtime.anunciarConsole(this.rotaAtual());
  }

  /** Socket novo (1ª conexão, reconexão, F5): anuncia e, havendo sessão, retoma. */
  private async aoConectar(): Promise<void> {
    const geracao = ++this.geracaoRetomar;
    const socketId = await this.anunciar();
    if (!socketId || geracao !== this.geracaoRetomar) return;
    const sid = this.sessao()?.sid ?? this.sidGuardado();
    if (sid && !this.encerradasAqui.has(sid)) await this.retomar(sid, socketId, geracao);
  }

  private async retomar(sid: number, socketId: string, geracao: number): Promise<void> {
    const limite = Date.now() + RETOMAR_TOTAL_MS;
    for (;;) {
      if (geracao !== this.geracaoRetomar || this.realtime.socketId !== socketId || this.encerradasAqui.has(sid)) return;
      const r = await this.realtime.emitirComAck<Resposta>('tela:retomar', { sid });
      if (geracao !== this.geracaoRetomar || this.encerradasAqui.has(sid)) return;
      if (r?.ok) {
        const estado = estadoValido(r.estado);
        if (estado) this.aplicar(estado);
        // O socket mudou: o que foi gravado no meio não chegou à operadora. Snapshot novo.
        if (this.gravacao?.sid === sid) this.novoSnapshot();
        return;
      }
      if (r?.erro === 'sessão não encontrada') {
        if (this.sessao()?.sid === sid) this.finalizar();
        this.limparSidGuardado();
        return;
      }
      // Socket antigo ainda na presença (até 30 s), sem resposta ou "console:onde antes": tenta de novo.
      if (Date.now() + RETOMAR_INTERVALO_MS > limite) return;
      await new Promise((r2) => setTimeout(r2, RETOMAR_INTERVALO_MS));
      if (r?.erro === 'mande console:onde antes') {
        const novo = await this.anunciar();
        if (!novo || novo !== socketId) return;
      }
    }
  }

  // ------------------------------------------------------------ sid guardado (F5)

  private sidGuardado(): number | null {
    try {
      const bruto = sessionStorage.getItem(CHAVE_SID);
      if (!bruto) return null;
      const v = JSON.parse(bruto) as { sid?: unknown; chave?: unknown };
      if (v?.chave !== this.chaveAtual() || !Number.isInteger(v?.sid)) return null;
      return v.sid as number;
    } catch {
      return null;
    }
  }

  private guardarSid(sid: number): void {
    try {
      sessionStorage.setItem(CHAVE_SID, JSON.stringify({ sid, chave: this.chaveAtual() }));
    } catch {
      /* sem storage: o F5 não retoma e a sessão encerra em 30 s */
    }
  }

  private limparSidGuardado(): void {
    try {
      sessionStorage.removeItem(CHAVE_SID);
    } catch {
      /* nada */
    }
  }

  // ------------------------------------------------------------ estado

  private aoEstado(d: unknown): void {
    const e = estadoValido(d);
    if (!e || !this.ligado) return;
    this.aplicar(e);
  }

  private aplicar(e: EstadoTela): void {
    if (this.encerradasAqui.has(e.sid)) return;
    const atual = this.sessao();
    if (e.status === 'encerrada') {
      if (atual?.sid === e.sid || this.sidGuardado() === e.sid) this.finalizar(e.motivo);
      return;
    }
    if (atual && atual.sid !== e.sid) this.pararGravacao();
    this.sessao.set(e);
    this.guardarSid(e.sid);
    if (e.status === 'ativa') void this.talvezGravar(e.sid);
    else this.pararGravacao();
  }

  /** Sessão encerrada (pelo servidor ou pela operadora): para e a faixa some. */
  private finalizar(motivo?: string): void {
    const tinha = !!this.sessao();
    this.pararGravacao();
    this.sessao.set(null);
    this.limparSidGuardado();
    if (tinha) this.toast.info(motivo ? `Sessão de tela encerrada (${motivo}).` : 'Sessão de tela encerrada.');
  }

  // ------------------------------------------------------------ faixa

  /** A faixa daquele sid está desenhada na tela com status `ativa`? */
  faixaAtivaNaTela(sid: number): boolean {
    if (typeof document === 'undefined') return false;
    const el = document.querySelector(`[data-tela-faixa][data-sid="${sid}"][data-status="ativa"]`);
    return !!el && el.isConnected;
  }

  /** A faixa avisa a cada vez que é desenhada (afterRenderEffect); quem espera por ela confere na hora. */
  faixaDesenhada(): void {
    const avisos = this.esperandoFaixa;
    this.esperandoFaixa = [];
    for (const a of avisos) a();
  }

  private async esperarFaixa(sid: number): Promise<boolean> {
    const limite = Date.now() + ESPERA_FAIXA_MS;
    while (!this.faixaAtivaNaTela(sid)) {
      if (Date.now() >= limite || !this.ativaAqui(sid)) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((r) => {
        this.esperandoFaixa.push(r);
        timer = setTimeout(r, PASSO_FAIXA_MS);
      });
      clearTimeout(timer);
    }
    return this.ativaAqui(sid);
  }

  private ativaAqui(sid: number): boolean {
    const s = this.sessao();
    return this.ligado && !!s && s.sid === sid && s.status === 'ativa' && !this.encerradasAqui.has(sid);
  }

  // ------------------------------------------------------------ gravação

  private async talvezGravar(sid: number): Promise<void> {
    if (this.gravacao?.sid === sid || this.iniciando === sid) return;
    this.iniciando = sid;
    try {
      if (!(await this.esperarFaixa(sid))) return;
      let gravar: FuncaoGravar;
      try {
        gravar = await this.carregarGravador();
      } catch {
        this.toast.error('Não foi possível iniciar o envio da tela. Recarregue a página.');
        return;
      }
      // Pode ter encerrado (ou a faixa sumido) enquanto o rrweb carregava.
      if (!this.ativaAqui(sid) || !this.faixaAtivaNaTela(sid) || this.gravacao) return;
      this.iniciarGravacao(gravar, sid);
    } finally {
      if (this.iniciando === sid) this.iniciando = null;
    }
  }

  private iniciarGravacao(gravar: FuncaoGravar, sid: number): void {
    const g: Gravacao = {
      sid,
      gravar,
      pendentes: [],
      snapshot: null,
      precisaSnapshot: false,
      timer: setInterval(() => this.enviarLote(), LOTE_MS),
    };
    // Antes do record(): ele já emite o snapshot inicial (Meta + FullSnapshot) dentro da chamada.
    this.gravacao = g;
    this.gravando.set(true);
    try {
      g.parar = gravar({
        emit: (e: EventoGravacao) => this.aoEventoGravado(sid, e),
        maskAllInputs: true,
        maskInputOptions: { password: true },
        blockSelector: SELETOR_BLOQUEADO,
        recordCanvas: false,
        collectFonts: false,
        inlineImages: false,
        sampling: { mousemove: 100, scroll: 150, media: 800, input: 'last' },
        checkoutEveryNms: CHECKOUT_MS,
      });
    } catch {
      this.pararGravacao();
      this.toast.error('Não foi possível iniciar o envio da tela. Recarregue a página.');
    }
  }

  /** Troca de rota gravando: snapshot novo quando a tela nova assentar (várias trocas seguidas = um só). */
  private agendarSnapshotDaRota(): void {
    const g = this.gravacao;
    if (!g) return;
    clearTimeout(this.timerSnapshotRota);
    this.timerSnapshotRota = setTimeout(() => {
      this.timerSnapshotRota = undefined;
      if (this.gravacao !== g || !this.podeEnviar(g)) return;
      this.enviarLote();
      this.novoSnapshot();
    }, SNAPSHOT_ROTA_MS);
  }

  private pararGravacao(): void {
    clearTimeout(this.timerSnapshotRota);
    this.timerSnapshotRota = undefined;
    const g = this.gravacao;
    this.gravacao = null;
    this.iniciando = null;
    if (!g) return;
    clearInterval(g.timer);
    g.pendentes = [];
    g.snapshot = null;
    try {
      g.parar?.();
    } catch {
      /* já parado */
    }
    this.gravando.set(false);
  }

  private aoEventoGravado(sid: number, e: EventoGravacao): void {
    const g = this.gravacao;
    if (!g || g.sid !== sid || !e) return;
    if (e.type === EVENTO_META) {
      g.snapshot = [e];
      return;
    }
    if (e.type === EVENTO_SNAPSHOT) {
      const eventos = g.snapshot ? [...g.snapshot, e] : [e];
      g.snapshot = null;
      // O snapshot novo já é a tela inteira: o que estava pendente (e o pedido de snapshot por algo perdido) fica
      // coberto por ele. Mandar o lote antes pediria outro snapshot, que sairia antes deste (mais velho) e o
      // replay ficaria com a tela antiga.
      g.precisaSnapshot = false;
      g.pendentes = [];
      this.enviarSnapshot(g, eventos);
      return;
    }
    g.pendentes.push(e);
  }

  /** Pode sair algo agora? Sessão ativa aqui, faixa na tela e socket conectado. */
  private podeEnviar(g: Gravacao): boolean {
    return this.gravacao === g && this.ativaAqui(g.sid) && this.faixaAtivaNaTela(g.sid) && this.realtime.conectado();
  }

  private enviarLote(): void {
    const g = this.gravacao;
    if (!g || !g.pendentes.length) return;
    const eventos = g.pendentes;
    g.pendentes = [];
    if (!this.podeEnviar(g)) {
      g.precisaSnapshot = true;
      return;
    }
    if (g.precisaSnapshot) {
      // Faltou um pedaço para a operadora: um snapshot novo substitui o que se perdeu.
      g.precisaSnapshot = false;
      this.novoSnapshot();
      return;
    }
    let lote: EventoGravacao[] = [];
    let tamanho = 0;
    for (const e of eventos) {
      let t: number;
      try {
        t = JSON.stringify(e).length;
      } catch {
        continue;
      }
      if (t > MAX_LOTE) {
        // Evento gigante (mutação enorme): descarta e manda a página inteira em pedaços.
        this.novoSnapshot();
        return;
      }
      if (tamanho + t > MAX_LOTE && lote.length) {
        if (!this.realtime.emitir('tela:eventos', { sid: g.sid, lote })) {
          // Um pedaço não saiu: o resto não serve sem ele. O próximo envio começa por um snapshot novo.
          g.precisaSnapshot = true;
          return;
        }
        lote = [];
        tamanho = 0;
      }
      lote.push(e);
      tamanho += t;
    }
    if (lote.length && !this.realtime.emitir('tela:eventos', { sid: g.sid, lote })) g.precisaSnapshot = true;
  }

  private enviarSnapshot(g: Gravacao, eventos: EventoGravacao[]): void {
    if (!this.podeEnviar(g)) {
      g.precisaSnapshot = true;
      return;
    }
    let json: string;
    try {
      json = JSON.stringify(eventos);
    } catch {
      return;
    }
    const total = Math.max(1, Math.ceil(json.length / PEDACO_SNAPSHOT));
    if (total > MAX_PARTES_SNAPSHOT) return;
    for (let parte = 0; parte < total; parte++) {
      const dados = json.slice(parte * PEDACO_SNAPSHOT, (parte + 1) * PEDACO_SNAPSHOT);
      if (!this.realtime.emitir('tela:snapshot', { sid: g.sid, parte, total, dados })) {
        g.precisaSnapshot = true;
        return;
      }
    }
  }

  /** Snapshot completo novo (o rrweb emite Meta + FullSnapshot pelo emit). */
  private novoSnapshot(): void {
    const g = this.gravacao;
    if (!g) return;
    g.pendentes = [];
    try {
      g.gravar.takeFullSnapshot(true);
    } catch {
      /* fica para o próximo pedido */
    }
  }

  /**
   * `tela:snapshot-pedido {sid}`: a operadora entrou na sala. Só responde com a faixa daquele sid na tela, ativa.
   * Se o pedido chegou antes do `tela:estado` (réplicas diferentes), a gravação ainda não começou: ao começar, o
   * record() manda o snapshot inicial, que é a resposta.
   */
  private aoPedirSnapshot(d: unknown): void {
    const sid = (d as { sid?: unknown } | null)?.sid;
    if (!Number.isInteger(sid) || !this.ligado) return;
    const g = this.gravacao;
    if (!g || g.sid !== sid || !this.podeEnviar(g)) return;
    this.enviarLote();
    this.novoSnapshot();
  }

  // ------------------------------------------------------------ comandos

  private aoComando(d: unknown): void {
    const c = d as { sid?: unknown; tipo?: unknown; alvo?: unknown; valor?: unknown } | null;
    if (!c || !Number.isInteger(c.sid) || !Number.isInteger(c.alvo) || (c.alvo as number) < 0) return;
    const tipo = c.tipo as TipoComando;
    if (!TIPOS_COMANDO.includes(tipo)) return;
    const sid = c.sid as number;
    const s = this.sessao();
    const g = this.gravacao;
    if (!s || !this.ativaAqui(sid) || !g || g.sid !== sid || !this.faixaAtivaNaTela(sid)) return;
    if (tipo !== 'destacar' && !s.controle) return;
    let no: Node | null = null;
    try {
      no = g.gravar.mirror.getNode(c.alvo as number);
    } catch {
      return;
    }
    executarComando(tipo, no, c.valor);
  }

  // ------------------------------------------------------------ pedir e encerrar

  /**
   * "Deixar o suporte ver a tela" (chat da Ajuda): anuncia o console, espera o ack e só então pede a sessão
   * amarrada a este socket. Devolve true se a sessão foi criada (a faixa aparece com "Aguardando…").
   */
  async pedir(idConversa?: number | null): Promise<boolean> {
    if (this.pedindo() || this.sessao()) return false;
    const base = this.base();
    // Sem a faixa montada (que liga o serviço) não há pedido: a sessão nunca fica sem o aviso na tela.
    if (!base || !this.ligado) return false;
    this.pedindo.set(true);
    this.erroPedido.set(null);
    try {
      const socketId = await this.anunciar();
      if (!socketId) {
        this.erroPedido.set(TEXTO_SEM_CONEXAO);
        return false;
      }
      const corpo: { socketId: string; idConversa?: number } = { socketId };
      if (idConversa) corpo.idConversa = idConversa;
      const s = await firstValueFrom(this.http.post<SessaoDaApi>(`${base}/pedir`, corpo));
      if (!s || !Number.isInteger(s.id) || !statusValido(s.status)) return false;
      this.aplicar({ sid: s.id, status: s.status, controle: s.controle === true || s.controle === 1, operadora: s.operador_nome ?? null });
      return true;
    } catch (e) {
      this.erroPedido.set(mensagemDoErro(e));
      return false;
    } finally {
      this.pedindo.set(false);
    }
  }

  /**
   * Encerrar (faixa): sempre vence. Para a gravação e os comandos agora, antes da resposta; depois avisa a API
   * (3 tentativas). Se a API não responder, a tela já não sai daqui (e o estado ativo atrasado é ignorado).
   */
  async encerrar(): Promise<void> {
    const s = this.sessao();
    if (!s) return;
    const base = this.base();
    this.encerradasAqui.add(s.sid);
    this.pararGravacao();
    this.sessao.set(null);
    this.limparSidGuardado();
    if (!base) return;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        await firstValueFrom(this.http.post(`${base}/${s.sid}/encerrar`, {}));
        return;
      } catch (e) {
        const status = (e as { status?: number } | null)?.status ?? 0;
        // 4xx: a sessão já não existe para este console; não adianta repetir.
        if (status >= 400 && status < 500) return;
        if (tentativa < 2) await new Promise((r) => setTimeout(r, 1_000 * (tentativa + 1)));
      }
    }
    this.toast.warning('Não consegui avisar o suporte agora, mas a sua tela já não está sendo enviada.');
  }
}
