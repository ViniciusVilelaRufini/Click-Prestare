import { Component, Input, OnChanges, OnDestroy, inject, signal } from '@angular/core';
import { Observable, Subject, Subscription, concat, of, timer } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { FotoVereditoService, ParaFotoVeredito } from './foto-veredito.service';

export const TEXTO_MENOR_SEM_CONFERENCIA = 'Menor de idade: sem conferência automática; confira a foto você mesmo';
export const TEXTO_CONFERINDO_FOTO = 'Conferindo a foto…';
export const TEXTO_NAO_CONFERIU = 'Não consegui conferir a foto agora; confira você mesmo.';
/** Espera antes de conferir: a foto que chega logo depois cancela esta. */
export const ESPERA_CONFERENCIA_MS = 400;

type EstadoTela = 'vazio' | 'menor' | 'conferindo' | 'boa' | 'ruim' | 'nao_verificado';
interface Situacao { estado: EstadoTela; texto: string }
interface Entrada { foto: string | null; para: ParaFotoVeredito; menor: boolean }

const VAZIO: Situacao = { estado: 'vazio', texto: '' };

/**
 * Veredito da foto ao lado da prévia, nas telas de cadastro do console.
 * Só avisa: nunca desabilita o "Salvar" nem mexe no formulário.
 */
@Component({
  selector: 'app-foto-veredito',
  standalone: true,
  template: `
    @switch (situacao().estado) {
      @case ('menor') {
        <p data-foto-veredito="menor" class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{{ situacao().texto }}</p>
      }
      @case ('conferindo') {
        <p data-foto-veredito="conferindo" class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{{ situacao().texto }}</p>
      }
      @case ('boa') {
        <p data-foto-veredito="boa" class="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-1">{{ '✓ ' + situacao().texto }}</p>
      }
      @case ('ruim') {
        <p data-foto-veredito="ruim" class="text-[11px] font-semibold text-amber-700 dark:text-amber-400 mt-1">{{ '! ' + situacao().texto }}</p>
      }
      @case ('nao_verificado') {
        <p data-foto-veredito="nao_verificado" class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{{ situacao().texto }}</p>
      }
    }
  `,
})
export class FotoVereditoComponent implements OnChanges, OnDestroy {
  private readonly api = inject(FotoVereditoService);

  @Input() foto: string | null = null;
  @Input() para: ParaFotoVeredito = 'morador';
  @Input() menor = false;

  readonly situacao = signal<Situacao>(VAZIO);

  private readonly entrada$ = new Subject<Entrada>();
  private readonly sub: Subscription;

  constructor() {
    this.sub = this.entrada$
      .pipe(
        distinctUntilChanged((a, b) => a.foto === b.foto && a.para === b.para && a.menor === b.menor),
        switchMap((e) => this.avaliar(e)),
      )
      .subscribe((s) => this.situacao.set(s));
  }

  ngOnChanges(): void {
    this.entrada$.next({ foto: this.foto ?? null, para: this.para, menor: !!this.menor });
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
  }

  private avaliar(e: Entrada): Observable<Situacao> {
    // Foto já salva (URL) ou vazia: nada a conferir aqui.
    if (!e.foto || !e.foto.startsWith('data:image/')) return of(VAZIO);
    // Decisão do dono (16/12): menor de 18 não vai à conferência automática.
    if (e.menor) return of({ estado: 'menor', texto: TEXTO_MENOR_SEM_CONFERENCIA });
    const foto = e.foto;
    return concat(
      of<Situacao>({ estado: 'conferindo', texto: TEXTO_CONFERINDO_FOTO }),
      timer(ESPERA_CONFERENCIA_MS).pipe(
        switchMap(() => this.api.conferir(foto, e.para)),
        map((v): Situacao => ({ estado: v.estado, texto: v.texto ?? '' })),
        // 413, 429, rede: não bloqueia, só diz que não conferiu.
        catchError(() => of<Situacao>({ estado: 'nao_verificado', texto: TEXTO_NAO_CONFERIU })),
      ),
    );
  }
}
