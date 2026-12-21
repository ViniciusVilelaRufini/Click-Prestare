import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, output } from '@angular/core';
import { DOCUMENT } from '@angular/common';

/**
 * Diálogo modal acessível: leva o foco para dentro ao abrir, fecha no Esc e
 * devolve o foco a quem abriu (se ainda estiver na página).
 */
@Directive({
  selector: '[appFocoModal]',
  standalone: true,
  host: {
    role: 'dialog',
    'aria-modal': 'true',
    tabindex: '-1',
    class: 'outline-none',
    '(keydown.escape)': 'aoEsc($event)',
  },
})
export class FocoModalDirective implements AfterViewInit, OnDestroy {
  readonly fechar = output<void>();
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  private doc = inject(DOCUMENT);
  private quemAbriu = this.doc.activeElement as HTMLElement | null;

  /** Esc fecha só este diálogo: marca como tratado para o guia e outros ouvintes do documento. */
  aoEsc(ev: Event) {
    ev.preventDefault();
    this.fechar.emit();
  }

  ngAfterViewInit() {
    this.el.nativeElement.focus();
  }

  ngOnDestroy() {
    const a = this.quemAbriu;
    if (a && a !== this.doc.body && a.isConnected) a.focus();
  }
}
