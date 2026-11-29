import { Component, ElementRef, OnDestroy, OnInit, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CentralApi, FalaIa, ItemHistoricoCentral, MetricasIa } from './central-api';

const CUSTO = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Valor que a API não mediu (null) aparece como traço, nunca como zero. */
const SEM_VALOR = '—';

function medido(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** "45 s", "1 min 32 s", "3 min"; sem medida, "—". */
export function duracaoTexto(segundos: number | null | undefined): string {
  if (!medido(segundos)) return SEM_VALOR;
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

/** Custo da conversa em dólar, com até 4 casas (uma chamada custa centavos de dólar); sem medida, "—". */
export function custoTexto(usd: number | null | undefined): string {
  return medido(usd) ? `US$ ${CUSTO.format(Math.max(0, usd))}` : SEM_VALOR;
}

/** Momento da fala desde o início da conversa: "0:07", "1:15". */
export function tempoDaFala(t: number): string {
  const s = Math.max(0, Math.floor(Number(t) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function quemFala(papel: string): string {
  switch (papel) {
    case 'visitante':
      return 'Visitante';
    case 'ia':
      return 'Portaria virtual';
    default:
      return 'Sistema';
  }
}

/**
 * Transcrição da conversa da portaria virtual (falas, duração e custo). Abre só pelo "Ver transcrição" do
 * histórico: cada leitura é auditada na API com o operador. Fecha com Esc, clique fora ou o X.
 */
@Component({
  selector: 'app-central-transcricao',
  standalone: true,
  imports: [DatePipe],
  host: { '(document:keydown.escape)': 'fechar.emit()', '(document:keydown.tab)': 'prenderFoco($event)' },
  template: `
    <div class="ps-scrim on" (click)="fechar.emit()" data-teste="transcricao-scrim"></div>
    <div #caixa class="ps-modal on !w-[min(640px,calc(100%-32px))] max-h-[85vh] !p-0 !gap-0 overflow-hidden" role="dialog"
      aria-modal="true" aria-labelledby="titulo-transcricao">
      <div class="ps-drawer-head shrink-0">
        <div class="min-w-0">
          <h3 id="titulo-transcricao" class="ps-h2 truncate">Transcrição</h3>
          <p class="ps-cap truncate">
            {{ chamada().condominio }} · {{ chamada().unidade || 'Portaria' }} · {{ chamada().inicio | date: 'dd/MM HH:mm' }}
          </p>
        </div>
        <button #botaoFechar type="button" class="ps-ibtn" aria-label="Fechar transcrição" (click)="fechar.emit()">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
      </div>

      @if (metricas(); as m) {
        <dl class="flex flex-wrap gap-x-8 gap-y-2 px-6 py-3 border-b border-[var(--line-100)] bg-[var(--bg-300)]" data-teste="metricas">
          <div>
            <dt class="ps-label">Duração</dt>
            <dd class="text-sm tabular-nums mt-1">{{ duracao(m.duracao_s) }}</dd>
          </div>
          <div>
            <dt class="ps-label">Custo</dt>
            <dd class="text-sm tabular-nums mt-1">{{ custo(m.custo_usd) }}</dd>
          </div>
        </dl>
      }

      <div class="overflow-y-auto px-6 py-4 min-h-[8rem]" tabindex="0" aria-label="Falas da conversa" data-teste="falas">
        @if (carregando()) {
          <p class="ps-cap py-4 text-center">Carregando…</p>
        } @else if (erro()) {
          <p role="alert" class="text-sm text-[var(--ink-muted)] py-4">{{ erro() }}</p>
        } @else if (!falas().length) {
          <p class="ps-cap py-4 text-center">Nenhuma fala registrada nesta conversa.</p>
        } @else {
          <ol>
            @for (f of falas(); track $index) {
              <li class="grid grid-cols-[3rem_minmax(0,1fr)] gap-3 py-2 border-b border-[var(--line-100)] last:border-b-0" data-teste="fala">
                <span class="ps-cap tabular-nums pt-px">{{ tempo(f.t_s) }}</span>
                <div class="min-w-0">
                  <p class="ps-label" [class.transcricao-quem-ia]="f.papel === 'ia'">{{ quem(f.papel) }}</p>
                  <p class="text-sm mt-1 break-words" [class.transcricao-sistema]="f.papel !== 'visitante' && f.papel !== 'ia'">{{ f.texto }}</p>
                </div>
              </li>
            }
          </ol>
        }
      </div>
    </div>
  `,
  styles: [
    `
      .transcricao-quem-ia {
        color: var(--ink);
      }
      .transcricao-sistema {
        color: var(--ink-muted);
      }
    `,
  ],
})
export class CentralTranscricaoComponent implements OnInit, OnDestroy {
  private readonly api = inject(CentralApi);
  readonly chamada = input.required<ItemHistoricoCentral>();
  readonly fechar = output<void>();

  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);
  readonly falas = signal<FalaIa[]>([]);
  readonly metricas = signal<MetricasIa | null>(null);

  private readonly caixa = viewChild.required<ElementRef<HTMLElement>>('caixa');
  private readonly botaoFechar = viewChild.required<ElementRef<HTMLButtonElement>>('botaoFechar');
  /** Quem tinha o foco antes (o botão "Ver transcrição"): volta para ele ao fechar. */
  private readonly anterior = document.activeElement as HTMLElement | null;
  private ativo = true;

  constructor() {
    afterNextRender(() => this.botaoFechar().nativeElement.focus());
  }

  ngOnInit(): void {
    const id = this.chamada().id;
    this.api.transcricao(id).subscribe({
      next: (r) => {
        if (!this.ativo) return;
        this.falas.set(Array.isArray(r?.transcricao) ? r.transcricao.filter((f) => f && typeof f.texto === 'string') : []);
        const m = r?.metricas;
        this.metricas.set(m && typeof m === 'object' ? m : null);
        this.carregando.set(false);
      },
      error: (e) => {
        if (!this.ativo) return;
        this.carregando.set(false);
        const daApi = typeof e?.error?.message === 'string' && e.error.message.trim() ? e.error.message.trim() : null;
        this.erro.set(
          e?.status === 404
            ? 'Chamada não encontrada ou não passou pela portaria virtual.'
            : e?.status === 403
              ? 'Você não tem acesso a esta transcrição.'
              : e?.status === 503 && daApi
                ? daApi
                : 'Não foi possível carregar a transcrição. Tente de novo.',
        );
      },
    });
  }

  ngOnDestroy(): void {
    this.ativo = false;
    this.anterior?.focus?.();
  }

  /** Tab fica dentro do diálogo (o X e a lista de falas, que rola pelo teclado). */
  prenderFoco(e: Event): void {
    const caixa = this.caixa().nativeElement;
    const focaveis = Array.from(caixa.querySelectorAll<HTMLElement>('button, [tabindex="0"]'));
    if (!focaveis.length) return;
    const atual = focaveis.indexOf(document.activeElement as HTMLElement);
    const voltar = (e as KeyboardEvent).shiftKey;
    e.preventDefault();
    const proximo = atual < 0 ? 0 : (atual + (voltar ? -1 : 1) + focaveis.length) % focaveis.length;
    focaveis[proximo].focus();
  }

  duracao(s: number | null): string {
    return duracaoTexto(s);
  }

  custo(usd: number | null): string {
    return custoTexto(usd);
  }

  tempo(t: number): string {
    return tempoDaFala(t);
  }

  quem(papel: string): string {
    return quemFala(papel);
  }
}
