import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ToastService } from '../shared/toast.service';
import { AjudaPorteiroService, AvisoPorteiro } from './ajuda-porteiro.service';

const RECARGA_MS = 60_000;

/** "Vale conferir" do Dashboard: quem não saiu, prestador fora do habitual, tentativas negadas. Só informa. */
@Component({
  selector: 'app-avisos-porteiro',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (avisos().length) {
      <section class="ps-panel mt-5" aria-labelledby="titulo-avisos-porteiro" data-teste="avisos-porteiro">
        <div class="ps-panel-head">
          <h2 id="titulo-avisos-porteiro" class="ps-h2">Vale conferir</h2>
          <span class="ps-tag"><span class="ps-dot ps-dot-warn"></span>{{ avisos().length }} {{ avisos().length === 1 ? 'aviso' : 'avisos' }}</span>
        </div>
        <ul>
          @for (a of visiveis(); track a.chave) {
            <li class="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-[var(--line-100)] last:border-b-0" data-teste="aviso-porteiro">
              <span class="ps-dot shrink-0" [class.ps-dot-danger]="a.tipo === 'negadas'" [class.ps-dot-warn]="a.tipo !== 'negadas'" aria-hidden="true"></span>
              <div class="min-w-0 flex-1 basis-60">
                <p class="text-sm font-medium break-words">{{ a.titulo }}</p>
                <p class="ps-cap mt-0.5 break-words">{{ a.texto }}</p>
              </div>
              @if (a.idVisita) {
                <a class="ps-btn ps-btn-sec ps-btn-sm" [routerLink]="a.prestador ? '/prestadores' : '/visitantes'" [queryParams]="{ ficha: a.idVisita }" [attr.aria-label]="'Abrir a ficha: ' + a.titulo">Ficha</a>
              }
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="visto(a)" [attr.aria-label]="'Marcar como visto: ' + a.titulo">Visto</button>
            </li>
          }
        </ul>
        @if (avisos().length > limite) {
          <button type="button" class="ps-btn ps-btn-ghost ps-btn-sm m-3" (click)="todos.set(!todos())">
            {{ todos() ? 'Mostrar menos' : 'Ver todos (' + avisos().length + ')' }}
          </button>
        }
      </section>
    }
  `,
})
export class AvisosPorteiroComponent implements OnInit, OnDestroy {
  private readonly api = inject(AjudaPorteiroService);
  private readonly toast = inject(ToastService);
  protected readonly limite = 3;
  protected readonly avisos = signal<AvisoPorteiro[]>([]);
  protected readonly todos = signal(false);
  private recarga?: ReturnType<typeof setInterval>;
  /** "Visto" ainda em voo: a recarga que saiu antes dele não traz o aviso de volta. */
  private readonly escondidos = new Set<string>();

  protected visiveis(): AvisoPorteiro[] {
    return this.todos() ? this.avisos() : this.avisos().slice(0, this.limite);
  }

  ngOnInit(): void {
    this.carregar();
    this.recarga = setInterval(() => this.carregar(), RECARGA_MS);
  }

  ngOnDestroy(): void {
    clearInterval(this.recarga);
  }

  protected carregar(): void {
    // Falha não apaga o que já está na tela; a próxima recarga tenta de novo.
    this.api.avisos().subscribe({
      next: (l) => this.avisos.set((Array.isArray(l) ? l : []).filter((a) => !this.escondidos.has(a.chave))),
      error: () => undefined,
    });
  }

  protected visto(a: AvisoPorteiro): void {
    this.escondidos.add(a.chave);
    this.avisos.update((l) => l.filter((x) => x.chave !== a.chave));
    this.api.visto(a.chave).subscribe({
      next: () => this.escondidos.delete(a.chave),
      error: () => {
        this.escondidos.delete(a.chave);
        this.toast.error('Não foi possível marcar como visto. Tente de novo.');
        this.carregar();
      },
    });
  }
}
