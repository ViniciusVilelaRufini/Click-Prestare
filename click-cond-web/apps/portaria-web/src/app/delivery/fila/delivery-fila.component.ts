import { Component, inject } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DeliveryAtendimento, DeliveryStatus } from '../delivery.model';
import { DeliveryStore } from '../delivery.store';
import { STATUS_CARDS, classesStatus, ehTerminal, rotuloCurto } from '../shared/delivery-status';
import { DeliveryStatusBadgeComponent } from '../shared/delivery-status-badge.component';
import { emAtencao, inicioEspera, minutosDesde, parado, textoEspera } from '../shared/tempo';
import { DeliveryDetalheComponent } from './delivery-detalhe.component';
import { DeliveryRegistroComponent } from './delivery-registro.component';

@Component({
  selector: 'app-delivery-fila',
  standalone: true,
  host: { class: 'block' },
  imports: [DatePipe, NgTemplateOutlet, FormsModule, DeliveryStatusBadgeComponent, DeliveryDetalheComponent, DeliveryRegistroComponent],
  templateUrl: './delivery-fila.component.html',
})
export class DeliveryFilaComponent {
  readonly store = inject(DeliveryStore);
  readonly cards = STATUS_CARDS;
  readonly rotulo = rotuloCurto;
  readonly legenda: Partial<Record<DeliveryStatus, string>> = {
    AGENDADA: 'morador avisou',
    CHEGOU: 'falta pedir ou liberar',
    AGUARDANDO_AUTORIZACAO: 'esperando o app',
    AUTORIZADA: 'entregador subindo',
    RETIRADA_NA_PORTARIA: 'morador vai buscar',
  };
  readonly cls = classesStatus;
  readonly terminal = (a: DeliveryAtendimento) => ehTerminal(a.status);
  /** Tempo da etapa atual, com o que ela significa quando não é a espera na portaria. */
  espera(a: DeliveryAtendimento): string {
    const texto = textoEspera(minutosDesde(inicioEspera(a), this.store.agora()));
    // Só o que o sistema sabe: a subida foi autorizada (não que o entregador subiu).
    if (a.status === 'AUTORIZADA') return `Autorizada ${texto}`;
    if (a.status === 'RETIRADA_NA_PORTARIA') return `Na portaria ${texto}`;
    if (a.status === 'RECUSADA') return `Recusada ${texto}`;
    if (a.status === 'CANCELADA') return `Cancelada ${texto}`;
    return texto;
  }

  atencao(a: DeliveryAtendimento): boolean {
    return emAtencao(a, this.store.agora());
  }

  /** Parado há mais de 24 h na etapa atual: destaque, a portaria decide o desfecho. */
  parado(a: DeliveryAtendimento): boolean {
    return parado(a, this.store.agora());
  }

  modo(a: DeliveryAtendimento): string {
    return a.modo_entrega === 'PORTARIA' ? 'Na portaria' : 'Na unidade';
  }

  filtroAtivo(status: DeliveryStatus): boolean {
    return this.store.filtroStatus() === status;
  }

  /** Previsão de hoje só com a hora; de outro dia com a data (aviso de amanhã parecia de hoje). */
  formatoPrevisao(iso: string): string {
    const p = new Date(iso);
    const hoje = this.store.agora();
    const mesmoDia = p.getFullYear() === hoje.getFullYear() && p.getMonth() === hoje.getMonth() && p.getDate() === hoje.getDate();
    return mesmoDia ? 'HH:mm' : 'dd/MM HH:mm';
  }
}
