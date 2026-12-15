import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DeliveryAtendimento } from '../delivery.model';
import { DeliveryStore } from '../delivery.store';
import { classesStatus, desfechoRetirada, rotuloCurto } from '../shared/delivery-status';
import { DeliveryStatusBadgeComponent } from '../shared/delivery-status-badge.component';
import { DeliveryTimelineComponent } from '../shared/delivery-timeline.component';

@Component({
  selector: 'app-delivery-hoje',
  standalone: true,
  host: { class: 'block' },
  imports: [DatePipe, FormsModule, DeliveryStatusBadgeComponent, DeliveryTimelineComponent],
  templateUrl: './delivery-hoje.component.html',
})
export class DeliveryHojeComponent {
  readonly store = inject(DeliveryStore);
  /** Fica no store para a página abrir uma encerrada vinda do painel (?atendimento=). */
  readonly aberto = this.store.abertoHoje;
  readonly cls = classesStatus;
  readonly busca = signal('');
  /** Mesma busca da fila: unidade, nome, telefone ou placa. */
  readonly visiveis = computed(() => {
    const b = this.store.buscaNormalizada(this.busca());
    return this.store.hoje().filter((a) => this.store.correspondeBusca(a, b));
  });

  /** Hora em que a entrega foi encerrada (o campo do desfecho, ou a última atualização). */
  hora(a: DeliveryAtendimento): string | null {
    return a.concluido_em ?? a.cancelado_em ?? a.recusado_em ?? a.updated_at ?? null;
  }

  /** "Recusada por Maria": quem levou ao desfecho, pela linha do tempo. */
  desfecho(a: DeliveryAtendimento): string {
    const retirada = desfechoRetirada(a);
    if (retirada) return retirada;
    const ev = [...(a.eventos ?? [])].reverse().find((e) => e.status_novo === a.status);
    const autor = ev?.autor_nome?.trim();
    return autor ? `${rotuloCurto(a.status)} por ${autor}` : rotuloCurto(a.status);
  }
}
