import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { GuiaService } from './guia.service';

/** Pausa depois da última digitação antes de avançar um passo "preencher" (o porteiro ainda pode estar digitando). */
export const PREENCHER_MS = 800;
/** Intervalo em que a âncora é procurada de novo (gaveta abrindo, @if renderizando, rolagem). */
export const PROCURA_MS = 250;
/** Consultas seguidas sem a âncora antes de mostrar "não encontrei" e de tentar pular para um passo adiante. */
export const FALTAS_PARA_SUMIR = 3;

interface Retangulo {
  top: number;
  left: number;
  width: number;
  height: number;
}

const seletor = (ancora: string) => `[data-guia="${ancora}"]`;

function visivel(r: DOMRect | Retangulo, w: number, h: number): boolean {
  return r.width > 0 && r.height > 0 && r.top + r.height > 0 && r.left + r.width > 0 && r.top < h && r.left < w;
}

function preenchido(el: Element): boolean {
  if (el instanceof HTMLSelectElement) return el.selectedIndex > 0;
  const v = (el as HTMLInputElement).value;
  return typeof v === 'string' && v.trim() !== '';
}

/**
 * Overlay do tutorial em tempo real: destaca a âncora do passo (contorno + escurecimento em volta) e mostra o balão.
 *
 * - O escurecimento é a sombra de um quadro com `pointer-events: none`: nada na tela fica bloqueado (o elemento
 *   destacado, o portão, o interfone). Só o balão recebe cliques.
 * - Camadas: z-180/181 — acima das gavetas e modais (≤ 100) e dos avisos (140/150); abaixo do painel da Ajuda (190)
 *   e do interfone (200).
 * - O guia nunca clica nem salva pelo porteiro: só observa o clique, a digitação e a troca de tela.
 * - Texto sempre por interpolação.
 */
