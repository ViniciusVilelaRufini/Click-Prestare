import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { AjudaPorteiroService, ResumoVisitante } from './ajuda-porteiro.service';

/** Histórico em uma frase no topo da ficha do visitante. Sem resposta, não ocupa espaço. */
@Component({
  selector: 'app-resumo-visitante',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (resumo(); as r) {
      <section class="ps-pessoa-kpi" style="--tom: var(--brand)" aria-label="Resumo do visitante" data-teste="resumo-visitante">
        <div class="ps-label mb-1.5">Resumo</div>
        <p class="text-sm leading-relaxed" style="color: var(--ink)">{{ r.texto }}</p>
      </section>
    }
  `,
})
export class ResumoVisitanteComponent {
  private readonly api = inject(AjudaPorteiroService);
  readonly idPessoa = input.required<number>();
  protected readonly resumo = signal<ResumoVisitante | null>(null);

  constructor() {
    // Trocar de ficha cancela a resposta da anterior: o resumo nunca é de outra pessoa.
    effect((aoLimpar) => {
      const id = this.idPessoa();
      this.resumo.set(null);
      const s = this.api.resumoVisitante(id).subscribe({ next: (r) => this.resumo.set(r?.resumo ?? null), error: () => undefined });
      aoLimpar(() => s.unsubscribe());
    });
  }
}
