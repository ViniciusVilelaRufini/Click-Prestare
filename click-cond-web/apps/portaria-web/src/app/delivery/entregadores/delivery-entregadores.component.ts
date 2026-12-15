import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DeliveryStore } from '../delivery.store';
import { DeliveryEntregador } from '../delivery.model';
import { MaskDocPipe } from '../../shared/mask-doc.pipe';

@Component({
  selector: 'app-delivery-entregadores',
  standalone: true,
  host: { class: 'block' },
  imports: [FormsModule, MaskDocPipe],
  templateUrl: './delivery-entregadores.component.html',
})
export class DeliveryEntregadoresComponent implements OnInit {
  readonly store = inject(DeliveryStore);
  private readonly destroyRef = inject(DestroyRef);
  readonly campo = 'w-full h-10 px-3 text-sm bg-graphite-50 border border-slate-300 text-white placeholder-slate-500 focus:outline-none focus:border-[var(--ink)]';

  /** O documento veio mascarado da API (`***.***.*47-25`): salvar assim mantém o cadastrado. */
  mascarado(doc: string | null | undefined): boolean {
    return !!doc && doc.includes('*');
  }

  /**
   * Primeira tecla (ou colar) no documento mascarado: o campo fica vazio antes, e o que o porteiro digitar
   * substitui o documento (editar a máscara seria descartado em silêncio). Tab, setas e atalhos não contam.
   */
  limparMascara(ev: Event, e: DeliveryEntregador): void {
    if (!this.mascarado(e.documento)) return;
    if (ev instanceof KeyboardEvent) {
      const edita = ev.key.length === 1 || ev.key === 'Backspace' || ev.key === 'Delete';
      if (!edita || ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() !== 'v')) return;
    }
    (ev.target as HTMLInputElement).value = '';
    e.documento = '';
  }

  ngOnInit(): void {
    if (!this.store.entregadores().length) this.store.carregarEntregadores();
    this.destroyRef.onDestroy(() => this.store.limparBuscaEntregadores());
  }
}