@Component({
  selector: 'app-guia-overlay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (guia.passo(); as p) {
      @if (rect(); as r) {
        <div
          data-teste="guia-destaque"
          aria-hidden="true"
          class="fixed pointer-events-none z-[180] rounded-md"
          [class.animate-pulse]="piscando()"
          style="box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.45); outline: 3px solid var(--brand); transition: top .15s, left .15s, width .15s, height .15s"
          [style.top.px]="r.top - 6"
          [style.left.px]="r.left - 6"
          [style.width.px]="r.width + 12"
          [style.height.px]="r.height + 12"
        ></div>
      }
      <div
        data-teste="guia-balao"
        role="dialog"
        aria-label="Passo a passo da Ajuda"
        class="fixed z-[181] pointer-events-auto flex flex-col gap-2 p-3.5 rounded-lg shadow-2xl border border-[var(--brand)] bg-[var(--bg-100)] text-[var(--ink)]"
        [style.top.px]="posicao().top"
        [style.left.px]="posicao().left"
        [style.width.px]="posicao().largura"
        [style.right]="posicao().top === null ? 'calc(1rem + var(--chamada-coluna, 0px))' : null"
        [style.bottom]="posicao().top === null ? 'calc(4.5rem + var(--chamada-faixa, 0px))' : null"
      >
        <div class="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
          <span class="truncate">{{ guia.roteiro()?.titulo }}</span>
          <span class="shrink-0" data-teste="guia-progresso">Passo {{ guia.indice() + 1 }} de {{ guia.total() }}</span>
        </div>
        <p class="m-0 text-[14px] leading-snug" data-teste="guia-texto" aria-live="polite">{{ p.texto }}</p>
        @if (sumiu()) {
          <p class="m-0 text-[12px] text-[var(--ink-muted)]" data-teste="guia-sumiu">Não encontrei este item nesta tela.</p>
        }
        @if (guia.aviso(); as a) {
          <p class="m-0 text-[12px] font-semibold text-[var(--brand)]" data-teste="guia-aviso">{{ a }}</p>
        }
        <div class="flex flex-wrap items-center gap-1.5 pt-1">
          @if (p.espera === 'nada') {
            <button type="button" class="ps-btn ps-btn-sm" data-teste="guia-concluir" (click)="guia.parar()">Concluir</button>
          }
          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-teste="guia-nao-achei" (click)="naoAchei()">Não achei</button>
          @if (p.espera !== 'nada') {
            <button type="button" class="ps-btn ps-btn-ghost ps-btn-sm" data-teste="guia-pular" (click)="guia.avancar()">Pular passo</button>
          }
          <button type="button" class="ps-btn ps-btn-ghost ps-btn-sm ml-auto" data-teste="guia-parar" (click)="guia.parar()">Parar</button>
        </div>
      </div>
    }
  `,
})
export class GuiaOverlayComponent {
  protected readonly guia = inject(GuiaService);
  private readonly doc = inject(DOCUMENT);

  protected readonly rect = signal<Retangulo | null>(null);
  protected readonly sumiu = signal(false);
  protected readonly piscando = signal(false);

  protected readonly posicao = computed(() => {
    const r = this.rect();
    const W = this.doc.defaultView?.innerWidth ?? 1024;
    const H = this.doc.defaultView?.innerHeight ?? 768;
    const largura = Math.min(340, W - 32);
    if (!r) return { top: null as number | null, left: null as number | null, largura };
    const ALTURA = 190;
    const left = Math.max(16, Math.min(r.left, W - largura - 16));
    const abaixo = r.top + r.height + 14;
    const acima = r.top - 14 - ALTURA;
    const top = abaixo + ALTURA <= H ? abaixo : acima >= 16 ? acima : Math.max(16, H - ALTURA - 16);
    return { top, left, largura };
  });

  private faltas = 0;
  private rolou = false;
  private timerPreencher: ReturnType<typeof setTimeout> | null = null;
  private timerPiscar: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const aoClicar = (ev: Event) => this.aoClicar(ev);
    const aoDigitar = (ev: Event) => this.aoDigitar(ev);
    const aoMover = () => this.guia.ativo() && this.atualizar();
    const win = this.doc.defaultView;
    this.doc.addEventListener('click', aoClicar, true);
    this.doc.addEventListener('input', aoDigitar, true);
    this.doc.addEventListener('change', aoDigitar, true);
    win?.addEventListener('resize', aoMover);
    win?.addEventListener('scroll', aoMover, true);

    // A cada passo: procura a âncora agora e a cada PROCURA_MS (a tela muda sem avisar o guia).
    effect((limpar) => {
      const ativo = this.guia.ativo();
      this.guia.geracao();
      untracked(() => {
        this.faltas = 0;
        this.rolou = false;
        this.sumiu.set(false);
        this.rect.set(null);
        this.cancelarPreencher();
      });
      if (!ativo) return;
      untracked(() => this.atualizar());
      const t = setInterval(() => this.atualizar(), PROCURA_MS);
      limpar(() => clearInterval(t));
    });

    inject(DestroyRef).onDestroy(() => {
      this.doc.removeEventListener('click', aoClicar, true);
      this.doc.removeEventListener('input', aoDigitar, true);
      this.doc.removeEventListener('change', aoDigitar, true);
      win?.removeEventListener('resize', aoMover);
      win?.removeEventListener('scroll', aoMover, true);
      this.cancelarPreencher();
      if (this.timerPiscar) clearTimeout(this.timerPiscar);
    });
  }

  /** O elemento da âncora (o primeiro visível; sem nenhum visível, o primeiro) e se está visível. */
  private achar(ancora: string): { el: HTMLElement | null; visivel: boolean } {
    const W = this.doc.defaultView?.innerWidth ?? 0;
    const H = this.doc.defaultView?.innerHeight ?? 0;
    const els = Array.from(this.doc.querySelectorAll<HTMLElement>(seletor(ancora)));
    for (const el of els) if (visivel(el.getBoundingClientRect(), W, H)) return { el, visivel: true };
    return { el: els[0] ?? null, visivel: false };
  }

  private existe = (ancora: string) => !!this.doc.querySelector(seletor(ancora));

  private atualizar(): void {
    const p = this.guia.passo();
    if (!p) return;
    const { el, visivel: ok } = this.achar(p.ancora);
    if (el) {
      this.faltas = 0;
      this.sumiu.set(false);
      if (!this.rolou && !ok) {
        this.rolou = true;
        el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      }
      const r = el.getBoundingClientRect();
      const atual = this.rect();
      if (!ok) {
        if (atual) this.rect.set(null);
      } else if (!atual || atual.top !== r.top || atual.left !== r.left || atual.width !== r.width || atual.height !== r.height) {
        this.rect.set({ top: r.top, left: r.left, width: r.width, height: r.height });
      }
      return;
    }
    if (this.rect()) this.rect.set(null);
    this.faltas++;
    if (this.faltas < FALTAS_PARA_SUMIR) return;
    // O porteiro andou mais rápido que o guia (ex.: Enter no PIN já mostrou o resultado): pula para o passo que está na tela.
    const r = this.guia.roteiro();
    const i = this.guia.indice();
    if (r) {
      for (let j = i + 1; j <= Math.min(i + 2, r.passos.length - 1); j++) {
        if (r.passos[j].espera !== 'rota' && this.existe(r.passos[j].ancora)) {
          this.guia.irPara(j);
          return;
        }
      }
    }
    this.sumiu.set(true);
  }

  private aoClicar(ev: Event): void {
    const p = this.guia.passo();
    const alvo = ev.target as Element | null;
    if (!p || !alvo || typeof alvo.closest !== 'function' || !alvo.closest(seletor(p.ancora))) return;
    if (p.espera === 'clique') this.guia.avancar();
    // Último passo: o próprio porteiro clicou em salvar/confirmar — o guia termina.
    else if (p.espera === 'nada') this.guia.parar();
  }

  private aoDigitar(ev: Event): void {
    const p = this.guia.passo();
    const alvo = ev.target as Element | null;
    if (!p || p.espera !== 'preencher' || !alvo || typeof alvo.closest !== 'function' || !alvo.closest(seletor(p.ancora))) return;
    this.cancelarPreencher();
    if (!preenchido(alvo)) return;
    const g = this.guia.geracao();
    this.timerPreencher = setTimeout(() => {
      this.timerPreencher = null;
      if (this.guia.geracao() === g) this.guia.avancar();
    }, PREENCHER_MS);
  }

  private cancelarPreencher(): void {
    if (this.timerPreencher) clearTimeout(this.timerPreencher);
    this.timerPreencher = null;
  }

  protected naoAchei(): void {
    const p = this.guia.passo();
    if (!p) return;
    const { el, visivel: ok } = this.achar(p.ancora);
    if (el && ok) {
      el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      this.guia.aviso.set('Está destacado na tela.');
      this.piscando.set(true);
      if (this.timerPiscar) clearTimeout(this.timerPiscar);
      this.timerPiscar = setTimeout(() => this.piscando.set(false), 1500);
      return;
    }
    this.guia.naoAchei(this.existe);
  }
}
