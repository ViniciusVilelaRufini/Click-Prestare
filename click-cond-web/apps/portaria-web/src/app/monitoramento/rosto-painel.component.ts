import { DatePipe } from '@angular/common';
import { AfterViewInit, Component, ElementRef, OnDestroy, input, output, viewChild } from '@angular/core';
import { Rastro } from './rastros';
import { FonteDeQuadro, medidasDaFonte } from './recorte-rosto';

/** Rosto guardado na memória da tela, para quando a pessoa vira de costas ou sai. Nunca é gravado. */
export interface Momento {
  imagem: HTMLCanvasElement;
  quando: Date;
  nota: number;
}

const INTERVALO_MS = 66;
/** Largura mostrada, em larguras do rosto. */
const ABERTURA = 2.8;

/** A pessoa escolhida em destaque: a câmera que a vê melhor, com zoom que acompanha o rosto. */
@Component({
  selector: 'app-rosto-painel',
  standalone: true,
  imports: [DatePipe],
  host: { '(document:keydown.escape)': 'fechar.emit()' },
  template: `
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70" (click)="fechar.emit()">
      <section #janela class="ps-panel w-full max-w-[640px] max-h-full overflow-y-auto" role="dialog" aria-modal="true" [attr.aria-label]="'Rosto em destaque: ' + titulo()" tabindex="-1" (click)="$event.stopPropagation()" (keydown.tab)="prender($event)">
        <div class="ps-panel-head">
          <div class="min-w-0">
            <h2 class="ps-h2 truncate" data-teste="rosto-titulo">{{ titulo() }}</h2>
            <p class="ps-cap">{{ camera() }}</p>
          </div>
          <button #voltar type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="fechar.emit()">Voltar</button>
        </div>
        <div class="relative aspect-square max-h-[70vh] w-full bg-black overflow-hidden">
          <canvas #tela width="640" height="640" class="absolute inset-0 w-full h-full object-contain"></canvas>
        </div>
        <p class="px-5 py-3 text-sm text-[var(--ink-muted)]" role="status" data-teste="rosto-situacao">
          @if (rastro()?.rosto) {
            Ao vivo
          } @else if (momento(); as m) {
            {{ rastro() ? 'Rosto não visível agora' : 'Saiu das câmeras' }}. Melhor imagem, das {{ m.quando | date: 'HH:mm:ss' : '-0300' }}. Não fica gravada.
          } @else {
            Rosto não visível agora. Assim que aparecer, a imagem se aproxima dele.
          }
        </p>
      </section>
    </div>
  `,
})
export class RostoPainelComponent implements AfterViewInit, OnDestroy {
  readonly titulo = input.required<string>();
  readonly camera = input.required<string>();
  /** null = a pessoa já saiu. */
  readonly rastro = input.required<Rastro | null>();
  readonly fonte = input.required<FonteDeQuadro | null>();
  readonly momento = input.required<Momento | null>();
  readonly fechar = output<void>();

  private readonly tela = viewChild.required<ElementRef<HTMLCanvasElement>>('tela');
  private readonly voltar = viewChild.required<ElementRef<HTMLButtonElement>>('voltar');
  private readonly antes = document.activeElement as HTMLElement | null;
  private pedido = 0;
  private ultimo = 0;
  private corte: { de: FonteDeQuadro; x: number; y: number; l: number } | null = null;

  ngAfterViewInit(): void {
    this.voltar().nativeElement.focus();
    this.pedido = requestAnimationFrame(this.quadro);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.pedido);
    this.antes?.focus?.();
  }

  /** Só há um botão: o Tab não sai do painel. */
  prender(e: Event): void {
    e.preventDefault();
    this.voltar().nativeElement.focus();
  }

  private readonly quadro = (agora: number): void => {
    this.pedido = requestAnimationFrame(this.quadro);
    if (agora - this.ultimo < INTERVALO_MS) return;
    const dt = Math.min(0.5, (agora - this.ultimo) / 1000);
    this.ultimo = agora;
    const c = this.tela().nativeElement;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = 'high';
    const [r, fonte, m] = [this.rastro(), this.fonte(), this.momento()];
    if (fonte && r && (r.rosto || !m)) this.aoVivo(ctx, fonte, r, dt);
    else if (m) {
      this.corte = null;
      const k = Math.min(c.width / m.imagem.width, c.height / m.imagem.height);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(m.imagem, (c.width - m.imagem.width * k) / 2, (c.height - m.imagem.height * k) / 2, m.imagem.width * k, m.imagem.height * k);
    }
  };

  private aoVivo(ctx: CanvasRenderingContext2D, fonte: FonteDeQuadro, r: Rastro, dt: number): void {
    const { w, h } = medidasDaFonte(fonte);
    if (!w || !h) return;
    const l = Math.min(w, h, Math.max(60, r.cabeca.larg * w * ABERTURA));
    const alvo = { x: r.cabeca.x * w, y: r.cabeca.y * h, l };
    const k = Math.min(1, dt * 5);
    const a = this.corte?.de === fonte ? this.corte : { de: fonte, ...alvo };
    this.corte = { de: fonte, x: a.x + (alvo.x - a.x) * k, y: a.y + (alvo.y - a.y) * k, l: a.l + (alvo.l - a.l) * k };
    const lado = this.corte.l;
    const x = Math.min(w - lado, Math.max(0, this.corte.x - lado / 2));
    const y = Math.min(h - lado, Math.max(0, this.corte.y - lado / 2));
    ctx.drawImage(fonte, x, y, lado, lado, 0, 0, ctx.canvas.width, ctx.canvas.height);
  }
}
