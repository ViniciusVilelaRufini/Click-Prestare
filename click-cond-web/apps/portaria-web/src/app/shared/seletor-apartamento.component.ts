import { Component, computed, input, output, signal } from '@angular/core';
import { rotuloUnidade } from './bloco-label.util';
import { casaUnidade } from './busca-unidade';

export interface ApartamentoOpcao {
  id: number;
  bloco: string | null;
  apto: string;
}

/**
 * Seletor de apartamento COM BUSCA (condomínio de 300 unidades não cabe num <select>).
 * Mesma busca de unidade das outras telas (`casaUnidade`: "b 104", "b104", "Bloco B 104").
 * Fora de foco mostra a unidade escolhida; em foco vira o campo de busca com a lista logo abaixo.
 */
@Component({
  selector: 'app-seletor-apartamento',
  standalone: true,
  template: `
    <div class="relative">
      <input
        type="text"
        autocomplete="off"
        role="combobox"
        [attr.aria-expanded]="aberto()"
        [attr.aria-invalid]="invalido() ? 'true' : null"
        [attr.data-campo]="campo()"
        [placeholder]="aberto() ? 'Buscar por bloco ou apartamento...' : placeholder()"
        [value]="aberto() ? busca() : rotuloSelecionado()"
        (focus)="abrir()"
        (input)="busca.set($any($event.target).value)"
        (keydown.enter)="$event.preventDefault(); escolherPrimeiro()"
        (keydown.escape)="aoEsc($event)"
        (blur)="aberto.set(false)"
        class="w-full h-10 px-3 text-sm bg-graphite-50 border text-white placeholder-slate-500 focus:outline-none focus:border-[var(--ink)] transition"
        [class.border-slate-300]="!invalido()"
        [class.border-rose-500]="invalido()"
      />
      @if (aberto()) {
        <div class="absolute z-20 left-0 right-0 mt-1 max-h-48 overflow-y-auto border border-slate-300 bg-graphite-50 shadow-lg" role="listbox">
          @for (a of filtrados(); track a.id) {
            <!-- mousedown (não click): o blur do campo fecharia a lista antes do clique -->
            <button
              type="button"
              role="option"
              (mousedown)="$event.preventDefault(); escolher(a.id)"
              class="w-full text-left px-3 py-2 text-xs border-b border-slate-300 last:border-0 hover:bg-white/5"
              [class.font-bold]="a.id === valor()"
            >{{ rotulo(a) }}</button>
          } @empty {
            <div class="px-3 py-3 text-center text-xs text-slate-500">Nenhum apartamento encontrado.</div>
          }
        </div>
      }
    </div>
  `,
})
export class SeletorApartamentoComponent {
  readonly apartamentos = input<ApartamentoOpcao[]>([]);
  /** Id escolhido (0/null = nenhum). */
  readonly valor = input<number | null>(0);
  readonly invalido = input(false);
  readonly placeholder = input('Selecione o apartamento...');
  /** Atributo data-campo do campo (usado para focar o campo com erro). */
  readonly campo = input<string | null>(null);
  readonly valorChange = output<number>();

  readonly aberto = signal(false);
  readonly busca = signal('');

  readonly filtrados = computed(() => this.apartamentos().filter((a) => casaUnidade(this.busca(), a.bloco, a.apto)));

  readonly rotuloSelecionado = computed(() => {
    const a = this.apartamentos().find((x) => x.id === this.valor());
    return a ? this.rotulo(a) : '';
  });

  rotulo(a: ApartamentoOpcao): string {
    return rotuloUnidade(a.bloco, a.apto);
  }

  abrir() {
    this.busca.set('');
    this.aberto.set(true);
  }

  escolher(id: number) {
    this.valorChange.emit(id);
    this.aberto.set(false);
  }

  escolherPrimeiro() {
    const a = this.filtrados()[0];
    if (a) this.escolher(a.id);
  }

  /** Esc com a lista aberta fecha só a lista (o drawer por baixo fica). */
  aoEsc(ev: Event) {
    if (!this.aberto()) return;
    ev.preventDefault();
    this.aberto.set(false);
  }
}
