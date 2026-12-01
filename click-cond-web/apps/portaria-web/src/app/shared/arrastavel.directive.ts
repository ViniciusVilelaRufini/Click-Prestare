import { Directive, ElementRef, HostListener, inject } from '@angular/core';

/**
 * Modal que o usuário arrasta pela alça (pedido do dono 01/12: mover a câmera de captura para outro ponto
 * da tela, sem tampar o formulário).
 *
 * Uso:
 *   <div class="ps-modal on" psArrastavel>
 *     <div data-arrastar>título + botão fechar</div>   <- alça
 *     ...
 *   </div>
 *
 * - Só a alça (`[data-arrastar]`) começa o arrasto; botões, links e campos dentro dela não.
 * - O deslocamento vai na propriedade CSS `translate`, que se soma ao `transform` do `.ps-modal`
 *   (centralização e animação de entrada continuam iguais).
 * - Preso à janela: o topo (onde fica a alça) nunca sai por cima nem por baixo e sempre sobram
 *   48 px do modal visíveis dos lados.
 * - Nada de estado do Angular: escreve direto no estilo (console sem zone.js não precisa de
 *   detecção de mudança). Fechar e abrir de novo recria o elemento, que volta ao centro.
 */
@Directive({
  selector: '[psArrastavel]',
  standalone: true,
})
export class ArrastavelDirective {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private x = 0;
  private y = 0;
  private inicio: { px: number; py: number; x: number; y: number; id: number | undefined } | null = null;
  private static readonly VISIVEL = 48;

  @HostListener('pointerdown', ['$event'])
  aoApertar(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    const alvo = ev.target as HTMLElement | null;
    if (!alvo?.closest?.('[data-arrastar]')) return;
    if (alvo.closest('button, a, input, select, textarea, video, label')) return;
    this.inicio = { px: ev.clientX, py: ev.clientY, x: this.x, y: this.y, id: ev.pointerId };
    if (ev.pointerId != null) this.el.setPointerCapture?.(ev.pointerId);
    ev.preventDefault();
  }

  @HostListener('pointermove', ['$event'])
  aoMover(ev: PointerEvent): void {
    const i = this.inicio;
    if (!i || ev.pointerId !== i.id) return;
    const r = this.el.getBoundingClientRect();
    // Posição sem o nosso deslocamento (o rect já inclui o translate atual).
    const baseEsq = r.left - this.x;
    const baseTopo = r.top - this.y;
    const v = ArrastavelDirective.VISIVEL;
    const x = Math.min(Math.max(i.x + ev.clientX - i.px, v - baseEsq - r.width), window.innerWidth - v - baseEsq);
    const y = Math.min(Math.max(i.y + ev.clientY - i.py, -baseTopo), window.innerHeight - v - baseTopo);
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.el.style.translate = `${this.x}px ${this.y}px`;
  }

  @HostListener('pointerup', ['$event'])
  @HostListener('pointercancel', ['$event'])
  aoSoltar(ev: PointerEvent): void {
    if (!this.inicio || ev.pointerId !== this.inicio.id) return;
    if (ev.pointerId != null) this.el.releasePointerCapture?.(ev.pointerId);
    this.inicio = null;
  }
}
