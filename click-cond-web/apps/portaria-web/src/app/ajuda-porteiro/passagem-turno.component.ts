import { ChangeDetectionStrategy, Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { diaMesSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { ToastService } from '../shared/toast.service';
import { AjudaPorteiroService, PainelTurno, Passagem } from './ajuda-porteiro.service';

/** Gaveta "Passagem de turno": o que ficou pendente, o recado para o próximo e as passagens anteriores. */
@Component({
  selector: 'app-passagem-turno',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ps-scrim on z-[80]" (click)="fechar.emit()">
      <aside class="ps-drawer on !w-[min(640px,100%)]" role="dialog" aria-modal="true" aria-labelledby="titulo-turno" (click)="$event.stopPropagation()">
        <div class="ps-drawer-head !px-5 !py-4 gap-3">
          <div class="min-w-0">
            <h2 id="titulo-turno" class="ps-h2">Passagem de turno</h2>
            <p class="ps-cap mt-1">O que fica para quem assume a portaria</p>
          </div>
          <button type="button" class="ps-ibtn shrink-0" aria-label="Fechar" (click)="fechar.emit()">
            <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <div class="ps-drawer-body !p-5 custom-scrollbar">
          @if (painel(); as p) {
            <div class="grid grid-cols-2 min-[480px]:grid-cols-3 gap-px bg-[var(--line-100)] border border-[var(--line-100)]">
              @for (b of blocos(); track b.rotulo) {
                <div class="bg-[var(--bg-200)] px-3 py-3 min-w-0" data-teste="turno-numero">
                  <span class="flex items-center gap-2">
                    @if (b.atencao) { <span class="ps-dot ps-dot-warn shrink-0" aria-hidden="true"></span> }
                    <b class="font-display font-medium text-2xl leading-none tabular-nums">{{ b.valor }}</b>
                  </span>
                  <span class="ps-cap block mt-1.5 leading-tight">{{ b.rotulo }}</span>
                </div>
              }
            </div>

            <section aria-labelledby="turno-resumo">
              <div class="flex items-center justify-between gap-3 mb-2">
                <h3 id="turno-resumo" class="ps-label">Resumo</h3>
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="resumir()" [disabled]="resumindo()" [attr.aria-busy]="resumindo()">
                  {{ resumindo() ? 'Escrevendo…' : 'Resumir com IA' }}
                </button>
              </div>
              <p class="text-sm leading-relaxed" data-teste="turno-texto" aria-live="polite">{{ textoIa() ?? p.texto }}</p>
              @if (avisoIa(); as a) { <p class="ps-cap mt-1.5">{{ a }}</p> }
            </section>

            @for (g of grupos(); track g.titulo) {
              <section>
                <h3 class="ps-label mb-1">{{ g.titulo }}</h3>
                <ul>
                  @for (l of g.linhas; track $index) { <li class="text-sm py-1.5 border-b border-[var(--line-100)] break-words">{{ l }}</li> }
                </ul>
                @if (g.resto) { <p class="ps-cap mt-1.5">e mais {{ g.resto }}</p> }
              </section>
            }

            <section>
              <label for="turno-recado" class="ps-label block mb-2">Recado para o próximo porteiro</label>
              <textarea id="turno-recado" rows="4" maxlength="1000" [ngModel]="recado()" (ngModelChange)="recado.set($event)"
                        placeholder="Ex.: a chave do salão está com o zelador"
                        class="w-full px-3 py-2 border bg-[var(--bg-200)] text-sm"></textarea>
            </section>

            @if (p.passagens.length) {
              <section>
                <h3 class="ps-label mb-1">Passagens anteriores</h3>
                <ul>
                  @for (x of p.passagens; track x.id) {
                    <li class="py-3 border-b border-[var(--line-100)]" data-teste="passagem">
                      <p class="text-sm font-medium">{{ x.nome }} · {{ quando(x.criado_em) }}</p>
                      @if (x.recado) { <p class="text-sm mt-1 whitespace-pre-line break-words">{{ x.recado }}</p> }
                      <p class="ps-cap mt-1 break-words">{{ x.resumo }}</p>
                    </li>
                  }
                </ul>
              </section>
            }
          } @else if (erro()) {
            <div class="ps-empty" role="alert">
              <p class="text-sm">Falha ao carregar a passagem de turno.</p>
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()">Tentar de novo</button>
            </div>
          } @else {
            <div class="ps-empty"><p class="text-sm">Carregando…</p></div>
          }
        </div>

        <div class="ps-drawer-foot">
          <button type="button" class="ps-btn ps-btn-sec" (click)="fechar.emit()">Cancelar</button>
          <button type="button" class="ps-btn" data-teste="turno-passar" (click)="passar()" [disabled]="!painel() || salvando()" [attr.aria-busy]="salvando()">
            {{ salvando() ? 'Gravando…' : 'Passar o turno' }}
          </button>
        </div>
      </aside>
    </div>
  `,
})
export class PassagemTurnoComponent implements OnInit {
  private readonly api = inject(AjudaPorteiroService);
  private readonly toast = inject(ToastService);
  readonly fechar = output<void>();
  readonly passou = output<Passagem>();

  protected readonly painel = signal<PainelTurno | null>(null);
  protected readonly erro = signal(false);
  protected readonly textoIa = signal<string | null>(null);
  protected readonly avisoIa = signal<string | null>(null);
  protected readonly resumindo = signal(false);
  protected readonly salvando = signal(false);
  protected readonly recado = signal('');

  protected readonly blocos = computed(() => {
    const n = this.painel()?.numeros;
    if (!n) return [];
    return [
      { rotulo: 'Visitantes dentro', valor: `${n.visitantesDentro}`, atencao: false },
      { rotulo: 'Prestadores dentro', valor: `${n.prestadoresDentro}`, atencao: false },
      { rotulo: 'Sem saída registrada', valor: `${n.semSaida}`, atencao: n.semSaida > 0 },
      { rotulo: n.encomendasParadas ? `Encomendas (${n.encomendasParadas} há mais de 3 dias)` : 'Encomendas aguardando', valor: `${n.encomendas}`, atencao: n.encomendasParadas > 0 },
      { rotulo: n.ocorrenciasVencidas ? `Ocorrências (${n.ocorrenciasVencidas} com prazo vencido)` : 'Ocorrências abertas', valor: `${n.ocorrencias}`, atencao: n.ocorrenciasVencidas > 0 },
      { rotulo: 'Aparelhos fora do ar', valor: `${n.aparelhosFora}/${n.aparelhos}`, atencao: n.aparelhosFora > 0 },
    ];
  });

  protected readonly grupos = computed(() => {
    const p = this.painel();
    if (!p) return [];
    const pessoa = (verbo: string) => (x: { nome: string; unidade: string; quando: string }) =>
      [x.nome, x.unidade, x.quando ? `${verbo} ${this.quando(x.quando)}` : ''].filter(Boolean).join(' · ');
    return [
      { titulo: 'Autorização terminada, sem saída', linhas: p.semSaida.map(pessoa('entrou')), total: p.numeros.semSaida },
      { titulo: 'Esperados nas próximas 12 horas', linhas: p.esperados.map(pessoa('a partir de')), total: p.numeros.esperados },
      { titulo: 'Aparelhos fora do ar', linhas: p.aparelhosFora, total: p.numeros.aparelhosFora },
    ]
      .filter((g) => g.linhas.length)
      .map((g) => ({ ...g, resto: Math.max(0, g.total - g.linhas.length) }));
  });

  ngOnInit(): void {
    this.carregar();
  }

  protected quando(iso: string): string {
    return `${diaMesSaoPaulo(iso)} ${horaSaoPaulo(iso)}`;
  }

  protected carregar(): void {
    this.erro.set(false);
    this.api.turno().subscribe({ next: (p) => this.painel.set(p), error: () => this.erro.set(true) });
  }

  protected resumir(): void {
    if (this.resumindo()) return;
    this.resumindo.set(true);
    this.avisoIa.set(null);
    this.api.resumoTurno().subscribe({
      next: (r) => {
        this.textoIa.set(r.ia ? r.texto : null);
        this.avisoIa.set(r.ia ? 'Escrito pela IA com os números conferidos pelo sistema.' : 'A IA não respondeu agora; este é o resumo do sistema.');
        this.resumindo.set(false);
      },
      error: () => {
        this.avisoIa.set('A IA não respondeu agora; este é o resumo do sistema.');
        this.resumindo.set(false);
      },
    });
  }

  protected passar(): void {
    if (this.salvando()) return;
    this.salvando.set(true);
    this.api.passarTurno(this.recado().trim()).subscribe({
      next: (p) => {
        this.salvando.set(false);
        this.toast.success('Passagem de turno gravada.');
        this.passou.emit(p);
        this.fechar.emit();
      },
      error: (e) => {
        this.salvando.set(false);
        this.toast.error(e?.error?.message ?? 'Não foi possível gravar a passagem de turno. Tente de novo.');
      },
    });
  }
}
