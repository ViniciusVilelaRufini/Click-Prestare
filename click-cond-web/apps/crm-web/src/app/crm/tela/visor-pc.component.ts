import {
  AfterViewInit, Component, ElementRef, EventEmitter, InjectionToken, Input, OnDestroy, Output, ViewChild, computed, inject,
  signal,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { TelaApi } from './tela-api.service';
import { EVENTO_REENTRADA, TelaSocketService } from './tela-socket.service';
import { TECLAS_MODIFICADORAS, codigoParaTecla, ehMac, type ModPc } from './teclas-pc';
import {
  erroTela, type ComandoPc, type CursorPc, type EstadoAjudantePc, type EstadoTela, type MetaQuadroPc, type SessaoTela,
} from './tela.models';

/** Sinal do visor (o servidor encerra 10 min depois do último), como na forma A. */
export const SINAL_PC_MS = 30_000;
/** `mover` no máximo a cada 100 ms (10/s); o último ponto sai no fim da janela. */
export const MOVER_MS = 100;
/** Espera por um segundo clique: dois cliques viram um `clicar` com `duplo`. */
export const DUPLO_MS = 250;
/** A roda é somada e sai a cada 100 ms. */
export const ROLAR_MS = 100;
/** Caracteres digitados juntos nesta pausa viram um `texto`. */
export const TEXTO_MS = 150;
export const MAX_TEXTO = 200;
/**
 * O `tela:quadro` vem volatile (a API descarta se a rede engasga): com salto de `seq`, ou sem quadro completo
 * nesse tempo desde o último pedido, o visor reenvia `tela:entrar` (o ajudante manda um completo). No máximo um
 * pedido nesse intervalo.
 */
export const PEDIR_COMPLETO_MS = 5_000;
export const MAX_ROTULO = 80;
export const MAX_DELTA = 20;
/** Pixels por dente da roda (deltaMode 0); em linhas, 3 por dente. */
const PX_POR_DENTE = 100;
const PX_POR_LINHA = PX_POR_DENTE / 3;
const PX_POR_PAGINA = PX_POR_DENTE * 3;

export const TEXTO_PC_CONECTANDO = 'Conectando ao computador…';
export const TEXTO_PC_AGUARDANDO = 'Esperando o computador responder (até 90 s)';
export const TEXTO_PC_BLOQUEADA = 'Tela bloqueada ou janela de administrador aberta: o suporte não vê nem controla essa tela';
export const TEXTO_PORTEIRO_USANDO = 'O porteiro está usando o mouse/teclado; seus comandos esperam ele parar.';
/** Quanto o aviso "porteiro usando" fica na tela depois do último descarte avisado pelo ajudante. */
export const USANDO_MS = 2_000;

/** Quadro (JPEG) → imagem desenhável. Token para os testes (o jsdom não decodifica JPEG). */
export type DecodificarQuadro = (buf: ArrayBuffer | Blob | Uint8Array) => Promise<CanvasImageSource & { close?: () => void }>;
export const DECODIFICAR_QUADRO_PC = new InjectionToken<DecodificarQuadro>('DECODIFICAR_QUADRO_PC', {
  providedIn: 'root',
  factory: () => (buf) => createImageBitmap(buf instanceof Blob ? buf : new Blob([buf as BlobPart], { type: 'image/jpeg' })),
});

type Fase = 'conectando' | 'ao_vivo' | 'encerrada' | 'erro';
type Ponto = { x: number; y: number };

const fracao = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;

function metaValida(m: any, sid: number): m is MetaQuadroPc {
  if (!m || typeof m !== 'object' || Number(m.sid) !== sid) return false;
  const inteiros = ['x', 'y', 'w', 'h', 'larg', 'alt'].every((c) => Number.isInteger(m[c]) && m[c] >= 0);
  return inteiros && m.larg >= 1 && m.alt >= 1 && typeof m.completo === 'boolean';
}

/** Texto em partes de até 200 (em unidades de código, como a API conta), sem partir um caractere. */
export function partesDoTexto(texto: string, max = MAX_TEXTO): string[] {
  const partes: string[] = [];
  let atual = '';
  for (const c of Array.from(texto)) {
    if (atual.length + c.length > max) {
      partes.push(atual);
      atual = '';
    }
    atual += c;
  }
  if (atual) partes.push(atual);
  return partes;
}

/**
 * Visor da tela inteira do PC da portaria (forma B): os quadros JPEG do ajudante desenhados num canvas, o cursor
 * por cima e a janela sob ele na barra. Barra igual à da forma A: Ver/Controlar, Destacar, Continuar (60 min),
 * Encerrar. Abre já em Controlar; se o servidor recusar, fica em Ver com o aviso.
 *
 * - Ver: o clique vira `destacar`.
 * - Controlar: mover só arrastando (≤ 10/s; em hover não, o cursor é do porteiro), clique esquerdo/direito/duplo (com a janela para a auditoria), roda, teclado com o
 *   foco no canvas (tecla da lista → `tecla`; caractere → `texto` agrupado). Nada de área de transferência nem de
 *   arquivo: colar e soltar no canvas não fazem nada.
 * - Sinal a cada 30 s só com a aba visível. Fechar o visor não encerra (o servidor encerra por falta de sinal).
 * - Tela bloqueada (bloqueio, UAC): nenhum comando sai e o visor mostra o aviso.
 * - Porteiro usando o mouse/teclado (`tela:pc-estado {local:true}`): o ajudante descartou o comando; aviso por 2 s.
 * - No Mac, Cmd vira ctrl (Cmd+C/V viram Ctrl+C/V no PC). NumpadEnter vira Enter; sem o `code` na lista, vale o
 *   `key` das teclas de navegação (numpad sem NumLock).
 */
@Component({
  selector: 'crm-visor-pc',
  standalone: true,
  templateUrl: './visor-pc.component.html',
})
export class VisorPcComponent implements AfterViewInit, OnDestroy {
  private readonly api = inject(TelaApi);
  private readonly socket = inject(TelaSocketService);
  private readonly decodificar = inject(DECODIFICAR_QUADRO_PC);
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

  @Output() readonly fechar = new EventEmitter<void>();

  @ViewChild('tela', { static: true }) telaRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('area', { static: true }) areaRef!: ElementRef<HTMLElement>;

  readonly alvoNome = signal('');
  readonly estado = signal<EstadoTela | null>(null);
  readonly fase = signal<Fase>('conectando');
  readonly motivo = signal('');
  readonly aviso = signal('');
  readonly teto = signal<string | null>(null);
  readonly mudandoControle = signal(false);
  readonly destacarProximo = signal(false);
  /** Tamanho da tela do PC (do último quadro completo). */
  readonly tamanho = signal<{ larg: number; alt: number } | null>(null);
  /** Tamanho mostrado (px), na proporção do PC e dentro da área. */
  readonly caixa = signal<{ w: number; h: number } | null>(null);
  readonly cursor = signal<Ponto | null>(null);
  /** "processo — título" da janela sob o cursor do PC. */
  readonly janela = signal('');
  readonly marca = signal<(Ponto & { n: number }) | null>(null);
  /** O ajudante descartou um comando porque o porteiro está usando o mouse ou o teclado (some em USANDO_MS). */
  readonly porteiroUsando = signal(false);
  readonly textoPorteiroUsando = TEXTO_PORTEIRO_USANDO;

  readonly controle = computed(() => !!this.estado()?.controle);
  readonly pc = computed<EstadoAjudantePc | undefined>(() => this.estado()?.pc);
  readonly textoSobre = computed(() => {
    const f = this.fase();
    if (f === 'encerrada') return `Sessão encerrada${this.motivo() ? ': ' + this.motivo() : '.'}`;
    if (f === 'erro') return this.motivo() || 'Não foi possível abrir a tela do computador.';
    if (this.pc() === 'bloqueada') return TEXTO_PC_BLOQUEADA;
    if (this.pc() === 'aguardando') return TEXTO_PC_AGUARDANDO;
    if (f === 'conectando') return TEXTO_PC_CONECTANDO;
    return '';
  });
  readonly textoTeto = computed(() => {
    const t = this.teto() ? Date.parse(this.teto()!) : NaN;
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  });

  private tiradores: Array<() => void> = [];
  private timerSinal?: ReturnType<typeof setInterval>;
  private timerMarca?: ReturnType<typeof setTimeout>;
  private timerUsando?: ReturnType<typeof setTimeout>;
  private timerMover?: ReturnType<typeof setTimeout>;
  private timerClique?: ReturnType<typeof setTimeout>;
  private timerRolar?: ReturnType<typeof setTimeout>;
  private timerTexto?: ReturnType<typeof setTimeout>;
  private naSala = false;
  private destruido = false;
  private temCompleto = false;
  private controleInicialPedido = false;
  private filaQuadros: Promise<void> = Promise.resolve();
  /** Sobe a cada quadro completo que chega: parciais de antes dele, ainda na fila, não são desenhados. */
  private geracaoQuadro = 0;
  private seqAnterior: number | null = null;
  private esperandoCompleto = false;
  private pedidoCompletoEm = -Infinity;
  private timerCompleto?: ReturnType<typeof setTimeout>;
  private observador?: { disconnect(): void };
  private ultimoMover = -Infinity;
  private moverPendente: Ponto | null = null;
  private ultimoPonto: Ponto | null = null;
  private cliquePendente: ComandoPc | null = null;
  private rolarPx = 0;
  private bufferTexto = '';
  /** Modificador apertado sozinho até agora (sai no keyup se nenhuma outra tecla vier no meio). */
  private modSozinho: string | null = null;

  private readonly aoVisivel = () => {
    if (this.doc.visibilityState === 'visible') this.mandarSinal();
  };
  private readonly aoRedimensionar = () => this.ajustar();

  ngAfterViewInit(): void {
    const sid = this.sessao.id;
    const meu = (d: any) => d && Number(d.sid) === sid;
    this.tiradores.push(
      this.socket.on('tela:estado', (d) => meu(d) && this.aoEstado(d)),
      this.socket.on('tela:quadro', (m, buf) => meu(m) && this.aoQuadro(m, buf)),
      this.socket.on('tela:cursor', (d) => meu(d) && this.aoCursor(d)),
      this.socket.on('tela:pc-estado', (d) => {
        if (!meu(d)) return;
        if (d.local === true) this.aoPorteiroUsando();
        else if (typeof d.bloqueada === 'boolean') this.aoPcEstado(d.bloqueada);
      }),
      this.socket.on(EVENTO_REENTRADA, (d) => {
        if (!meu(d)) return;
        if (!d.ok) this.terminar('erro', d.erro || 'A sessão não está mais ativa.');
        else if (d.estado) this.aoEstado(d.estado);
      }),
    );
    this.doc.addEventListener('visibilitychange', this.aoVisivel);
    // A área muda com a janela e com o layout (painel lateral, barra): ResizeObserver; sem ele, o resize da janela.
    const RO = (this.doc.defaultView as any)?.ResizeObserver ?? (globalThis as any).ResizeObserver;
    if (typeof RO === 'function' && this.areaRef?.nativeElement) {
      const o = new RO(() => this.ajustar());
      o.observe(this.areaRef.nativeElement);
      this.observador = o;
    } else {
      this.doc.defaultView?.addEventListener('resize', this.aoRedimensionar);
    }
    this.timerSinal = setInterval(() => {
      if (this.doc.visibilityState === 'visible') this.mandarSinal();
    }, SINAL_PC_MS);
    this.naSala = true;
    // O entrar já pede um quadro completo ao ajudante.
    this.esperandoCompleto = true;
    this.pedidoCompletoEm = Date.now();
    this.armarCompleto(PEDIR_COMPLETO_MS);
    void this.socket.entrar(sid).then((r) => {
      if (this.destruido || this.terminou()) return;
      if (!r.ok) {
        this.terminar('erro', r.erro || 'Não foi possível abrir a tela do computador.');
        return;
      }
      if (r.estado) this.aoEstado(r.estado);
    });
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.pararTudo();
  }

  private terminou(): boolean {
    return this.fase() === 'encerrada' || this.fase() === 'erro';
  }

  // ------------------------------------------------------------ socket

  private aoEstado(e: EstadoTela): void {
    // O estado da transição pode vir sem `pc` (o ajudante está noutra réplica): fica o último conhecido.
    this.estado.update((antes) => ({ ...e, pc: e.pc ?? antes?.pc }));
    if (!e.controle) this.soltarControle();
    if (e.status === 'encerrada') this.terminar('encerrada', e.motivo || '');
  }

  private aoPcEstado(bloqueada: boolean): void {
    this.estado.update((e) => (e ? { ...e, pc: bloqueada ? 'bloqueada' : 'conectado' } : e));
  }

  private aoPorteiroUsando(): void {
    if (this.destruido || this.terminou()) return;
    this.porteiroUsando.set(true);
    clearTimeout(this.timerUsando);
    this.timerUsando = setTimeout(() => {
      this.timerUsando = undefined;
      this.porteiroUsando.set(false);
    }, USANDO_MS);
  }

  private aoCursor(c: CursorPc): void {
    if (typeof c.x !== 'number' || typeof c.y !== 'number') return;
    this.cursor.set({ x: fracao(c.x), y: fracao(c.y) });
    const partes = [c.processo, c.titulo].filter((t): t is string => typeof t === 'string' && !!t.trim());
    this.janela.set(partes.join(' — '));
  }

  private aoQuadro(meta: unknown, buf: unknown): void {
    if (this.terminou() || !metaValida(meta, this.sessao.id) || !buf) return;
    // Quadro chegando = o ajudante está ligado. Um "aguardando" de outra réplica (que viu o socket antigo cair)
    // não fica preso sobre a imagem ao vivo. "bloqueada" só o pc-estado solta.
    if (this.pc() === 'aguardando') this.estado.update((e) => (e ? { ...e, pc: 'conectado' } : e));
    const seq = Number.isInteger(meta.seq) ? meta.seq : null;
    if (meta.completo) {
      this.esperandoCompleto = false;
      clearTimeout(this.timerCompleto);
      this.timerCompleto = undefined;
      this.geracaoQuadro++;
    } else if (seq !== null && this.seqAnterior !== null && seq !== this.seqAnterior + 1) {
      // Um quadro se perdeu no caminho: o que está no canvas pode estar errado até um completo.
      this.pedirCompleto();
    }
    if (seq !== null) this.seqAnterior = seq;
    const geracao = this.geracaoQuadro;
    this.filaQuadros = this.filaQuadros.then(() => this.desenhar(meta, buf as ArrayBuffer, geracao)).catch(() => undefined);
  }

  /** Reenvia `tela:entrar` (o ajudante manda um completo), no máximo um a cada PEDIR_COMPLETO_MS; insiste até chegar. */
  private pedirCompleto(): void {
    if (this.destruido || this.terminou()) return;
    this.esperandoCompleto = true;
    const falta = PEDIR_COMPLETO_MS - (Date.now() - this.pedidoCompletoEm);
    if (falta > 0) {
      this.timerCompleto ??= setTimeout(() => {
        this.timerCompleto = undefined;
        if (this.esperandoCompleto) this.pedirCompleto();
      }, falta);
      return;
    }
    this.pedidoCompletoEm = Date.now();
    this.armarCompleto(PEDIR_COMPLETO_MS);
    void this.socket.entrar(this.sessao.id).then((r) => {
      if (this.destruido || this.terminou() || !r?.ok) return;
      if (r.estado) this.aoEstado(r.estado);
    });
  }

  private armarCompleto(ms: number): void {
    clearTimeout(this.timerCompleto);
    this.timerCompleto = setTimeout(() => {
      this.timerCompleto = undefined;
      if (this.esperandoCompleto) this.pedirCompleto();
    }, ms);
  }

  /** Um por vez, na ordem de chegada. Retângulo sem um quadro completo do mesmo tamanho antes não tem onde cair. */
  private async desenhar(meta: MetaQuadroPc, buf: ArrayBuffer, geracao: number): Promise<void> {
    // Parcial que ficou na fila atrás de um completo: o completo já cobre (e é mais novo).
    if (!meta.completo && geracao !== this.geracaoQuadro) return;
    const t = this.tamanho();
    const mesmoTamanho = !!t && t.larg === meta.larg && t.alt === meta.alt;
    if (!meta.completo && (!this.temCompleto || !mesmoTamanho)) return;
    const img = await this.decodificar(buf);
    if (this.destruido || this.terminou()) {
      img.close?.();
      return;
    }
    const canvas = this.telaRef.nativeElement;
    if (meta.completo && !mesmoTamanho) {
      canvas.width = meta.larg;
      canvas.height = meta.alt;
      this.tamanho.set({ larg: meta.larg, alt: meta.alt });
      this.ajustar();
    }
    canvas.getContext('2d')?.drawImage(img, meta.x, meta.y);
    img.close?.();
    if (meta.completo && !this.temCompleto) {
      this.temCompleto = true;
      this.fase.set('ao_vivo');
      this.ligarControleAoAbrir();
    }
  }

  /** Cabe a tela do PC na área, na proporção dele. */
  private ajustar(): void {
    const t = this.tamanho();
    const a = this.areaRef?.nativeElement;
    if (!t || !a) return;
    const aw = Math.max(200, a.clientWidth - 32);
    const ah = Math.max(150, a.clientHeight - 32);
    const escala = Math.min(aw / t.larg, ah / t.alt);
    this.caixa.set({ w: Math.floor(t.larg * escala), h: Math.floor(t.alt * escala) });
  }

  private mandarSinal(): void {
    if (this.terminou()) return;
    this.api.sinal(this.sessao.id).subscribe({
      next: (r) => {
        if (r?.teto_em) this.teto.set(r.teto_em);
      },
      error: (e) => {
        if (Number(e?.status) === 409 || Number(e?.status) === 404) this.terminar('encerrada', 'a sessão não está mais ativa');
      },
    });
  }

  // ------------------------------------------------------------ mouse

  /** Posição de 0 a 1 sobre a tela do PC (não depende do tamanho mostrado). */
  private ponto(ev: MouseEvent): Ponto | null {
    const r = this.telaRef.nativeElement.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return null;
    return { x: fracao((ev.clientX - r.left) / r.width), y: fracao((ev.clientY - r.top) / r.height) };
  }

  /** Tela bloqueada (bloqueio, UAC): nada sai, nem destacar. */
  private podeMandar(): boolean {
    return this.fase() === 'ao_vivo' && !this.destruido && this.pc() !== 'bloqueada';
  }

  private podeControlar(): boolean {
    return this.podeMandar() && this.controle();
  }

  private mods(ev: MouseEvent | KeyboardEvent): ModPc[] {
    const altGr = typeof (ev as KeyboardEvent).getModifierState === 'function' && (ev as KeyboardEvent).getModifierState('AltGraph');
    const mac = ehMac();
    const m: ModPc[] = [];
    // No Mac, Cmd faz o papel do Ctrl (Cmd+C → Ctrl+C no PC).
    if ((ev.ctrlKey || (mac && ev.metaKey)) && !altGr) m.push('ctrl');
    if (ev.altKey && !altGr) m.push('alt');
    if (ev.shiftKey) m.push('shift');
    if (ev.metaKey && !mac) m.push('win');
    return m;
  }

  private rotulo(): { rotulo?: string } {
    const j = this.janela().slice(0, MAX_ROTULO);
    return j ? { rotulo: j } : {};
  }

  /**
   * `mover` reposiciona o cursor físico do porteiro: em hover ele perderia o mouse (e o Encerrar da faixa). Só sai
   * com o botão apertado (arrastar), no máximo a cada 100 ms. Clique e roda levam a posição no próprio comando.
   */
  aoMover(ev: MouseEvent): void {
    const p = this.ponto(ev);
    if (p) this.ultimoPonto = p;
    if (!p || !this.podeControlar() || (ev.buttons & 1) === 0) return;
    const falta = MOVER_MS - (Date.now() - this.ultimoMover);
    if (falta <= 0) {
      this.ultimoMover = Date.now();
      this.enviar({ sid: this.sessao.id, tipo: 'mover', ...p });
      return;
    }
    this.moverPendente = p;
    this.timerMover ??= setTimeout(() => {
      this.timerMover = undefined;
      const q = this.moverPendente;
      this.moverPendente = null;
      if (!q || !this.podeControlar()) return;
      this.ultimoMover = Date.now();
      this.enviar({ sid: this.sessao.id, tipo: 'mover', ...q });
    }, falta);
  }

  aoClicar(ev: MouseEvent): void {
    this.telaRef.nativeElement.focus({ preventScroll: true });
    const p = this.ponto(ev);
    if (!p || !this.podeMandar()) return;
    this.ultimoPonto = p;
    this.marcar(p);
    if (!this.controle() || this.destacarProximo()) {
      if (ev.detail >= 2) return;
      this.destacarProximo.set(false);
      this.enviar({ sid: this.sessao.id, tipo: 'destacar', ...p });
      return;
    }
    this.mandarTexto();
    const mods = this.mods(ev);
    const clique: ComandoPc = {
      sid: this.sessao.id, tipo: 'clicar', ...p, botao: 'esquerdo', duplo: false, ...(mods.length ? { mods } : {}), ...this.rotulo(),
    };
    if (ev.detail === 2 && this.cliquePendente) {
      // O primeiro clique ainda esperava: os dois saem como um duplo.
      clearTimeout(this.timerClique);
      this.timerClique = undefined;
      this.cliquePendente = null;
      this.enviar({ ...clique, duplo: true });
      return;
    }
    if (ev.detail > 2) return;
    if (ev.detail === 2) {
      // O segundo clique veio depois da espera: vai simples (o Windows junta os dois se couber no tempo dele).
      this.enviar(clique);
      return;
    }
    this.mandarCliquePendente();
    this.cliquePendente = clique;
    this.timerClique = setTimeout(() => this.mandarCliquePendente(), DUPLO_MS);
  }

  private mandarCliquePendente(): void {
    clearTimeout(this.timerClique);
    this.timerClique = undefined;
    const c = this.cliquePendente;
    this.cliquePendente = null;
    if (c && this.podeControlar()) this.enviar(c);
  }

  /** Botão direito: nunca abre o menu do navegador; no modo Controlar vira clique direito no PC. */
  aoMenu(ev: MouseEvent): void {
    ev.preventDefault();
    this.botaoExtra(ev, 'direito');
  }

  /** Botão do meio (auxclick). */
  aoAux(ev: MouseEvent): void {
    if (ev.button !== 1) return;
    ev.preventDefault();
    this.botaoExtra(ev, 'meio');
  }

  /** Impede a rolagem automática do navegador pelo botão do meio. */
  aoApertar(ev: MouseEvent): void {
    if (ev.button === 1) ev.preventDefault();
  }

  private botaoExtra(ev: MouseEvent, botao: 'direito' | 'meio'): void {
    const p = this.ponto(ev);
    if (!p || !this.podeControlar() || this.destacarProximo()) return;
    this.ultimoPonto = p;
    this.mandarCliquePendente();
    this.mandarTexto();
    const mods = this.mods(ev);
    this.enviar({ sid: this.sessao.id, tipo: 'clicar', ...p, botao, duplo: false, ...(mods.length ? { mods } : {}), ...this.rotulo() });
  }

  /** Roda: somada e mandada a cada 100 ms em dentes (positivo = para baixo), no máximo 20 por vez. */
  aoRolar(ev: WheelEvent): void {
    ev.preventDefault();
    const p = this.ponto(ev);
    if (p) this.ultimoPonto = p;
    if (!this.podeControlar()) return;
    const fator = ev.deltaMode === 1 ? PX_POR_LINHA : ev.deltaMode === 2 ? PX_POR_PAGINA : 1;
    this.rolarPx += ev.deltaY * fator;
    this.timerRolar ??= setTimeout(() => this.mandarRolar(), ROLAR_MS);
  }

  private mandarRolar(): void {
    this.timerRolar = undefined;
    const dentes = Math.trunc(this.rolarPx / PX_POR_DENTE);
    const p = this.ultimoPonto;
    if (!dentes || !p || !this.podeControlar()) return;
    const delta = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, dentes));
    // Passou do teto: o excesso se perde (não vira uma fila de rolagem); senão sobra o resto para a próxima.
    this.rolarPx = delta === dentes ? this.rolarPx - dentes * PX_POR_DENTE : 0;
    this.enviar({ sid: this.sessao.id, tipo: 'rolar', ...p, delta });
  }

  private marcar(p: Ponto): void {
    this.marca.set({ ...p, n: (this.marca()?.n ?? 0) + 1 });
    clearTimeout(this.timerMarca);
    this.timerMarca = setTimeout(() => this.marca.set(null), 1500);
  }

  // ------------------------------------------------------------ teclado

  aoTeclaDescer(ev: KeyboardEvent): void {
    if (!this.podeControlar()) return;
    ev.preventDefault();
    if (ev.isComposing) return;
    if (TECLAS_MODIFICADORAS.has(ev.code)) {
      if (!ev.repeat) this.modSozinho = ev.code;
      return;
    }
    this.modSozinho = null;
    const altGr = typeof ev.getModifierState === 'function' && ev.getModifierState('AltGraph');
    const imprimivel = Array.from(ev.key ?? '').length === 1 && (altGr || (!ev.ctrlKey && !ev.altKey && !ev.metaKey));
    if (imprimivel) {
      this.guardarTexto(ev.key);
      return;
    }
    const tecla = codigoParaTecla(ev.code, ev.key);
    if (!tecla) return;
    this.mandarCliquePendente();
    this.mandarTexto();
    const mods = this.mods(ev);
    this.enviar({ sid: this.sessao.id, tipo: 'tecla', tecla, ...(mods.length ? { mods } : {}) });
  }

  aoTeclaSubir(ev: KeyboardEvent): void {
    if (!this.podeControlar()) return;
    ev.preventDefault();
    if (!TECLAS_MODIFICADORAS.has(ev.code) || this.modSozinho !== ev.code) return;
    this.modSozinho = null;
    this.mandarTexto();
    // No Mac, o Cmd sozinho é um Ctrl sozinho (não abre o menu Iniciar do PC).
    const tecla = ehMac() && ev.code.startsWith('Meta') ? ev.code.replace('Meta', 'Control') : ev.code;
    this.enviar({ sid: this.sessao.id, tipo: 'tecla', tecla });
  }

  aoSairDoFoco(): void {
    this.modSozinho = null;
    this.mandarTexto();
  }

  /** Colar e soltar arquivo no canvas: nada vai para o PC. */
  bloquear(ev: Event): void {
    ev.preventDefault();
    ev.stopPropagation();
  }

  private guardarTexto(c: string): void {
    this.bufferTexto += c;
    clearTimeout(this.timerTexto);
    this.timerTexto = undefined;
    if (this.bufferTexto.length >= MAX_TEXTO) {
      this.mandarTexto();
      return;
    }
    this.timerTexto = setTimeout(() => this.mandarTexto(), TEXTO_MS);
  }

  private mandarTexto(): void {
    clearTimeout(this.timerTexto);
    this.timerTexto = undefined;
    const texto = this.bufferTexto;
    this.bufferTexto = '';
    if (!texto || !this.podeControlar()) return;
    for (const parte of partesDoTexto(texto)) this.enviar({ sid: this.sessao.id, tipo: 'texto', texto: parte });
  }

  private enviar(c: ComandoPc): void {
    void this.socket.comandoPc(c).then((r) => {
      if (!r.ok && !this.destruido) this.aviso.set(r.erro ? `Comando não aceito: ${r.erro}` : 'Comando não aceito.');
    });
  }

  // ------------------------------------------------------------ barra

  /** Abre já em Controlar; se o servidor recusar, fica em Ver com o aviso. Só no primeiro quadro completo. */
  private ligarControleAoAbrir(): void {
    if (this.controleInicialPedido) return;
    this.controleInicialPedido = true;
    if (!this.controle()) this.definirControle(true, 'Não foi possível ligar o controle; o visor ficou em Ver.');
  }

  definirControle(ligado: boolean, erroPadrao = 'Não foi possível mudar o modo.'): void {
    if (this.mudandoControle() || this.controle() === ligado || this.terminou()) return;
    this.mudandoControle.set(true);
    this.aviso.set('');
    this.api.controle(this.sessao.id, ligado).subscribe({
      next: (s) => {
        this.mudandoControle.set(false);
        this.estado.update((e) => (e ? { ...e, controle: !!s.controle } : e));
        if (!s.controle) this.soltarControle();
      },
      error: (e) => {
        this.mudandoControle.set(false);
        this.aviso.set(erroTela(e, erroPadrao));
      },
    });
  }

  /** Controle desligado: nada pendente sai depois. */
  private soltarControle(): void {
    this.destacarProximo.set(false);
    clearTimeout(this.timerClique);
    clearTimeout(this.timerMover);
    clearTimeout(this.timerRolar);
    clearTimeout(this.timerTexto);
    this.timerClique = this.timerMover = this.timerRolar = this.timerTexto = undefined;
    this.cliquePendente = null;
    this.moverPendente = null;
    this.rolarPx = 0;
    this.bufferTexto = '';
    this.modSozinho = null;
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
    if (!this.terminou() && this.controle()) {
      this.api.controle(this.sessao.id, false).subscribe({ error: () => undefined });
    }
    this.pararTudo();
    this.fechar.emit();
  }

  // ------------------------------------------------------------ fim

  private terminar(fase: 'encerrada' | 'erro', motivo: string): void {
    this.fase.set(fase);
    this.motivo.set(motivo);
    this.pararTudo();
  }

  private pararTudo(): void {
    this.soltarControle();
    clearInterval(this.timerSinal);
    clearTimeout(this.timerMarca);
    clearTimeout(this.timerCompleto);
    clearTimeout(this.timerUsando);
    this.timerUsando = undefined;
    this.porteiroUsando.set(false);
    this.timerSinal = undefined;
    this.timerCompleto = undefined;
    this.esperandoCompleto = false;
    this.observador?.disconnect();
    this.observador = undefined;
    this.tiradores.forEach((t) => t());
    this.tiradores = [];
    this.doc.removeEventListener('visibilitychange', this.aoVisivel);
    this.doc.defaultView?.removeEventListener('resize', this.aoRedimensionar);
    if (this.naSala) {
      this.naSala = false;
      this.socket.sair(this.sessao.id);
    }
  }
}
