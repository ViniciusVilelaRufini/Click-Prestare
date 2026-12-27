import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { diaMesSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { AjudaPorteiroService, Passagem } from './ajuda-porteiro.service';

/** Cartão "Passagem de turno" do Dashboard: o recado de quem saiu e o botão que abre a gaveta. */
@Component({
  selector: 'app-turno-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ps-panel" aria-labelledby="titulo-turno-card">
      <div class="ps-panel-head">
        <h2 id="titulo-turno-card" class="ps-h2">Passagem de turno</h2>
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" aria-haspopup="dialog" (click)="abrir.emit()">Abrir</button>
      </div>
      <div class="px-5 py-4">
        @if (ultima(); as u) {
          <p class="ps-cap">{{ u.nome }} · {{ quando(u.criado_em) }}</p>
          <p class="text-sm mt-1 whitespace-pre-line break-words" data-teste="turno-recado">{{ u.recado || 'Sem recado.' }}</p>
        } @else {
          <p class="text-sm text-[var(--ink-muted)]">Veja o que ficou pendente e deixe um recado para o próximo porteiro.</p>
        }
      </div>
    </section>
  `,
})
export class TurnoCardComponent implements OnInit {
  private readonly api = inject(AjudaPorteiroService);
  readonly abrir = output<void>();
  readonly ultima = signal<Passagem | null>(null);

  ngOnInit(): void {
    this.api.ultimaPassagem().subscribe({ next: (r) => this.ultima.set(r?.passagem ?? null), error: () => undefined });
  }

  protected quando(iso: string): string {
    return `${diaMesSaoPaulo(iso)} ${horaSaoPaulo(iso)}`;
  }
}
