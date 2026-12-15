import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AjudaService } from './ajuda.service';

/** Painel de chat do suporte: 360 px à direita no desktop, tela cheia abaixo de 900 px. Texto sempre por interpolação. */
@Component({
  selector: 'app-ajuda-painel',
  standalone: true,
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside
      data-teste="ajuda-painel"
      role="dialog"
      aria-label="Ajuda — Suporte Prestare"
      class="fixed z-[190] flex flex-col bg-[var(--bg-100)] border-l border-[var(--line-100)] inset-0 min-[900px]:inset-auto min-[900px]:top-0 min-[900px]:w-[360px]"
      style="right: var(--chamada-coluna, 0px); bottom: var(--chamada-faixa, 0px)"
    >
      <header class="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--line-100)]">
        <h2 class="text-[15px] font-semibold text-[var(--ink)] m-0">Ajuda — Suporte Prestare</h2>
        <button type="button" class="ps-ibtn" data-teste="ajuda-fechar" aria-label="Fechar ajuda" (click)="ajuda.fechar()">
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </header>

      <div #lista class="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-2" data-teste="ajuda-mensagens">
        @if (!ajuda.mensagens().length) {
          <p class="text-[13px] text-[var(--ink-muted)] m-0">Descreva o problema e o suporte da Prestare responde aqui.</p>
        }
        @for (m of ajuda.mensagens(); track m.id) {
          <div class="flex flex-col max-w-[85%]" [class.self-end]="deMim(m.autor_tipo)" [class.items-end]="deMim(m.autor_tipo)">
            <div
              class="rounded-lg px-3 py-2 text-[13px] whitespace-pre-wrap break-words text-[var(--ink)]"
              [class.bg-[var(--bg-300)]]="deMim(m.autor_tipo)"
              [class.bg-[var(--bg-200)]]="!deMim(m.autor_tipo)"
              data-teste="ajuda-mensagem"
            >{{ m.texto }}</div>
            <span class="text-[11px] text-[var(--ink-subtle)] mt-0.5">
              {{ deMim(m.autor_tipo) ? 'Você' : m.autor_tipo === 'sistema' ? 'Prestare' : m.autor_nome }} · {{ m.criada_em | date: 'HH:mm' }}
            </span>
          </div>
        }
        @if (ajuda.conversa() && aguardandoResposta()) {
          <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-enviada">
            Mensagem enviada — o suporte da Prestare vai responder aqui
          </p>
        }
        @if (ajuda.encerrada()) {
          <p class="text-[12px] font-semibold text-[var(--ink-muted)] m-0" data-teste="ajuda-encerrada">Atendimento encerrado</p>
        }
      </div>

      @if (ajuda.erro(); as erro) {
        <p class="px-4 py-2 text-[12px] text-red-400 m-0" role="alert" data-teste="ajuda-erro">{{ erro }}</p>
      }

      <form class="flex gap-2 p-3 border-t border-[var(--line-100)]" (submit)="enviar($event)">
        <textarea
          data-teste="ajuda-texto"
          class="flex-1 resize-none rounded-lg border border-[var(--line-100)] bg-[var(--bg-200)] text-[var(--ink)] text-[13px] px-3 py-2"
          rows="2"
          maxlength="2000"
          placeholder="Descreva o problema…"
          [value]="texto()"
          (input)="texto.set($any($event.target).value)"
          (keydown.enter)="enter($event)"
        ></textarea>
        <button type="submit" class="ps-btn self-end" data-teste="ajuda-enviar" [disabled]="ajuda.enviando() || !texto().trim()">Enviar</button>
      </form>
    </aside>
  `,
})
export class AjudaPainelComponent {
  protected readonly ajuda = inject(AjudaService);
  protected readonly texto = signal('');
  private readonly lista = viewChild<ElementRef<HTMLElement>>('lista');

  constructor() {
    // Rola para a última mensagem sempre que a lista muda.
    effect(() => {
      this.ajuda.mensagens();
      const el = this.lista()?.nativeElement;
      if (el) queueMicrotask(() => (el.scrollTop = el.scrollHeight));
    });
  }

  /** O aviso só vale enquanto a última mensagem é nossa (ninguém do suporte respondeu depois). */
  protected aguardandoResposta(): boolean {
    const ms = this.ajuda.mensagens();
    return ms.length > 0 && this.deMim(ms[ms.length - 1].autor_tipo);
  }

  protected deMim(autor: string): boolean {
    return autor === 'porteiro' || autor === 'sindico';
  }

  protected enter(e: Event): void {
    const ev = e as KeyboardEvent;
    if (ev.shiftKey) return;
    ev.preventDefault();
    void this.enviar();
  }

  protected async enviar(e?: Event): Promise<void> {
    e?.preventDefault();
    if (await this.ajuda.enviar(this.texto())) this.texto.set('');
  }
}
