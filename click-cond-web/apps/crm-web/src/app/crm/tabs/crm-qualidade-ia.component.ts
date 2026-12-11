import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import {
  InterfoneCrmApi,
  ClienteInterfone,
  QualidadeIaApi,
  QualidadeIaResposta,
  QualidadeIaResumo,
} from '../interfone.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state.component';

/** Câmbio fixo só para dar ordem de grandeza: o valor em R$ é estimativa, não cobrança. */
export const CAMBIO_ESTIMADO = 5.5;

export function pct(parte: number, todo: number): string {
  return todo > 0 ? `${Math.round((parte / todo) * 100)}%` : '—';
}

export function segundos(s: number | null): string {
  if (s == null) return '—';
  if (s < 60) return `${Math.round(s)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function usd(v: number): string {
  return `US$ ${v.toFixed(2)}`;
}

export function brl(v: number): string {
  return `R$ ${(v * CAMBIO_ESTIMADO).toFixed(2).replace('.', ',')}`;
}

/**
 * Tela "Qualidade da portaria virtual": mostra como a IA do portão está se saindo (resolve sozinha, passa para
 * humano, abandono, pedidos de autorização, custo). Só agregados: sem nome de visitante, transcrição nem
 * responsável (LGPD).
 */
@Component({
  selector: 'crm-qualidade-ia',
  standalone: true,
  imports: [EmptyStateComponent],
  template: `
    <div class="animate-fade-in space-y-5">
      <div>
        <h2 class="section-title text-xl">Qualidade da portaria virtual</h2>
        <p class="mt-0.5 text-sm text-ink-muted">
          Como a IA atendeu as chamadas do portão no período. Só números agregados, sem dados de visitantes.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-3">
        <div class="flex gap-1" role="group" aria-label="Período">
          @for (d of periodos; track d) {
            <button
              type="button"
              class="btn-sm press"
              [class.btn-primary]="dias() === d"
              [class.btn-secondary]="dias() !== d"
              [attr.data-periodo]="d"
              (click)="mudarPeriodo(d)"
            >
              {{ d }} dias
            </button>
          }
        </div>
        <select
          class="input w-auto"
          aria-label="Condomínio"
          data-condominio
          [value]="idCondominio() ?? ''"
          (change)="mudarCondominio($any($event.target).value)"
        >
          <option value="">Todos os condomínios</option>
          @for (c of clientes(); track c.id) {
            <option [value]="c.id">{{ c.nome }}</option>
          }
        </select>
      </div>

      @if (erro()) {
        <div class="card p-5" role="alert" data-erro>
          <p class="text-sm text-ink-muted">{{ erro() }}</p>
          <button type="button" class="btn-secondary btn-sm press mt-3" (click)="carregar()">Tentar de novo</button>
        </div>
      } @else if (carregando()) {
        <div class="card p-6 text-sm text-ink-soft" data-carregando>Carregando…</div>
      } @else if (dados(); as r) {
        @if (r.total.chamadas_ia === 0) {
          <div class="card" data-vazio>
            <app-empty-state
              icone="pessoas"
              titulo="Nenhuma chamada da IA no período"
              descricao="Quando a IA atender chamadas do portão, os números aparecem aqui."
            />
          </div>
        } @else {
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-cartoes>
            @for (c of cartoes(r.total); track c.chave) {
              <div class="card p-4" [attr.data-cartao]="c.chave">
                <p class="text-xs text-ink-muted">{{ c.titulo }}</p>
                <p class="mt-1 text-2xl font-semibold text-ink">{{ c.valor }}</p>
                @if (c.nota) {
                  <p class="mt-0.5 text-xs text-ink-soft">{{ c.nota }}</p>
                }
              </div>
            }
          </div>
          @if (r.truncado) {
            <p class="text-xs text-ink-soft" data-truncado>
              Período grande: os números cobrem só as chamadas mais recentes. Escolha um período menor para ver tudo.
            </p>
          }
          <p class="text-xs text-ink-soft" data-nota-cambio>
            Valor em R$ é uma estimativa com câmbio fixo de R$ 5,50 por dólar.
          </p>

          <div class="card overflow-x-auto" data-tabela>
            <table class="w-full text-left text-sm">
              <thead class="text-xs text-ink-muted">
                <tr>
                  <th class="p-3">Condomínio</th>
                  <th class="p-3">Chamadas da IA</th>
                  <th class="p-3">Resolvidas pela IA</th>
                  <th class="p-3">Com humano</th>
                  <th class="p-3">Abandonos</th>
                  <th class="p-3">Pedidos (aut./neg./exp.)</th>
                  <th class="p-3">Responsável (atend./chamadas)</th>
                  <th class="p-3">Urgentes</th>
                  <th class="p-3">Custo</th>
                </tr>
              </thead>
              <tbody>
                @for (c of r.condominios; track c.id_condominio) {
                  <tr class="border-t border-line" [attr.data-linha]="c.id_condominio">
                    <td class="p-3 font-medium text-ink">{{ c.nome }}</td>
                    <td class="p-3">{{ c.chamadas_ia }}</td>
                    <td class="p-3">{{ pct(c.resolvidas_ia, c.chamadas_ia) }}</td>
                    <td class="p-3">{{ pct(c.atendidas_por_humano, c.chamadas_ia) }}</td>
                    <td class="p-3">{{ c.abandonos }}</td>
                    <td class="p-3">{{ c.pedidos.autorizados }} / {{ c.pedidos.negados }} / {{ c.pedidos.expirados }}</td>
                    <td class="p-3">{{ c.responsavel.atendidas }} / {{ c.responsavel.chamadas }}</td>
                    <td class="p-3">{{ c.urgentes }}</td>
                    <td class="p-3">{{ usd(c.custo_usd) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
    </div>
  `,
})
export class CrmQualidadeIaComponent implements OnInit {
  private readonly api = inject(QualidadeIaApi);
  private readonly interfone = inject(InterfoneCrmApi);
  /** Consulta em andamento: a nova cancela a anterior (M6, 11/12). */
  private consulta?: Subscription;

  readonly periodos = [7, 30, 90];
  readonly pct = pct;
  readonly usd = usd;

  readonly dias = signal(7);
  readonly idCondominio = signal<number | null>(null);
  readonly clientes = signal<ClienteInterfone[]>([]);
  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);
  readonly dados = signal<QualidadeIaResposta | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.consulta?.unsubscribe());
  }

  ngOnInit(): void {
    // O seletor é conveniência: se a lista falhar, o painel segue com "todos".
    this.interfone.clientes().subscribe({
      next: (l) => this.clientes.set(Array.isArray(l) ? l : []),
      error: () => this.clientes.set([]),
    });
    this.carregar();
  }

  mudarPeriodo(d: number): void {
    this.dias.set(d);
    this.carregar();
  }

  mudarCondominio(valor: string): void {
    this.idCondominio.set(valor ? Number(valor) : null);
    this.carregar();
  }

  carregar(): void {
    this.carregando.set(true);
    this.erro.set(null);
    // Revisão do conjunto M6 (11/12): a resposta antiga que chegasse por último ficaria por cima do
    // período/condomínio escolhido agora; cancelar a anterior descarta essa resposta.
    this.consulta?.unsubscribe();
    this.consulta = this.api.consultar(this.dias(), this.idCondominio()).subscribe({
      next: (r) => {
        this.dados.set(r);
        this.carregando.set(false);
      },
      error: () => {
        this.erro.set('Não foi possível carregar a qualidade da portaria virtual.');
        this.carregando.set(false);
      },
    });
  }

  cartoes(t: QualidadeIaResumo): { chave: string; titulo: string; valor: string; nota?: string }[] {
    return [
      { chave: 'chamadas', titulo: 'Chamadas da IA', valor: String(t.chamadas_ia) },
      { chave: 'resolvidas', titulo: 'Resolvidas pela IA', valor: pct(t.resolvidas_ia, t.chamadas_ia), nota: `${t.resolvidas_ia} chamadas` },
      { chave: 'humano', titulo: 'Atendidas por humano', valor: pct(t.atendidas_por_humano, t.chamadas_ia), nota: `${t.atendidas_por_humano} chamadas` },
      { chave: 'abandonos', titulo: 'Abandonos', valor: String(t.abandonos), nota: 'visitante saiu ou ninguém atendeu' },
      { chave: 'autorizados', titulo: 'Pedidos autorizados', valor: String(t.pedidos.autorizados), nota: `de ${t.pedidos.total} pedidos` },
      { chave: 'negados', titulo: 'Pedidos negados', valor: String(t.pedidos.negados) },
      { chave: 'expirados', titulo: 'Pedidos expirados', valor: String(t.pedidos.expirados), nota: `${t.pedidos.pendentes} pendentes` },
      { chave: 'decisao', titulo: 'Tempo até a decisão', valor: segundos(t.tempo_medio_decisao_s) },
      { chave: 'responsavel', titulo: 'Chamadas ao responsável', valor: String(t.responsavel.chamadas) },
      { chave: 'responsavel-atendidas', titulo: 'Responsável atendeu', valor: pct(t.responsavel.atendidas, t.responsavel.chamadas), nota: `${t.responsavel.atendidas} atendidas` },
      { chave: 'urgentes', titulo: 'Urgentes', valor: String(t.urgentes), nota: `${t.suspeitas} suspeitas` },
      { chave: 'custo', titulo: 'Custo da IA', valor: usd(t.custo_usd), nota: `${brl(t.custo_usd)} (estimativa)` },
      { chave: 'cortes', titulo: 'Cortes de áudio', valor: String(t.eco.chamadas_com_corte), nota: t.eco.cortado_ms_medio != null ? `média de ${Math.round(t.eco.cortado_ms_medio)} ms cortados` : 'chamadas com corte' },
    ];
  }
}
