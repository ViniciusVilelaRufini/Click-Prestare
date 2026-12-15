import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject } from '@angular/core';
import { RealtimeService } from '../shared/realtime.service';
import { AjudaService } from './ajuda.service';
import { AjudaPainelComponent } from './ajuda-painel.component';

/** Intervalo da consulta quando o painel está aberto e o socket caiu. */
export const CONSULTA_SEM_SOCKET_MS = 5000;

/**
 * Botão flutuante "Ajuda" (canto inferior direito, acima da faixa e ao lado da coluna do interfone, para não cobri-las).
 * Também liga o aviso do socket e a consulta de reserva.
 */
@Component({
  selector: 'app-ajuda-botao',
  standalone: true,
  imports: [AjudaPainelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ajuda.disponivel()) {
      @if (!ajuda.aberto()) {
        <button
          type="button"
          data-teste="ajuda-botao"
          class="ps-btn fixed z-[180] shadow-lg"
          style="right: calc(1rem + var(--chamada-coluna, 0px)); bottom: calc(1rem + var(--chamada-faixa, 0px))"
          (click)="ajuda.abrir()"
        >
          Ajuda
          @if (ajuda.naoLidas() > 0) {
            <span class="ml-1.5 rounded-full bg-red-500 text-white text-[11px] px-1.5" data-teste="ajuda-contador">{{ ajuda.naoLidas() }}</span>
          }
        </button>
      } @else {
        <app-ajuda-painel />
      }
    }
  `,
})
export class AjudaBotaoComponent {
  protected readonly ajuda = inject(AjudaService);
  private readonly realtime = inject(RealtimeService);

  constructor() {
    void this.ajuda.carregar();
    const parar = this.realtime.on('suporte:mensagem', (d: { id_conversa?: number }) => this.ajuda.aoEvento(d));
    inject(DestroyRef).onDestroy(parar);

    // Sem socket e com o painel aberto: consulta a cada 5 s. Fechado: não consulta.
    effect((limpar) => {
      if (!this.ajuda.aberto() || this.realtime.conectado()) return;
      const timer = setInterval(() => void this.ajuda.buscarNovas(), CONSULTA_SEM_SOCKET_MS);
      limpar(() => clearInterval(timer));
    });
  }
}
