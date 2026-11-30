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
        aria-autocomplete="list"
        [attr.aria-controls]="idLista"
        [attr.aria-activedescendant]="destaque() >= 0 ? idOpcao(destaque()) : null"
        [attr.aria-expanded]="aberto()"
        [attr.aria-invalid]="invalido() ? 'true' : null"
        [attr.data-campo]="campo()"
        [placeholder]="aberto() ? 'Buscar por bloco ou apartamento...' : placeholder()"
        [value]="aberto() ? busca() : rotuloSelecionado()"
        (focus)="abrir()"
        (input)="aoDigitar($any($event.target).value)"
        (keydown.arrowdown)="mover(1, $event)"
        (keydown.arrowup)="mover(-1, $event)"
        (keydown.enter)="aoEnter($event)"
        (keydown.escape)="aoEsc($event)"
        (blur)="aberto.set(false)"
        class="w-full h-10 px-3 text-sm bg-graphite-50 border text-white placeholder-slate-500 focus:outline-none focus:border-[var(--ink)] transition"
        [class.border-slate-300]="!invalido()"
        [class.border-rose-500]="invalido()"
      />
      @if (aberto()) {
        <!-- mousedown no container: clicar na barra de rolagem não tira o foco do campo (o blur fecharia a lista) -->
        <div [id]="idLista" (mousedown)="$event.preventDefault()" class="absolute z-20 left-0 right-0 mt-1 max-h-48 overflow-y-auto border border-slate-300 bg-graphite-50 shadow-lg" role="listbox">
          @for (a of filtrados(); track a.id; let i = $index) {
            <!-- mousedown (não click): o blur do campo fecharia a lista antes do clique -->
            <button
              type="button"
              role="option"
              [id]="idOpcao(i)"
              [attr.aria-selected]="i === destaque()"
              [class.bg-white/10]="i === destaque()"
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
  /** Item destacado da lista (-1 = nenhum). Enter só escolhe um item destacado. */
  readonly destaque = signal(-1);

  private static seq = 0;
  readonly idLista = `seletor-apto-${++SeletorApartamentoComponent.seq}-lista`;
  idOpcao(i: number): string {
    return `${this.idLista}-op-${i}`;
  }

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
    this.destaque.set(-1);
    this.aberto.set(true);
  }

  /** Digitar destaca o 1º resultado; busca vazia não destaca nada. */
  aoDigitar(v: string) {
    this.busca.set(v);
    this.destaque.set(v.trim() && this.filtrados().length ? 0 : -1);
  }

  mover(passo: number, ev: Event) {
    ev.preventDefault();
    if (!this.aberto()) this.aberto.set(true);
    const n = this.filtrados().length;
    if (!n) return;
    const atual = this.destaque();
    this.destaque.set(atual < 0 ? (passo > 0 ? 0 : n - 1) : (atual + passo + n) % n);
  }

  /** Enter nunca escolhe "o primeiro" sozinho: foco + Enter com a busca vazia não troca a unidade. */
  aoEnter(ev: Event) {
    ev.preventDefault();
    const a = this.filtrados()[this.destaque()];
    if (this.aberto() && a) this.escolher(a.id);
  }

  escolher(id: number) {
    this.valorChange.emit(id);
    this.aberto.set(false);
  }

  /** Esc com a lista aberta fecha só a lista (o drawer por baixo fica). */
  aoEsc(ev: Event) {
    if (!this.aberto()) return;
    ev.preventDefault();
    this.aberto.set(false);
  }
}
