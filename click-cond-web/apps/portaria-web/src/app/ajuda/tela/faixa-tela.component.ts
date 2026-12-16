import { ChangeDetectionStrategy, Component, DestroyRef, afterRenderEffect, computed, inject } from '@angular/core';
import { TelaSuporteService } from './tela-suporte.service';

/**
 * Faixa do suporte remoto: fixa no topo, acima de tudo (z 10000: acima do interfone, z 200, e do confirmar, 9998),
 * sempre com o botão Encerrar. Montada no shell: é ela que liga o TelaSuporteService, então um console sem a faixa
 * nunca se anuncia e nunca grava. A gravação confere no DOM `[data-tela-faixa][data-sid][data-status="ativa"]`
 * antes de começar e a cada lote. Texto só por interpolação.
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
        data-tela-faixa
        data-teste="faixa-tela"
        [attr.data-sid]="s.sid"
        [attr.data-status]="s.status"
        role="status"
        aria-live="polite"
        class="fixed top-0 left-1/2 -translate-x-1/2 z-[10000] flex items-center gap-3 max-w-[calc(100vw-16px)] rounded-b-xl border border-t-0 px-3 py-1.5 shadow-lg bg-[var(--bg-200)] text-[var(--ink)]"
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
    }
  `,
})
export class FaixaTelaComponent {
  protected readonly tela = inject(TelaSuporteService);

  protected readonly texto = computed(() => {
    const s = this.tela.sessao();
    if (!s) return '';
    if (s.status !== 'ativa') return 'Aguardando o suporte da Prestare…';
    const quem = s.operadora ? `Suporte da Prestare (${s.operadora})` : 'Suporte da Prestare';
    return `${quem} está ${s.controle ? 'controlando' : 'vendo'} esta tela`;
  });

  constructor() {
    this.tela.ligar();
    // Depois de desenhar (ou trocar o status): a gravação que espera a faixa confere o DOM na hora.
    afterRenderEffect(() => {
      this.tela.sessao();
      this.tela.faixaDesenhada();
    });
    inject(DestroyRef).onDestroy(() => this.tela.desligar());
  }
}
