import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { VisitanteDetalhes, VisitanteTimelineEntry } from './visitantes.service';
import {
  DetalheFoco,
  eventosDaUnidade,
  eventosDoTipo,
  formatarDuracao,
  parearPermanencias,
  resumoMetodo,
  tituloFoco,
} from './detalhe-visitante.util';

/** Sub-tela do detalhe do visitante: mostra por dentro a área que o operador clicou. */
@Component({
  selector: 'app-detalhe-visitante-foco',
  standalone: true,
  imports: [DatePipe, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './detalhe-visitante-foco.component.html',
})
export class DetalheVisitanteFocoComponent {
  readonly dados = input.required<VisitanteDetalhes>();
  readonly foco = input.required<DetalheFoco>();
  readonly prestador = input(false);
  /** Dias permitidos já formatados pela página (ex.: 'Segunda a Sexta'); null = todos os dias. */
  readonly diasPermitidos = input<string | null>(null);
  readonly voltar = output<void>();

  protected readonly formatarDuracao = formatarDuracao;

  protected readonly titulo = computed(() => tituloFoco(this.foco()));
  protected readonly quem = computed(() => (this.prestador() ? 'prestador' : 'visitante'));
  private readonly timeline = computed(() => this.dados().timeline ?? []);

  protected readonly lista = computed<VisitanteTimelineEntry[]>(() => {
    const f = this.foco();
    const t = this.timeline();
    switch (f.tipo) {
      case 'entradas': return eventosDoTipo(t, 'entrada');
      case 'saidas': return eventosDoTipo(t, 'saida');
      case 'recusas': return eventosDoTipo(t, 'negado');
      case 'apartamento': return eventosDaUnidade(t, f.idApartamento);
      case 'unidade': return eventosDaUnidade(t, this.dados().visitante.id_apartamento);
      default: return [];
    }
  });
  protected readonly pares = computed(() => parearPermanencias(this.timeline()));
  protected readonly metodos = computed(() => resumoMetodo(this.timeline()));
  protected readonly apto = computed(() => {
    const f = this.foco();
    if (f.tipo !== 'apartamento') return null;
    return this.dados().stats.apartamentosVisitados.find((a) => a.id === f.idApartamento) ?? null;
  });
  protected readonly vazio = computed(() => {
    const q = this.quem();
    switch (this.foco().tipo) {
      case 'recusas': return `Este ${q} não tem recusas.`;
      case 'entradas': return `Este ${q} ainda não tem entradas.`;
      case 'saidas': return `Este ${q} ainda não tem saídas.`;
      default: return 'Nenhum registro.';
    }
  });
}
