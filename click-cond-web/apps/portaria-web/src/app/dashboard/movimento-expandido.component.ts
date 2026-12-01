import { Component, OnDestroy, OnInit, computed, inject, output, signal } from '@angular/core';
import { DashboardApi, CategoriaMovimento, EventoMovimento, MetodoMovimento, MovimentoHoje } from './dashboard.service';
import { InterfoneStore } from '../interfone/interfone.store';
import { NetworkStatusService } from '../core/network-status.service';
import { horaSaoPaulo } from '../core/sao-paulo-time';
import { SlideIndicatorDirective } from '../shared/slide-indicator.directive';
import {
  CATEGORIAS,
  COR_CATEGORIA,
  ROTULO_CATEGORIA,
  ROTULO_CATEGORIA_UM,
  ROTULO_METODO,
  comparacaoMovimento,
  eventoParaFicha,
  filtrarEventosMovimento,
  graficoMovimento,
} from './movimento-expandido.util';

/** Recarga com o painel aberto. */
const RECARGA_MS = 60_000;
/** Linhas da linha do tempo desenhadas por vez ("Mostrar mais" acrescenta). */
const PAGINA = 150;

/**
 * Painel expandido "Movimento de hoje" (01/12): gráfico por hora com entradas e saídas por tipo,
 * comparação com ontem e com a média de 7 dias no mesmo horário, pico, a linha do tempo de todas as
 * passagens de hoje (filtros e busca; o clique abre a ficha) e as unidades que mais receberam gente.
 * Sem zone.js: tudo que chega por callback grava em signal.
 */
