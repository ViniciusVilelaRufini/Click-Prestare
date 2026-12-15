import { Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { DeliveryAtendimento } from '../delivery.model';
import { DeliveryStore } from '../delivery.store';
import { classesStatus, rotuloCurto } from '../shared/delivery-status';
import { DeliveryStatusBadgeComponent } from '../shared/delivery-status-badge.component';
import { DeliveryTimelineComponent } from '../shared/delivery-timeline.component';

@Component({
  selector: 'app-delivery-hoje',
  standalone: true,
  host: { class: 'block' },
  imports: [DatePipe, DeliveryStatusBadgeComponent, DeliveryTimelineComponent],
  templateUrl: './delivery-hoje.component.html',
})
export class DeliveryHojeComponent {
  readonly store = inject(DeliveryStore);
  /** Fica no store para a página abrir uma encerrada vinda do painel (?atendimento=). */
  readonly aberto = this.store.abertoHoje;
  readonly cls = classesStatus;

  /** Hora em que a entrega foi encerrada (o campo do desfecho, ou a última atualização). */
  hora(a: DeliveryAtendimento): string | null {
    return a.concluido_em ?? a.cancelado_em ?? a.recusado_em ?? a.updated_at ?? null;
  }

  /** "Recusada por Maria": quem levou ao desfecho, pela linha do tempo. */
  desfecho(a: DeliveryAtendimento): string {
    const ev = [...(a.eventos ?? [])].reverse().find((e) => e.status_novo === a.status);
    const autor = ev?.autor_nome?.trim();
    return autor ? `${rotuloCurto(a.status)} por ${autor}` : rotuloCurto(a.status);
  }
}
