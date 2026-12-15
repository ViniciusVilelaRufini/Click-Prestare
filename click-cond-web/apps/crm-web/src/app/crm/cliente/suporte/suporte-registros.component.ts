import { Component, EventEmitter, Input, OnDestroy, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CrmApi } from '../../crm.service';
import { ToastService } from '../../../shared/toast.service';
import { ModalShellComponent } from '../../../shared/ui/modal-shell.component';
import type { PedidoSuporte } from '../../crm.models';
import { acompanharPedido, pedidoFinalizado } from './suporte-acompanhar';

/** Visualizador dos registros do agente: cada filtro novo vira um novo pedido (agente.registros). */
@Component({
  selector: 'crm-suporte-registros',
  standalone: true,
  imports: [FormsModule, ModalShellComponent],
  template: `
    <app-modal-shell maxWidth="max-w-4xl" ariaLabel="Registros do agente" (fechar)="fechar.emit()">
      <div class="flex max-h-[85vh] flex-col">
        <!-- Cabeçalho fixo: fora da área rolável e empilhado acima dela, para o log nunca cobrir o Fechar. -->
        <div
          class="relative z-10 flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface-raised px-5 py-3"
          data-testid="registros-cabecalho"
        >
          <h3 class="text-base font-semibold text-ink">Registros do agente</h3>
          <button type="button" class="btn-ghost press" data-testid="registros-fechar" (click)="fechar.emit()">Fechar</button>
        </div>

        <div class="relative z-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-5" data-testid="registros-rolagem">
        <div class="flex flex-wrap items-end gap-2">
          <label class="text-xs text-ink-muted">Texto
            <input class="input mt-1 block" name="texto" [(ngModel)]="texto" placeholder="filtrar por texto" />
          </label>
          <label class="text-xs text-ink-muted">Nível
            <select class="input mt-1 block" name="nivel" [(ngModel)]="nivel">
              <option value="erro">erro</option>
              <option value="aviso">aviso</option>
              <option value="tudo">tudo</option>
            </select>
          </label>
          <button type="button" class="btn-primary press" [disabled]="carregando()" (click)="buscar()">
            {{ carregando() ? 'Buscando…' : 'Buscar' }}
          </button>
          <button type="button" class="btn-ghost press" [disabled]="!linhas().length" (click)="copiar()">Copiar</button>
        </div>

        @if (erro()) {
          <p class="text-sm text-red-600">{{ erro() }}</p>
        }
        @if (cortado()) {
          <p class="text-xs text-amber-600">Resultado cortado: mostrando só as últimas linhas. Refine o filtro para ver mais.</p>
        }
        @if (fonte()) {
          <p class="text-xs text-ink-muted">Fonte: {{ fonte() }}</p>
        }
        <pre class="max-h-[50vh] overflow-auto rounded-xl bg-surface-inset p-3 text-xs leading-relaxed">@for (l of linhas(); track $index) {<span class="block whitespace-pre-wrap break-all">{{ l }}</span>}</pre>
        </div>
      </div>
    </app-modal-shell>
  `,
})
export class SuporteRegistrosComponent implements OnInit, OnDestroy {
  private api = inject(CrmApi);
  private toast = inject(ToastService);

  @Input({ required: true }) idCondominio!: number;
  @Output() fechar = new EventEmitter<void>();

  texto = '';
  nivel: 'erro' | 'aviso' | 'tudo' = 'tudo';

  readonly carregando = signal(false);
  readonly linhas = signal<string[]>([]);
  readonly cortado = signal(false);
  readonly fonte = signal('');
  readonly erro = signal('');

  private parar: (() => void) | null = null;

  ngOnInit(): void {
    this.buscar();
  }

  buscar(): void {
    this.parar?.();
    this.erro.set('');
    this.carregando.set(true);
    this.api
      .suportePedir(this.idCondominio, {
        acao: 'agente.registros',
        args: { linhas: 500, nivel: this.nivel, texto: this.texto },
      })
      .subscribe({
        next: (p) => this.aoAtualizar(p, true),
        error: (e) => {
          this.carregando.set(false);
          this.erro.set(e?.error?.message || 'Não foi possível pedir os registros.');
        },
      });
  }

  private aoAtualizar(p: PedidoSuporte, iniciar = false): void {
    if (pedidoFinalizado(p)) {
      this.carregando.set(false);
      if (p.status === 'concluido') {
        const r = p.resultado || {};
        this.linhas.set(Array.isArray(r.linhas) ? r.linhas.map(String) : []);
        this.cortado.set(!!r.cortado);
        this.fonte.set(r.fonte || '');
      } else {
        this.erro.set(p.erro || (p.status === 'expirado' ? 'O agente não respondeu a tempo.' : 'O agente não conseguiu ler os registros.'));
      }
      return;
    }
    if (iniciar) {
      this.parar = acompanharPedido(
        () => this.api.suportePedido(this.idCondominio, p.id),
        (n) => this.aoAtualizar(n),
        () => {
          this.carregando.set(false);
          this.erro.set('Não foi possível acompanhar o pedido. Tente de novo.');
        },
      );
    }
  }

  copiar(): void {
    const texto = this.linhas().join('\n');
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clip) {
      this.toast.trigger('Não foi possível copiar neste navegador.', 'error');
      return;
    }
    clip.writeText(texto).then(
      () => this.toast.trigger('Registros copiados.', 'success'),
      () => this.toast.trigger('Não foi possível copiar.', 'error'),
    );
  }

  ngOnDestroy(): void {
    this.parar?.();
  }
}
