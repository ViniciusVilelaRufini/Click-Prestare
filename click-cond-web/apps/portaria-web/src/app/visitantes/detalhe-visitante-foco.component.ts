import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, input, output } from '@angular/core';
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

  constructor() {
    // A sub-tela usa o mesmo contêiner rolável do resumo: ao abrir (ou trocar de área) começa do topo, com o Voltar à vista.
    const el = inject(ElementRef<HTMLElement>);
    afterRenderEffect(() => {
      this.foco();
      el.nativeElement.scrollIntoView?.({ block: 'start' });
    });
  }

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
  protected readonly paresFechados = computed(() => this.pares().filter((p) => p.saida).length);
  /** A lista vem do mais recente para o mais antigo. */
  protected readonly primeiraNaUnidade = computed(() => {
    const l = this.lista();
    return l.length ? l[l.length - 1].timestamp : (this.apto()?.primeiraVisita ?? null);
  });
  protected readonly ultimaNaUnidade = computed(() => this.lista()[0]?.timestamp ?? this.apto()?.ultimaVisita ?? null);

  /** Etiqueta à direita do cabeçalho (quantidade da área), quando faz sentido. */
  protected readonly contagem = computed<string | null>(() => {
    const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
    switch (this.foco().tipo) {
      case 'entradas':
      case 'saidas':
      case 'recusas':
      case 'apartamento':
      case 'unidade':
        return plural(this.lista().length, 'registro', 'registros');
      case 'permanencia':
        return plural(this.pares().length, 'visita', 'visitas');
      case 'metodo':
        return plural(this.metodos().facial.length + this.metodos().pin.length + this.metodos().interfone.length, 'registro', 'registros');
      default:
        return null;
    }
  });

  protected readonly tomCabecalho = computed(() => {
    switch (this.foco().tipo) {
      case 'entradas': return 'var(--signal-ok)';
      case 'saidas': return 'var(--ink-subtle)';
      case 'recusas': return 'var(--signal-danger)';
      case 'janela':
      case 'permanencia': return 'var(--signal-warn)';
      default: return 'var(--signal-ok)';
    }
  });

  protected tomEvento(e: VisitanteTimelineEntry): string {
    return e.evento === 'entrada' ? 'var(--signal-ok)' : e.evento === 'saida' ? 'var(--ink-subtle)' : 'var(--signal-danger)';
  }

  protected rotuloEvento(e: VisitanteTimelineEntry): string {
    return e.evento === 'entrada' ? 'Entrada' : e.evento === 'saida' ? 'Saída' : 'Recusa';
  }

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
