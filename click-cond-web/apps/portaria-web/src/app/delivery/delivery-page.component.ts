import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DeliveryHojeComponent } from './hoje/delivery-hoje.component';
import { DeliveryStore, AbaDelivery } from './delivery.store';
import { DeliveryFilaComponent } from './fila/delivery-fila.component';
import { DeliveryEntregadoresComponent } from './entregadores/delivery-entregadores.component';
import { DeliveryHistoricoComponent } from './historico/delivery-historico.component';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import { DeliveryAutoatendimentoComponent } from './autoatendimento/delivery-autoatendimento.component';

const INTERVALO_ATUALIZACAO_MS = 20_000;

@Component({
  selector: 'app-delivery-page',
  standalone: true,
  imports: [
    DeliveryFilaComponent,
    DeliveryHojeComponent,
    DeliveryEntregadoresComponent,
    DeliveryHistoricoComponent,
    DeliveryAutoatendimentoComponent,
    SlideIndicatorDirective,
  ],
  providers: [DeliveryStore],
  templateUrl: './delivery-page.component.html',
})
export class DeliveryPageComponent implements OnInit {
  readonly store = inject(DeliveryStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly rota = inject(ActivatedRoute);
  private readonly router = inject(Router);

  abas(): { id: AbaDelivery; rotulo: string }[] {
    const lista: { id: AbaDelivery; rotulo: string }[] = [
      { id: 'fila', rotulo: 'Fila' },
      { id: 'hoje', rotulo: 'Hoje' },
      { id: 'entregadores', rotulo: 'Entregadores' },
    ];
    if (this.store.podeGerenciarEntregadores()) lista.push({ id: 'historico', rotulo: 'Histórico e relatório' });
    return lista;
  }

  ngOnInit(): void {
    const params = this.rota.snapshot.queryParamMap;
    // Evento do painel: abre aquela entrega (decidido quando a fila carregar).
    const atendimento = Number(params.get('atendimento'));
    if (Number.isInteger(atendimento) && atendimento > 0) this.store.abrirAtendimentoPorLink(atendimento);
    this.store.carregarFila();
    this.store.carregarEntregadores();
    // Link do atalho "registrar entrega": abre o registro e limpa o parâmetro da URL.
    if (params.get('registrar') === '1') {
      this.store.abrirRegistroPorLink();
      void this.router.navigate([], { queryParams: { registrar: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    if (params.get('atendimento') !== null) {
      void this.router.navigate([], { queryParams: { atendimento: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    const timer = setInterval(() => {
      if (this.store.aba() !== 'fila') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      this.store.carregarFila({ silencioso: true });
    }, INTERVALO_ATUALIZACAO_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }
}
