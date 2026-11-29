import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { haQuanto } from './central-fila.component';
import { CentralStore } from './central.store';

/**
 * "Com a portaria virtual agora": chamadas em conversa com a IA, de todos os condomínios (acima da fila). Só
 * leitura: nesta entrega o operador acompanha e não assume a chamada. Some quando não há nenhuma.
 */
@Component({
  selector: 'app-central-com-ia',
  standalone: true,
  host: { class: 'block' },
  template: `
    @if (store.comIa().length) {
      <section class="ps-panel" aria-labelledby="titulo-com-ia-central" aria-live="polite">
        <div class="ps-panel-head">
          <h2 id="titulo-com-ia-central" class="ps-h2 flex items-center gap-2">
            <span class="ps-dot ps-dot-ink ps-dot-pulse"></span>
            Com a portaria virtual agora
          </h2>
          <span class="ps-cap tabular-nums" data-teste="total-com-ia">{{ store.comIa().length }}</span>
        </div>
        <ul class="max-h-[30vh] overflow-y-auto">
          @for (c of store.comIa(); track c.id) {
            <li class="flex items-start gap-3 px-4 py-3 border-b border-[var(--line-100)] last:border-b-0"
              [attr.aria-label]="'Na portaria virtual: ' + c.condominio">
              <div class="min-w-0 flex-1">
                <p class="ps-label truncate">{{ c.condominio }}</p>
                <p class="text-sm font-medium mt-1 truncate">{{ c.unidade || 'Portaria' }}</p>
                @if (c.portao) {
                  <p class="ps-cap mt-0.5 truncate">{{ c.portao }}</p>
                }
              </div>
              <span class="ps-cap tabular-nums shrink-0" data-teste="ha-quanto">{{ ha(c.ia_iniciada_em) }}</span>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class CentralComIaComponent implements OnInit, OnDestroy {
  readonly store = inject(CentralStore);
  private readonly agora = signal(Date.now());
  private relogio: ReturnType<typeof setInterval> | null = null;

  ha(iso: string): string {
    return haQuanto(iso, this.agora());
  }

  ngOnInit(): void {
    this.relogio = setInterval(() => this.agora.set(Date.now()), 5_000);
  }

  ngOnDestroy(): void {
    if (this.relogio) clearInterval(this.relogio);
  }
}
