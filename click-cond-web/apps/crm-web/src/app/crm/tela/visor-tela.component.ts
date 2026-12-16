import {
  AfterViewInit, Component, ElementRef, EventEmitter, Input, OnDestroy, Output, ViewChild, ViewEncapsulation,
  computed, inject, signal,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { TelaApi } from './tela-api.service';
import { EVENTO_REENTRADA, TelaSocketService } from './tela-socket.service';
import { CRIAR_REPLAY, type ReplayVivoLike } from './replay.tipos';
import { MontadorSnapshot, lerEventos, lerSnapshot, type EventoTela } from './tela-eventos';
import { erroTela, type ComandoTela, type EstadoTela, type SessaoTela } from './tela.models';

/** Sinal do visor (o servidor encerra 10 min depois do último). */
export const SINAL_MS = 30_000;
/** Digitação: manda o valor do campo depois desta pausa (ou no Enter / change). Cada envio é uma linha de auditoria. */
export const DIGITAR_MS = 1_200;
/** Eventos guardados enquanto o snapshot não chega. */
const MAX_PENDENTES = 5_000;
/** Sem snapshot neste tempo, o visor avisa que o console não está enviando a tela. */
export const ESPERA_SNAPSHOT_MS = 20_000;
export const TEXTO_SEM_TELA = 'O console não está enviando a tela.';
/** Intervalo mínimo entre dois pedidos de snapshot novo por divergência do replay. */
export const PEDIDO_SNAPSHOT_MS = 10_000;
/** Snapshot em pedaços que não completa neste tempo (pedaço perdido): descarta e pede outro. */
export const ESPERA_PARTES_MS = 15_000;

type Fase = 'conectando' | 'aguardando' | 'ao_vivo' | 'encerrada' | 'erro';

/**
 * Visor da tela do console: replay ao vivo do rrweb (iframe sandbox, sem scripts), barra com Ver/Controlar,
 * Destacar, Continuar (60 min) e Encerrar.
 *
 * - Ver: o clique vira `destacar` (círculo na tela do porteiro). Controlar: vira `clicar`; o botão Destacar faz o
 *   próximo clique destacar.
 * - Teclado no modo controlar: o campo clicado abre uma caixa de texto; o valor vai como `digitar` ao parar de
 *   digitar, no Enter ou no change — nunca por tecla (cada comando é auditado).
 * - Sinal a cada 30 s só com a aba visível. Fechar o visor não encerra: o servidor encerra por falta de sinal.
 * Texto sempre por interpolação; o host do replay é preenchido só pelo rrweb.
 */
@Component({
  selector: 'crm-visor-tela',
  standalone: true,
  templateUrl: './visor-tela.component.html',
  encapsulation: ViewEncapsulation.None,
  styles: [
    `crm-visor-tela .replayer-wrapper{position:relative}
     crm-visor-tela .replayer-wrapper>iframe{border:0;background:#fff;display:block}
     crm-visor-tela .replayer-mouse{position:absolute;width:18px;height:18px;margin:-2px 0 0 -2px;pointer-events:none;z-index:2;
       transition:left .05s linear,top .05s linear;border-radius:50%;background:rgba(16,185,129,.55);box-shadow:0 0 0 2px #fff}
     crm-visor-tela .replayer-mouse.active{background:rgba(16,185,129,.9)}`,
  ],
})
export class VisorTelaComponent implements AfterViewInit, OnDestroy {
  private readonly api = inject(TelaApi);
  private readonly socket = inject(TelaSocketService);
  private readonly criarReplay = inject(CRIAR_REPLAY);
  private readonly doc = inject(DOCUMENT);

  @Input({ required: true }) set sessao(s: SessaoTela) {
    this._sessao = s;
    this.alvoNome.set(s.alvo_nome);
    this.teto.set(s.teto_em);
    if (!this.estado()) this.estado.set({ sid: s.id, status: s.status, controle: !!s.controle, operadora: s.operador_nome });
  }
  get sessao(): SessaoTela {
    return this._sessao;
  }
  private _sessao!: SessaoTela;

  /** Fechou o visor (a sessão pode continuar). */
  @Output() readonly fechar = new EventEmitter<void>();

  @ViewChild('host', { static: true }) hostRef!: ElementRef<HTMLElement>;
  @ViewChild('area', { static: true }) areaRef!: ElementRef<HTMLElement>;
  @ViewChild('campoTexto') campoTextoRef?: ElementRef<HTMLInputElement>;

  readonly alvoNome = signal('');
  readonly estado = signal<EstadoTela | null>(null);
  readonly fase = signal<Fase>('conectando');
  readonly motivo = signal('');
  readonly aviso = signal('');
  readonly teto = signal<string | null>(null);
  readonly mudandoControle = signal(false);
  readonly destacarProximo = signal(false);
  /** Campo aberto para digitar: `rotulo` é o que a caixa mostra; `rotuloAlvo` vai no comando (auditoria). */
  readonly campo = signal<{ alvo: number; rotulo: string; rotuloAlvo?: string } | null>(null);
  /** Passou ESPERA_SNAPSHOT_MS sem a tela chegar. */
  readonly semTela = signal(false);
  readonly texto = signal('');
  readonly marca = signal<{ x: number; y: number; n: number } | null>(null);

  readonly controle = computed(() => !!this.estado()?.controle);
  readonly textoFase = computed(() => {
    switch (this.fase()) {
      case 'conectando': return 'Conectando…';
      case 'aguardando': return this.semTela() ? TEXTO_SEM_TELA : 'Aguardando a tela do console…';
      case 'encerrada': return `Sessão encerrada${this.motivo() ? ': ' + this.motivo() : '.'}`;
      case 'erro': return this.motivo() || 'Não foi possível abrir a tela.';
      default: return '';
    }
  });
  readonly textoTeto = computed(() => {
    const t = this.teto() ? Date.parse(this.teto()!) : NaN;
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  });

  private replay: ReplayVivoLike | null = null;
  private montando = false;
  private readonly montador = new MontadorSnapshot();
  private pendentes: EventoTela[] = [];
  private tiradores: Array<() => void> = [];
  private timerSinal?: ReturnType<typeof setInterval>;
  private timerDigitar?: ReturnType<typeof setTimeout>;
  private timerMarca?: ReturnType<typeof setTimeout>;
  private timerSemTela?: ReturnType<typeof setTimeout>;
  private naSala = false;
  private destruido = false;
  private ultimoPedidoSnapshot = -Infinity;
  /** O visor abre controlando: liga o controle uma vez, na primeira vez que a tela aparece. */
  private controleInicialPedido = false;
  private ultimoDigitado = new Map<number, string>();

  private readonly aoVisivel = () => {
    if (this.doc.visibilityState === 'visible') this.mandarSinal();
  };
  private readonly aoRedimensionar = () => this.ajustar();

  ngAfterViewInit(): void {
    const sid = this.sessao.id;
    const meu = (d: any) => d && Number(d.sid) === sid;
    this.tiradores.push(
      this.socket.on('tela:estado', (d) => meu(d) && this.aoEstado(d)),
      this.socket.on('tela:eventos', (d) => meu(d) && this.aoEventos(d.lote)),
      this.socket.on('tela:snapshot', (d) => meu(d) && void this.aoSnapshot(d)),
      this.socket.on(EVENTO_REENTRADA, (d) => meu(d) && !d.ok && this.terminar('erro', d.erro || 'A sessão não está mais ativa.')),
    );
    this.doc.addEventListener('visibilitychange', this.aoVisivel);
    this.doc.defaultView?.addEventListener('resize', this.aoRedimensionar);
    this.timerSinal = setInterval(() => {
      if (this.doc.visibilityState === 'visible') this.mandarSinal();
    }, SINAL_MS);
    this.timerSemTela = setTimeout(() => {
      if (this.fase() === 'conectando' || this.fase() === 'aguardando') this.semTela.set(true);
    }, ESPERA_SNAPSHOT_MS);
    this.naSala = true;
    void this.socket.entrar(sid).then((r) => {
      if (this.destruido || this.fase() === 'encerrada') return;
      if (!r.ok) {
        this.terminar('erro', r.erro || 'Não foi possível abrir a tela.');
        return;
      }
      if (r.estado) this.estado.set(r.estado);
      if (this.fase() === 'conectando') this.fase.set('aguardando');
    });
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.pararTudo();
  }

  // ------------------------------------------------------------ socket

  private aoEstado(e: EstadoTela): void {
    this.estado.set(e);
    if (!e.controle) {
      this.campo.set(null);
      this.destacarProximo.set(false);
    }
    if (e.status === 'encerrada') this.terminar('encerrada', e.motivo || '');
  }

  private aoEventos(lote: unknown): void {
    if (this.fase() === 'encerrada' || this.fase() === 'erro') return;
    const lista = lerEventos(lote);
    if (this.montador.emAndamento && Date.now() - this.montador.desde > ESPERA_PARTES_MS && this.replay && !this.montando) {
      // Um pedaço do snapshot se perdeu: sem isto os eventos ficariam guardados para sempre e o visor parado.
      this.montador.descartar();
      const guardados = this.pendentes;
      this.pendentes = [];
      if (this.fase() === 'ao_vivo') for (const e of guardados) this.replay.adicionar(e);
      this.pedirSnapshotNovo();
    }
    if (!this.replay || this.montando || this.montador.emAndamento || this.fase() !== 'ao_vivo') {
      this.pendentes.push(...lista);
      if (this.pendentes.length > MAX_PENDENTES) this.pendentes.splice(0, this.pendentes.length - MAX_PENDENTES);
      return;
    }
    for (const e of lista) this.replay.adicionar(e);
  }

  private async aoSnapshot(p: any): Promise<void> {
    if (this.fase() === 'encerrada' || this.fase() === 'erro') return;
    const texto = this.montador.receber(p);
    if (texto === null) return;
    const eventos = lerSnapshot(texto);
    if (!eventos) return;
    this.montando = true;
    try {
      if (!this.replay) this.replay = await this.criarReplay();
      if (this.destruido || this.fase() === 'encerrada' || this.fase() === 'erro') return;
      this.replay.aoDivergir = () => this.pedirSnapshotNovo();
      const depois = this.pendentes;
      this.pendentes = [];
      this.replay.montar(this.hostRef.nativeElement, eventos, depois);
      clearTimeout(this.timerSemTela);
      this.semTela.set(false);
      this.fase.set('ao_vivo');
      this.ajustar();
      this.ligarControleAoAbrir();
    } catch {
      this.aviso.set('Não foi possível mostrar a tela do console.');
    } finally {
      this.montando = false;
    }
  }

  /**
   * O replay divergiu da tela do console (nó que não existe, erro ao aplicar, relógio parado, pedaço perdido): pede
   * um snapshot completo novo (`tela:entrar` de novo faz o servidor mandar `tela:snapshot-pedido` ao console).
   * No máximo um a cada PEDIDO_SNAPSHOT_MS.
   */
  private pedirSnapshotNovo(): void {
    if (this.destruido || !this.naSala || this.fase() !== 'ao_vivo') return;
    const agora = Date.now();
    if (agora - this.ultimoPedidoSnapshot < PEDIDO_SNAPSHOT_MS) return;
    this.ultimoPedidoSnapshot = agora;
    void this.socket.pedirSnapshot(this.sessao.id);
  }

  private ajustar(): void {
    const a = this.areaRef?.nativeElement;
    if (!a || !this.replay) return;
    this.replay.ajustar(Math.max(200, a.clientWidth - 32), Math.max(150, a.clientHeight - 32));
  }

  private mandarSinal(): void {
    if (this.fase() === 'encerrada' || this.fase() === 'erro') return;
    this.api.sinal(this.sessao.id).subscribe({
      next: (r) => {
        if (r?.teto_em) this.teto.set(r.teto_em);
      },
      error: (e) => {
        if (Number(e?.status) === 409 || Number(e?.status) === 404) this.terminar('encerrada', 'a sessão não está mais ativa');
      },
    });
  }

  // ------------------------------------------------------------ cliques e teclado

  aoClicar(ev: MouseEvent): void {
    if (this.fase() !== 'ao_vivo' || !this.replay) return;
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    this.marcar(x, y);
    const alvo = this.replay.alvoEm(x, y);
    if (!alvo) return;
    const rotulo = alvo.rotulo ? { rotulo: alvo.rotulo } : {};
    if (!this.controle() || this.destacarProximo()) {
      this.destacarProximo.set(false);
      void this.enviar({ sid: this.sessao.id, tipo: 'destacar', alvo: alvo.id, ...rotulo });
      return;
    }
    void this.enviar({ sid: this.sessao.id, tipo: 'clicar', alvo: alvo.id, ...rotulo });
    this.mandarTextoPendente();
    if (alvo.campo?.senha) {
      this.campo.set(null);
      this.aviso.set('Campo de senha: só o porteiro digita.');
    } else if (alvo.campo) {
      // O porteiro pode ter mudado o campo desde o último envio: o mesmo texto precisa poder ir de novo.
      this.ultimoDigitado.delete(alvo.id);
      this.campo.set({ alvo: alvo.id, rotulo: alvo.campo.rotulo, ...(alvo.rotulo ? { rotuloAlvo: alvo.rotulo } : {}) });
      this.texto.set('');
      setTimeout(() => this.campoTextoRef?.nativeElement.focus());
    } else {
      this.campo.set(null);
    }
  }

  private marcar(x: number, y: number): void {
    this.marca.set({ x, y, n: (this.marca()?.n ?? 0) + 1 });
    clearTimeout(this.timerMarca);
    this.timerMarca = setTimeout(() => this.marca.set(null), 1500);
  }

  aoDigitar(valor: string): void {
    this.texto.set(valor);
    clearTimeout(this.timerDigitar);
    this.timerDigitar = setTimeout(() => this.mandarTexto(), DIGITAR_MS);
  }

  confirmarTexto(): void {
    clearTimeout(this.timerDigitar);
    this.mandarTexto();
  }

  fecharCampo(): void {
    this.mandarTextoPendente();
    this.campo.set(null);
  }

  private mandarTextoPendente(): void {
    if (this.timerDigitar === undefined) return;
    clearTimeout(this.timerDigitar);
    this.mandarTexto();
  }

  private mandarTexto(): void {
    this.timerDigitar = undefined;
    const c = this.campo();
    if (!c || !this.controle()) return;
    const valor = this.texto();
    if (this.ultimoDigitado.get(c.alvo) === valor) return;
    this.ultimoDigitado.set(c.alvo, valor);
    void this.enviar({ sid: this.sessao.id, tipo: 'digitar', alvo: c.alvo, valor, ...(c.rotuloAlvo ? { rotulo: c.rotuloAlvo } : {}) });
  }

  private async enviar(c: ComandoTela): Promise<void> {
    const r = await this.socket.comando(c);
    if (!r.ok && !this.destruido) this.aviso.set(r.erro ? `Comando não aceito: ${r.erro}` : 'Comando não aceito.');
  }

  // ------------------------------------------------------------ barra

  /** Abre já em Controlar (pedido do dono); se o servidor recusar, fica em Ver com o aviso. Só na primeira montagem. */
  private ligarControleAoAbrir(): void {
    if (this.controleInicialPedido) return;
    this.controleInicialPedido = true;
    if (!this.controle()) this.definirControle(true, 'Não foi possível ligar o controle; o visor ficou em Ver.');
  }

  definirControle(ligado: boolean, erroPadrao = 'Não foi possível mudar o modo.'): void {
    if (this.mudandoControle() || this.controle() === ligado || this.fase() === 'encerrada' || this.fase() === 'erro') return;
    this.mudandoControle.set(true);
    this.aviso.set('');
    this.api.controle(this.sessao.id, ligado).subscribe({
      next: (s) => {
        this.mudandoControle.set(false);
        this.estado.update((e) => (e ? { ...e, controle: !!s.controle } : e));
        if (!s.controle) {
          this.campo.set(null);
          this.destacarProximo.set(false);
        }
      },
      error: (e) => {
        this.mudandoControle.set(false);
        this.aviso.set(erroTela(e, erroPadrao));
      },
    });
  }

  alternarDestacar(): void {
    this.destacarProximo.update((v) => !v);
  }

  continuar(): void {
    this.api.continuar(this.sessao.id).subscribe({
      next: (s) => {
        this.teto.set(s.teto_em);
        this.aviso.set('');
      },
      error: (e) => this.aviso.set(erroTela(e, 'Não foi possível continuar a sessão.')),
    });
  }

  encerrar(): void {
    this.api.encerrar(this.sessao.id).subscribe({
      next: () => {
        this.terminar('encerrada', 'encerrada por você');
        this.fechar.emit();
      },
      error: (e) => this.aviso.set(erroTela(e, 'Não foi possível encerrar.')),
    });
  }

  /** ✕: a sessão continua (o servidor encerra por falta de sinal), mas o controle não fica ligado sem ninguém olhando. */
  fecharVisor(): void {
    const aberta = this.fase() !== 'encerrada' && this.fase() !== 'erro';
    if (aberta && this.controle()) {
      this.api.controle(this.sessao.id, false).subscribe({ error: () => undefined });
    }
    this.pararTudo();
    this.fechar.emit();
  }

  // ------------------------------------------------------------ fim

  private terminar(fase: 'encerrada' | 'erro', motivo: string): void {
    this.fase.set(fase);
    this.motivo.set(motivo);
    this.campo.set(null);
    this.pararTudo();
  }

  private pararTudo(): void {
    clearInterval(this.timerSinal);
    clearTimeout(this.timerDigitar);
    clearTimeout(this.timerMarca);
    clearTimeout(this.timerSemTela);
    this.timerSinal = undefined;
    this.timerDigitar = undefined;
    this.tiradores.forEach((t) => t());
    this.tiradores = [];
    this.doc.removeEventListener('visibilitychange', this.aoVisivel);
    this.doc.defaultView?.removeEventListener('resize', this.aoRedimensionar);
    if (this.naSala) {
      this.naSala = false;
      this.socket.sair(this.sessao.id);
    }
    this.replay?.destruir();
    this.replay = null;
    this.pendentes = [];
  }
}