@Component({
  selector: 'app-movimento-expandido',
  standalone: true,
  imports: [SlideIndicatorDirective],
  template: `
    <div class="ps-scrim on z-[80]" (click)="fechar.emit()">
      <aside class="ps-drawer on !w-[min(1000px,100%)]" role="dialog" aria-modal="true" aria-labelledby="titulo-movimento-exp"
             (click)="$event.stopPropagation()">
        <div class="ps-drawer-head !px-5 !py-4 gap-3">
          <div class="min-w-0">
            <h2 id="titulo-movimento-exp" class="ps-h2">Movimento de hoje</h2>
            <p class="ps-cap mt-1">Entradas e saídas por hora, tipo e método · horário de Brasília</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()" [disabled]="carregando()">
              {{ carregando() && dados() ? 'Atualizando…' : 'Atualizar' }}
            </button>
            <button type="button" class="ps-ibtn" aria-label="Fechar" (click)="fechar.emit()">
              <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        </div>

        <div class="ps-drawer-body !p-0 !gap-0 custom-scrollbar">
          @if (!dados()) {
            @if (erro()) {
              <div class="ps-empty">
                <p class="text-sm">{{ erro() }}</p>
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()">Tentar de novo</button>
              </div>
            } @else {
              <div class="ps-empty"><p class="text-sm">Carregando o movimento de hoje…</p></div>
            }
          } @else {
            @if (erro()) {
              <p class="px-5 py-2 text-sm border-b border-[var(--line-100)]" role="status" [style.color]="'var(--signal-danger)'">{{ erro() }}</p>
            }

            <!-- Tipos (valem para o gráfico, a comparação e a linha do tempo) -->
            <div class="px-5 pt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Tipos de pessoa">
              @for (c of categoriasVisiveis(); track c) {
                <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" [class.opacity-50]="!categorias().includes(c)"
                        [style.border-color]="categorias().includes(c) ? 'var(--ink)' : null"
                        [attr.aria-pressed]="categorias().includes(c)" (click)="alternarCategoria(c)">
                  <span class="inline-block w-2.5 h-2.5 mr-1.5 align-middle border border-[var(--line-200)]"
                        [style.background]="categorias().includes(c) ? cor[c] : 'transparent'"></span>
                  {{ rotuloCategoria[c] }}
                </button>
              }
            </div>

            <!-- Comparação -->
            @if (comparacao(); as k) {
              <div class="mx-5 mt-4 grid grid-cols-2 min-[700px]:grid-cols-5 gap-px bg-[var(--line-100)] border border-[var(--line-100)]">
                <div class="bg-[var(--bg-200)] px-4 py-3">
                  <b class="block font-display font-medium text-2xl tabular-nums">{{ k.entradas }}</b><span class="ps-cap">entradas de {{ k.tipos }}</span>
                </div>
                <div class="bg-[var(--bg-200)] px-4 py-3">
                  <b class="block font-display font-medium text-2xl tabular-nums">{{ k.saidas }}</b><span class="ps-cap">saídas</span>
                </div>
                <div class="bg-[var(--bg-200)] px-4 py-3">
                  <b class="block font-display font-medium text-2xl tabular-nums">{{ variacaoTexto(k.variacaoOntem) }}</b>
                  <span class="ps-cap">vs ontem até {{ d().horaAtual }}h ({{ k.ontemAteAgora }})</span>
                </div>
                <div class="bg-[var(--bg-200)] px-4 py-3">
                  <b class="block font-display font-medium text-2xl tabular-nums">{{ variacaoTexto(k.variacaoMedia) }}</b>
                  <span class="ps-cap">vs média 7 dias até {{ d().horaAtual }}h ({{ k.mediaAteAgora }})</span>
                </div>
                <div class="bg-[var(--bg-200)] px-4 py-3 col-span-2 min-[700px]:col-span-1">
                  <b class="block font-display font-medium text-2xl tabular-nums">{{ k.pico ? k.pico.hora + 'h' : '—' }}</b>
                  <span class="ps-cap">horário de pico{{ k.pico ? ' (' + k.pico.total + ')' : '' }}</span>
                </div>
              </div>
            }

            <!-- Gráfico -->
            @if (grafico(); as g) {
              <div class="px-5 pt-4">
                <!-- No celular o gráfico rola dentro do quadro (a página não ganha rolagem lateral). -->
                <div class="overflow-x-auto">
                <svg [attr.viewBox]="g.viewBox" width="100%" role="img" class="block min-w-[560px]"
                     [attr.aria-label]="'Entradas e saídas por hora hoje: ' + (comparacao()?.entradas ?? 0) + ' entradas e ' + (comparacao()?.saidas ?? 0) + ' saídas'">
                  <line x1="0" [attr.x2]="g.largura" [attr.y1]="g.topo" [attr.y2]="g.topo" stroke="var(--line-100)" />
                  <line x1="0" [attr.x2]="g.largura" [attr.y1]="g.base" [attr.y2]="g.base" stroke="var(--line-100)" />
                  <text [attr.x]="g.largura" [attr.y]="g.topo - 4" text-anchor="end" font-size="11" fill="var(--ink-subtle)">{{ g.maximo }}</text>
                  <line [attr.x1]="g.horas[d().horaAtual].meio" [attr.x2]="g.horas[d().horaAtual].meio" [attr.y1]="g.topo" [attr.y2]="g.base"
                        stroke="var(--line-200)" stroke-dasharray="1 3" />
                  @for (b of g.horas; track b.h) {
                    @for (s of b.entradas; track s.categoria) {
                      <rect [attr.x]="b.xEntrada" [attr.y]="s.y" [attr.width]="g.larguraBarra" [attr.height]="s.altura" [attr.fill]="cor[s.categoria]" />
                    }
                    @for (s of b.saidas; track s.categoria) {
                      <rect [attr.x]="b.xSaida" [attr.y]="s.y" [attr.width]="g.larguraBarra" [attr.height]="s.altura" [attr.fill]="cor[s.categoria]" fill-opacity="0.3" [attr.stroke]="cor[s.categoria]" stroke-width="1" />
                    }
                    @if (b.rotulo) {
                      <text [attr.x]="b.meio" [attr.y]="g.base + 16" text-anchor="middle" font-size="11" fill="var(--ink-subtle)">{{ b.h }}h</text>
                    }
                    <rect [attr.x]="b.xEntrada - 3" [attr.y]="g.topo" [attr.width]="g.larguraBarra * 2 + 6" [attr.height]="g.base - g.topo" fill="transparent">
                      <title>{{ b.h }}h — {{ b.totalEntradas }} {{ b.totalEntradas === 1 ? 'entrada' : 'entradas' }}, {{ b.totalSaidas }} {{ b.totalSaidas === 1 ? 'saída' : 'saídas' }} · ontem {{ b.ontem }} · média 7 dias {{ b.media }}</title>
                    </rect>
                  }
                  <path [attr.d]="g.linhaMedia" fill="none" stroke="var(--ink-muted)" stroke-width="1.5" stroke-dasharray="2 3" />
                  <path [attr.d]="g.linhaOntem" fill="none" stroke="var(--ink-subtle)" stroke-width="1.5" stroke-dasharray="6 4" />
                </svg>
                </div>
                <div class="flex flex-wrap gap-x-4 gap-y-1 mt-2 ps-cap">
                  <span><span class="inline-block w-3 h-2.5 mr-1 align-middle bg-[var(--ink-muted)]"></span>Entradas</span>
                  <span><span class="inline-block w-3 h-2.5 mr-1 align-middle bg-[var(--ink-muted)] opacity-40"></span>Saídas</span>
                  <span><svg width="18" height="8" class="inline align-middle mr-1" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" stroke="var(--ink-subtle)" stroke-width="1.5" stroke-dasharray="6 4"/></svg>Ontem</span>
                  <span><svg width="18" height="8" class="inline align-middle mr-1" aria-hidden="true"><line x1="0" x2="18" y1="4" y2="4" stroke="var(--ink-muted)" stroke-width="1.5" stroke-dasharray="2 3"/></svg>Média 7 dias</span>
                </div>
              </div>
            }

            <div class="grid grid-cols-1 min-[900px]:grid-cols-[minmax(0,1fr)_260px] gap-5 px-5 py-4 items-start">
              <!-- Linha do tempo -->
              <section aria-labelledby="titulo-linha-tempo" class="ps-panel min-w-0">
                <div class="ps-panel-head !min-h-0 !py-3 !px-4">
                  <h3 id="titulo-linha-tempo" class="ps-label">Linha do tempo de hoje</h3>
                  <span class="ps-cap">{{ eventosFiltrados().length }} de {{ d().eventos.length }}{{ d().truncado ? '+' : '' }}</span>
                </div>
                <div class="px-4 py-3 flex flex-wrap items-center gap-2 border-b border-[var(--line-100)]">
                  <label class="ps-field flex-1 min-w-[180px] !h-[34px]">
                    <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
                    <input type="search" placeholder="Buscar por nome ou unidade" aria-label="Buscar na linha do tempo"
                           [value]="busca()" (input)="busca.set($any($event.target).value); limite.set(pagina)" />
                  </label>
                  <div class="ps-seg" role="group" aria-label="Entrada ou saída" [psSlideIndicator]="'x'" psSlideInd=".ps-seg-pill">
                    <span class="ps-seg-pill" aria-hidden="true"></span>
                    <button type="button" class="!h-[32px] !px-2.5" [class.on]="direcao() === 'todas'" [attr.aria-pressed]="direcao() === 'todas'" (click)="direcao.set('todas')">Ambas</button>
                    <button type="button" class="!h-[32px] !px-2.5" [class.on]="direcao() === 'entrada'" [attr.aria-pressed]="direcao() === 'entrada'" (click)="direcao.set('entrada')">Entradas</button>
                    <button type="button" class="!h-[32px] !px-2.5" [class.on]="direcao() === 'saida'" [attr.aria-pressed]="direcao() === 'saida'" (click)="direcao.set('saida')">Saídas</button>
                  </div>
                  <label class="ps-field !h-[34px] min-w-[150px]">
                    <select aria-label="Método" [value]="metodo()" (change)="metodo.set($any($event.target).value)">
                      <option value="todos">Todos os métodos</option>
                      @for (m of metodosDisponiveis(); track m.valor) { <option [value]="m.valor">{{ m.rotulo }}</option> }
                    </select>
                  </label>
                </div>
                @if (!d().eventos.length) {
                  <div class="ps-empty"><p class="text-sm font-medium">Nenhuma entrada ou saída registrada hoje.</p></div>
                } @else if (!eventosFiltrados().length) {
                  <div class="ps-empty"><p class="text-sm">Nada encontrado com estes filtros.</p></div>
                } @else {
                  <ul>
                    @for (e of eventosVisiveis(); track e.chave) {
                      <li role="button" tabindex="0" class="ps-ev" [style.--tom]="e.direcao === 'entrada' ? 'var(--signal-ok)' : 'var(--ink-subtle)'"
                          [title]="'Abrir a ficha de ' + e.nome" (click)="abrir(e)"
                          (keydown.enter)="abrir(e)" (keydown.space)="$event.preventDefault(); abrir(e)">
                        <div class="ps-ev-foto" aria-hidden="true">
                          <span class="ps-ev-ini">{{ (e.nome || '?').substring(0, 1).toUpperCase() }}</span>
                          @if (fotoDe(e); as url) { <img [src]="url" alt="" (error)="$any($event.target).hidden = true" /> }
                        </div>
                        <div class="ps-ev-corpo">
                          <span class="ps-ev-dir"><span class="ps-ev-ponto"></span>{{ e.direcao === 'entrada' ? 'Entrada' : 'Saída' }}</span>
                          <div class="min-w-0 flex-1">
                            <p class="text-sm truncate">{{ e.nome }}@if (e.unidade) { <span class="text-[var(--ink-muted)]"> · {{ e.unidade }}</span> }</p>
                            <p class="ps-ev-meta">{{ hora(e.quando) }} · {{ rotuloUm[e.categoria] }} · {{ e.metodoLabel }}</p>
                          </div>
                        </div>
                      </li>
                    }
                  </ul>
                  @if (eventosFiltrados().length > limite()) {
                    <div class="px-4 py-3 border-t border-[var(--line-100)] text-center">
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="limite.set(limite() + pagina)">
                        Mostrar mais ({{ eventosFiltrados().length - limite() }})
                      </button>
                    </div>
                  }
                }
              </section>

              <!-- Unidades que mais receberam gente -->
              <section aria-labelledby="titulo-top-unidades" class="ps-panel">
                <div class="ps-panel-head !min-h-0 !py-3 !px-4">
                  <h3 id="titulo-top-unidades" class="ps-label">Unidades que mais receberam hoje</h3>
                </div>
                @for (u of d().topUnidades; track u.unidade; let i = $index) {
                  <div class="flex items-center gap-3 px-4 py-2.5 border-b border-[var(--line-100)] last:border-b-0">
                    <span class="font-display text-lg tabular-nums w-5 text-[var(--ink-subtle)]">{{ i + 1 }}</span>
                    <div class="min-w-0 flex-1">
                      <p class="text-sm font-medium truncate">{{ u.unidade || 'Unidade' }}</p>
                      <div class="h-1 mt-1.5 bg-[var(--bg-300)]">
                        <div class="h-1 bg-[var(--brand)]" [style.width.%]="(u.total / (d().topUnidades[0].total || 1)) * 100"></div>
                      </div>
                    </div>
                    <span class="text-sm tabular-nums">{{ u.total }}</span>
                    @if (interfone.ativo() && u.idApartamento != null) {
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" [attr.aria-label]="'Ligar para ' + u.unidade" (click)="ligar(u)">Ligar</button>
                    }
                  </div>
                } @empty {
                  <p class="px-4 py-5 text-sm text-center text-[var(--ink-muted)]">Nenhuma unidade recebeu visitas hoje.</p>
                }
                <p class="ps-cap px-4 py-2.5 border-t border-[var(--line-100)]">Visitantes, prestadores e entregas (moradores não contam).</p>
              </section>
            </div>
          }
        </div>

        <div class="ps-drawer-foot !justify-between !py-3 ps-cap">
          <span>Clique numa passagem para abrir a ficha</span>
          <span class="hidden sm:inline">Esc ou clique fora para fechar</span>
        </div>
      </aside>
    </div>
  `,
})
export class MovimentoExpandidoComponent implements OnInit, OnDestroy {
  private readonly api = inject(DashboardApi);
  readonly interfone = inject(InterfoneStore);
  private readonly network = inject(NetworkStatusService, { optional: true });

