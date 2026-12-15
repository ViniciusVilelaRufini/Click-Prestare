import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AjudaService, MensagemSuporte, roteiroDaMensagem } from './ajuda.service';
import { RoteiroGuia, roteiroGuiaPorId } from './guia/roteiros';

/** Tempo máximo do aviso "Assistente está digitando…" depois da mensagem do porteiro. */
export const DIGITANDO_MAX_MS = 25_000;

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
          @if (m.autor_tipo === 'ia') {
            <div class="flex flex-col max-w-[85%] items-start" data-teste="ajuda-mensagem-ia">
              <div
                class="rounded-lg px-3 py-2 text-[13px] whitespace-pre-wrap break-words text-[var(--ink)] border border-[var(--brand)]"
                style="background: color-mix(in srgb, var(--brand) 10%, transparent)"
                data-teste="ajuda-mensagem"
              >{{ m.texto }}</div>
              @if (roteiroDe(m); as r) {
                <button
                  type="button"
                  class="ps-btn ps-btn-sm mt-1.5"
                  data-teste="ajuda-guia-comecar"
                  [attr.aria-label]="'Começar o passo a passo: ' + r.titulo"
                  (click)="ajuda.comecarGuia(m)"
                >Começar o passo a passo</button>
              }
              <span class="text-[11px] text-[var(--ink-subtle)] mt-0.5">Assistente Prestare (IA) · {{ m.criada_em | date: 'HH:mm' }}</span>
            </div>
          } @else {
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
        }
        @if (digitando()) {
          <p class="text-[12px] italic text-[var(--ink-muted)] m-0" data-teste="ajuda-digitando" aria-live="polite">Assistente está digitando…</p>
        } @else if (ajuda.conversa() && aguardandoResposta()) {
          <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-enviada">
            Mensagem enviada — o suporte da Prestare vai responder aqui
          </p>
        }
        @if (ajuda.encerrada()) {
          <p class="text-[12px] font-semibold text-[var(--ink-muted)] m-0" data-teste="ajuda-encerrada">Atendimento encerrado</p>
        }
      </div>

      @if (ajuda.iaAtiva()) {
        <div class="flex items-center justify-between gap-2 px-4 py-2 border-t border-[var(--line-100)]">
          <span class="text-[12px] text-[var(--ink-muted)]">Quem responde agora é o Assistente Prestare (IA).</span>
          <button
            type="button"
            class="ps-btn ps-btn-sec ps-btn-sm shrink-0"
            data-teste="ajuda-atendente"
            [disabled]="ajuda.chamandoAtendente()"
            (click)="ajuda.chamarAtendente()"
          >Falar com atendente</button>
        </div>
      } @else if (ajuda.conversa()?.pediu_atendente_em && ajuda.conversa()?.status === 'aberta') {
        <p class="px-4 py-2 text-[12px] text-[var(--ink-muted)] border-t border-[var(--line-100)] m-0" data-teste="ajuda-atendente-chamado">
          Um atendente da Prestare foi chamado
        </p>
      }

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
  /** "Assistente está digitando…": a última mensagem é do porteiro, a IA atende e ainda não passou DIGITANDO_MAX_MS. */
  protected readonly digitando = signal(false);
  private readonly lista = viewChild<ElementRef<HTMLElement>>('lista');
  /** Prazo do aviso por id de mensagem: recarregar a lista não reinicia a contagem. */
  private prazoDigitando: { id: number; ate: number } | null = null;

  constructor() {
    // Rola para a última mensagem sempre que a lista muda.
    effect(() => {
      this.ajuda.mensagens();
      this.digitando();
      const el = this.lista()?.nativeElement;
      if (el) queueMicrotask(() => (el.scrollTop = el.scrollHeight));
    });

    effect((limpar) => {
      const ultima = this.ajuda.mensagens().at(-1);
      const espera = !!ultima && this.deMim(ultima.autor_tipo) && this.ajuda.iaAtiva();
      untracked(() => {
        if (!espera || !ultima) {
          this.digitando.set(false);
          return;
        }
        if (this.prazoDigitando?.id !== ultima.id) this.prazoDigitando = { id: ultima.id, ate: Date.now() + DIGITANDO_MAX_MS };
        const resta = this.prazoDigitando.ate - Date.now();
        this.digitando.set(resta > 0);
        if (resta <= 0) return;
        const t = setTimeout(() => this.digitando.set(false), resta);
        limpar(() => clearTimeout(t));
      });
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

  /** Roteiro do console de uma mensagem `guia` (id que o console não conhece → sem botão). */
  protected roteiroDe(m: MensagemSuporte): RoteiroGuia | null {
    return roteiroGuiaPorId(roteiroDaMensagem(m));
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
