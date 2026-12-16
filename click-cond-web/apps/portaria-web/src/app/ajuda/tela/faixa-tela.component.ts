import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterRenderEffect, computed, inject, viewChild,
} from '@angular/core';
import { TelaSuporteService } from './tela-suporte.service';

/** Altura da faixa publicada em `--tela-faixa` no <html> (0 sem faixa): Ajuda, coluna da chamada e avisos descem. */
export const VAR_TELA_FAIXA = '--tela-faixa';
/** Altura de reserva quando o navegador ainda não mediu a faixa (uma linha: texto 13 px + botão pequeno). */
const ALTURA_FAIXA_PX = 40;

/**
 * Faixa do suporte remoto: fixa no topo, acima de tudo (z 10000: acima do interfone, z 200, e do confirmar, 9998),
 * sempre com o botão Encerrar. Montada no shell: é ela que liga o TelaSuporteService, então um console sem a faixa
 * nunca se anuncia e nunca grava. A gravação confere no DOM `[data-tela-faixa][data-sid][data-status="ativa"]`
 * antes de começar e a cada lote. Texto só por interpolação.
 *
 * Encaixe: a área da faixa vai do canto esquerdo até a borda das colunas da direita (chamada do interfone e Ajuda,
 * em coluna ou sobreposta), então a faixa centraliza no conteúdo e não tampa nenhuma delas. A área não recebe
 * clique (só a faixa). A altura sai em `--tela-faixa`, que Ajuda, coluna da chamada e avisos do interfone somam ao
 * `top` para nada ficar por baixo (no celular, o ✕ da Ajuda tela cheia).
 *
 * Um único elemento enquanto há sessão (o @if só recria ao sumir/voltar): trocar "vendo"/"controlando" não tira a
 * faixa da tela.
 */
@Component({
  selector: 'app-faixa-tela',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (tela.sessao(); as s) {
      <div
        data-teste="faixa-tela-area"
        class="fixed top-0 left-0 z-[10000] flex justify-center pointer-events-none"
        style="right: calc(var(--chamada-coluna, 0px) + var(--ajuda-coluna, 0px) + var(--ajuda-sobreposta, 0px))"
      >
        <div
          #faixa
          data-tela-faixa
          data-teste="faixa-tela"
          [attr.data-sid]="s.sid"
          [attr.data-status]="s.status"
          role="status"
          aria-live="polite"
          class="pointer-events-auto flex items-center gap-3 min-w-0 max-w-[calc(100%-16px)] rounded-b-xl border border-t-0 px-3 py-1.5 shadow-lg bg-[var(--bg-200)] text-[var(--ink)]"
          [class.border-[var(--brand)]]="s.status === 'ativa'"
          [class.border-[var(--line-100)]]="s.status !== 'ativa'"
        >
          <span
            aria-hidden="true"
            class="shrink-0 w-2 h-2 rounded-full"
            [class.bg-red-500]="s.status === 'ativa'"
            [class.animate-pulse]="s.status === 'ativa'"
            [class.bg-[var(--ink-muted)]]="s.status !== 'ativa'"
          ></span>
          <span class="text-[13px] font-medium truncate" data-teste="faixa-tela-texto">{{ texto() }}</span>
          <button type="button" class="ps-btn ps-btn-sm shrink-0" data-teste="faixa-tela-encerrar" (click)="tela.encerrar()">Encerrar</button>
        </div>
      </div>
    }
  `,
})
export class FaixaTelaComponent {
  protected readonly tela = inject(TelaSuporteService);
  private readonly faixa = viewChild<ElementRef<HTMLElement>>('faixa');

  protected readonly texto = computed(() => {
    const s = this.tela.sessao();
    if (!s) return '';
    if (s.status !== 'ativa') return 'Aguardando o suporte da Prestare…';
    const quem = s.operadora ? `Suporte da Prestare (${s.operadora})` : 'Suporte da Prestare';
    return `${quem} está ${s.controle ? 'controlando' : 'vendo'} esta tela`;
  });

  constructor() {
    this.tela.ligar();
    // Depois de desenhar (ou trocar o status): publica a altura e a gravação que espera a faixa confere o DOM na hora.
    afterRenderEffect(() => {
      const s = this.tela.sessao();
      const el = this.faixa()?.nativeElement;
      const altura = s && el ? el.offsetHeight || ALTURA_FAIXA_PX : 0;
      document.documentElement.style.setProperty(VAR_TELA_FAIXA, `${altura}px`);
      this.tela.faixaDesenhada();
    });
    inject(DestroyRef).onDestroy(() => {
      document.documentElement.style.removeProperty(VAR_TELA_FAIXA);
      this.tela.desligar();
    });
  }
}