  readonly fechar = output<void>();
  /** Evento no formato da ficha do dashboard (a mesma gaveta de "Últimos eventos"). */
  readonly abrirFicha = output<any>();

  readonly dados = signal<MovimentoHoje | null>(null);
  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);
  /**
   * Abre só com visitantes: o painel abre do cartão "Movimento de hoje", que conta visitantes, e o
   * número do topo bate com ele. O porteiro amplia pelos chips (o rótulo diz os tipos somados).
   */
  readonly categorias = signal<CategoriaMovimento[]>(['visitante']);
  readonly direcao = signal<'todas' | 'entrada' | 'saida'>('todas');
  readonly metodo = signal<'todos' | MetodoMovimento>('todos');
  readonly busca = signal('');
  readonly pagina = PAGINA;
  readonly limite = signal(PAGINA);

  readonly cor = COR_CATEGORIA;
  readonly rotuloCategoria = ROTULO_CATEGORIA;
  readonly rotuloUm = ROTULO_CATEGORIA_UM;

  /** Só para o template, depois do @if (dados()). */
  readonly d = computed(() => this.dados() as MovimentoHoje);

  readonly temMoradores = computed(() => {
    const d = this.dados();
    if (!d) return false;
    return d.entradas.morador.some((v) => v > 0) || d.saidas.morador.some((v) => v > 0) || d.eventos.some((e) => e.categoria === 'morador');
  });
  readonly categoriasVisiveis = computed(() => CATEGORIAS.filter((c) => c !== 'morador' || this.temMoradores()));

  readonly comparacao = computed(() => {
    const d = this.dados();
    return d ? comparacaoMovimento(d, this.categorias()) : null;
  });
  readonly grafico = computed(() => {
    const d = this.dados();
    return d ? graficoMovimento(d, this.categorias()) : null;
  });

  /** Métodos presentes nas passagens dos tipos escolhidos, na ordem em que aparecem. */
  readonly metodosDisponiveis = computed(() => {
    const vistos = new Set<MetodoMovimento>();
    for (const e of this.dados()?.eventos ?? []) if (this.categorias().includes(e.categoria)) vistos.add(e.metodo);
    return [...vistos].map((valor) => ({ valor, rotulo: ROTULO_METODO[valor] ?? valor }));
  });

  readonly eventosFiltrados = computed<EventoMovimento[]>(() =>
    filtrarEventosMovimento(this.dados()?.eventos ?? [], {
      categorias: this.categorias(),
      direcao: this.direcao(),
      metodo: this.metodo(),
      busca: this.busca(),
    }),
  );
  readonly eventosVisiveis = computed(() => this.eventosFiltrados().slice(0, this.limite()));

  private recarga?: ReturnType<typeof setInterval>;

  ngOnInit(): void {
    this.carregar();
    this.recarga = setInterval(() => this.carregar(), RECARGA_MS);
  }

  ngOnDestroy(): void {
    if (this.recarga) clearInterval(this.recarga);
  }

  carregar(): void {
    this.carregando.set(true);
    this.api.movimentoHoje().subscribe({
      next: (d) => {
        this.dados.set(d);
        this.erro.set(null);
        this.carregando.set(false);
      },
      error: (e) => {
        // Uma recarga que falha não apaga o que já está na tela.
        this.erro.set(this.network?.getFriendlyErrorMessage(e, 'Falha ao carregar o movimento de hoje') ?? 'Falha ao carregar o movimento de hoje');
        this.carregando.set(false);
      },
    });
  }

  alternarCategoria(c: CategoriaMovimento): void {
    const atual = this.categorias();
    if (atual.includes(c)) {
      if (atual.length === 1) return; // ao menos um tipo
      this.categorias.set(atual.filter((x) => x !== c));
    } else {
      this.categorias.set(CATEGORIAS.filter((x) => x === c || atual.includes(x)));
    }
    this.limite.set(PAGINA);
  }

  variacaoTexto(v: number | null): string {
    if (v === null) return '—';
    return `${v > 0 ? '+' : ''}${v}%`;
  }

  hora(iso: string): string {
    return horaSaoPaulo(iso);
  }

  fotoDe(e: EventoMovimento): string | null {
    return (e.foto && this.dados()?.fotos?.[e.foto]) || null;
  }

  abrir(e: EventoMovimento): void {
    this.abrirFicha.emit(eventoParaFicha(e, this.dados()?.fotos ?? {}));
  }

  ligar(u: { idApartamento: number | null; unidade: string }): void {
    if (u.idApartamento == null || !this.interfone.ativo()) return;
    void this.interfone.ligar(u.idApartamento, u.unidade || 'Unidade');
  }
}
