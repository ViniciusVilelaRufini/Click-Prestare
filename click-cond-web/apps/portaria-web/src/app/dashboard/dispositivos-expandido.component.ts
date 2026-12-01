import { Component, OnDestroy, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { diaMesSaoPaulo, diaSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { DashboardApi, DispositivoPainel, DispositivosDashboard, EstadoDispositivo } from './dashboard.service';
import { quandoComHaQuanto, rotuloEstado, rotuloEvento } from './dispositivos.util';

/** Recarga com o painel aberto (a mesma cadência do cartão). */
const RECARGA_MS = 30_000;

const TOM: Record<EstadoDispositivo, string> = {
  online: 'var(--signal-ok)',
  offline: 'var(--signal-danger)',
  sem_sinal: 'var(--signal-warn)',
  desativado: 'var(--ink-subtle)',
};

const DOT: Record<EstadoDispositivo, string> = {
  online: 'ps-dot-ok',
  offline: 'ps-dot-danger',
  sem_sinal: 'ps-dot-warn',
  desativado: '',
};

/**
 * Painel expandido "Dispositivos" (01/12), aberto pelo cartão do dashboard que substituiu
 * "Funcionários cadastrados": faciais (modelo, estado, último sinal, último acesso), antenas (leitores
 * que não são facial) e interfone (conta SIP de cada facial, central de voz, portaria virtual).
 * Mesmo padrão dos painéis "Movimento de hoje" e "Na portaria agora". Sem zone.js: tudo que chega por
 * callback grava em signal.
 */
@Component({
  selector: 'app-dispositivos-expandido',
  standalone: true,
  template: `
    <div class="ps-scrim on z-[80]" (click)="fechar.emit()">
      <aside class="ps-drawer on !w-[min(760px,100%)]" role="dialog" aria-modal="true" aria-labelledby="titulo-dispositivos-exp"
             (click)="$event.stopPropagation()">
        <div class="ps-drawer-head !px-5 !py-4 gap-3">
          <div class="min-w-0">
            <h2 id="titulo-dispositivos-exp" class="ps-h2">Dispositivos</h2>
            @if (dados(); as d) {
              <p class="ps-cap mt-1">
                {{ d.resumo.online }}/{{ d.resumo.total }} online
                @if (d.resumo.offline) { · <span class="text-[var(--signal-danger)]">{{ d.resumo.offline }} offline</span> }
                @if (d.resumo.semSinal) { · <span class="text-[var(--signal-warn)]">{{ d.resumo.semSinal }} sem sinal</span> }
              </p>
            }
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()" [disabled]="carregando()">Atualizar</button>
            <button type="button" class="ps-ibtn" aria-label="Fechar" (click)="fechar.emit()">
              <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        </div>

        @if (dados(); as d) {
          @if (!d.agente.conectado && d.resumo.total) {
            <p class="px-5 py-2.5 text-sm border-b border-[var(--line-100)] flex items-start gap-2" role="status"
               [style.background]="'color-mix(in srgb, var(--signal-warn) 8%, transparent)'">
              <span class="ps-dot ps-dot-warn mt-1.5 shrink-0"></span>
              <span>
                <b>Agente local desconectado</b> — último sinal {{ quando(d.agente.ultimoSinal) }}.
                Sem ele, o estado dos aparelhos não é atualizado e a nuvem não alcança a rede do condomínio.
              </span>
            </p>
          }
        }

        @if (erro() && dados()) {
          <p class="px-5 py-2.5 text-sm border-b border-[var(--line-100)] text-[var(--signal-danger)]" role="alert">{{ erro() }}</p>
        }

        <div class="ps-drawer-body !p-0 !gap-0 custom-scrollbar">
          @if (carregando() && !dados()) {
            <div class="ps-empty"><p class="text-sm">Carregando dispositivos…</p></div>
          } @else if (erro() && !dados()) {
            <div class="ps-empty">
              <p class="text-sm">{{ erro() }}</p>
              <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()">Tentar de novo</button>
            </div>
          } @else if (dados(); as d) {
            <!-- Faciais -->
            <section aria-labelledby="disp-faciais">
              <h3 id="disp-faciais" class="ps-label px-5 pt-4 pb-2">Faciais ({{ d.faciais.length }})</h3>
              @if (d.faciais.length) {
                <ul>
                  @for (x of d.faciais; track x.id) {
                    <li class="flex items-start gap-3 px-5 py-3 border-b border-[var(--line-100)]"
                        [style.box-shadow]="x.estado === 'offline' ? 'inset 3px 0 0 var(--signal-danger)' : null">
                      <span [class]="'ps-dot mt-1.5 shrink-0 ' + dot(x.estado)"></span>
                      <div class="min-w-0 flex-1">
                        <p class="text-sm font-medium flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span class="break-words min-w-0">{{ x.nome }}</span>
                          <span class="ps-tag !h-[18px] shrink-0" [style.color]="tom(x.estado)" [style.border-color]="tom(x.estado)">{{ estado(x.estado) }}</span>
                        </p>
                        <p class="ps-cap mt-0.5 break-words">{{ aparelho(x) }}</p>
                        <p class="ps-cap mt-0.5 break-words">{{ sinal(x) }}</p>
                        <p class="ps-cap mt-0.5 break-words">
                          @if (x.ultimoEvento; as ev) {
                            Último acesso: {{ evento(ev) }}
                          } @else {
                            Nenhum acesso registrado
                          }
                        </p>
                      </div>
                    </li>
                  }
                </ul>
              } @else {
                <p class="px-5 pb-4 text-sm text-[var(--ink-muted)]">Nenhum facial cadastrado.</p>
              }
            </section>

            <!-- Antenas e outros leitores -->
            <section aria-labelledby="disp-antenas" class="border-t border-[var(--line-100)]">
              <h3 id="disp-antenas" class="ps-label px-5 pt-4 pb-2">Antenas e leitores ({{ d.antenas.length }})</h3>
              @if (d.antenas.length) {
                <ul>
                  @for (x of d.antenas; track x.id) {
                    <li class="flex items-start gap-3 px-5 py-3 border-b border-[var(--line-100)]"
                        [style.box-shadow]="x.estado === 'offline' ? 'inset 3px 0 0 var(--signal-danger)' : null">
                      <span [class]="'ps-dot mt-1.5 shrink-0 ' + dot(x.estado)"></span>
                      <div class="min-w-0 flex-1">
                        <p class="text-sm font-medium flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span class="break-words min-w-0">{{ x.nome }}</span>
                          <span class="ps-tag !h-[18px] shrink-0" [style.color]="tom(x.estado)" [style.border-color]="tom(x.estado)">{{ estado(x.estado) }}</span>
                        </p>
                        <p class="ps-cap mt-0.5 break-words">{{ x.tipoRotulo }}</p>
                        <p class="ps-cap mt-0.5 break-words">{{ sinal(x) }}</p>
                      </div>
                    </li>
                  }
                </ul>
              } @else {
                <p class="px-5 pb-4 text-sm text-[var(--ink-muted)]">Nenhuma antena ou leitor cadastrado.</p>
              }
            </section>

            <!-- Interfone -->
            <section aria-labelledby="disp-interfone" class="border-t border-[var(--line-100)] pb-2">
              <h3 id="disp-interfone" class="ps-label px-5 pt-4 pb-2">Interfone</h3>
              @if (!d.interfone.moduloAtivo) {
                <p class="px-5 pb-3 text-sm text-[var(--ink-muted)]">Interfone não está ligado neste condomínio.</p>
              } @else if (!d.interfone.faciais.length) {
                <p class="px-5 pb-3 text-sm text-[var(--ink-muted)]">Nenhum facial com interfone habilitado.</p>
              } @else {
                <ul>
                  @for (f of d.interfone.faciais; track f.id) {
                    <li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 border-b border-[var(--line-100)]">
                      <span [class]="'ps-dot shrink-0 ' + (f.conectado ? 'ps-dot-ok' : 'ps-dot-danger')"></span>
                      <span class="text-sm font-medium flex-1 min-w-[140px] break-words">{{ f.nome }}</span>
                      <span class="ps-cap" [style.color]="f.conectado ? 'var(--signal-ok)' : 'var(--signal-danger)'">
                        {{ f.conectado ? 'Conectado à central' : 'Desconectado' }}
                        @if (f.conectado && f.conectadoEm) { <span class="text-[var(--ink-subtle)]"> · desde {{ horaOuData(f.conectadoEm) }}</span> }
                      </span>
                    </li>
                  }
                </ul>
              }
              <dl class="px-5 pt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm">
                <dt class="text-[var(--ink-muted)]">Central de voz</dt>
                <dd class="text-right" [title]="'A API ainda não guarda o sinal da central de voz; o estado de cada facial acima vem do registro na central.'">
                  @if (d.interfone.central.monitorada) { Monitorada } @else { <span class="text-[var(--ink-subtle)]">Não monitorada</span> }
                </dd>
                <dt class="text-[var(--ink-muted)]">Portaria virtual (IA)</dt>
                <dd class="text-right flex items-center justify-end gap-1.5">
                  <span [class]="'ps-dot ' + (d.interfone.portariaVirtual.ativa ? 'ps-dot-ok' : '')"></span>
                  {{ d.interfone.portariaVirtual.ativa ? 'Ativa' : 'Desligada' }}
                </dd>
              </dl>
            </section>
          }
        </div>

        <div class="ps-drawer-foot !justify-between !py-3 ps-cap">
          <span>
            @if (dados(); as d) { Atualizado {{ horaOuData(d.geradoEm) }} }
          </span>
          <span class="hidden sm:inline">Esc ou clique fora para fechar</span>
        </div>
      </aside>
    </div>
  `,
})
export class DispositivosExpandidoComponent implements OnInit, OnDestroy {
  private readonly api = inject(DashboardApi);

  /** Hora do servidor (o relógio do dashboard). */
  readonly agora = input.required<Date>();
  readonly fechar = output<void>();
  /** Dados novos: o cartão do dashboard acompanha sem esperar a própria recarga. */
  readonly carregou = output<DispositivosDashboard>();

  readonly dados = signal<DispositivosDashboard | null>(null);
  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);

  /** Referência estável para o template (o relógio muda a cada segundo). */
  readonly agoraMs = computed(() => this.agora().getTime());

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
    this.api.dispositivos().subscribe({
      next: (d) => {
        this.dados.set(d);
        this.erro.set(null);
        this.carregando.set(false);
        this.carregou.emit(d);
      },
      error: () => {
        this.erro.set('Falha ao carregar os dispositivos. Tente de novo.');
        this.carregando.set(false);
      },
    });
  }

  estado(e: EstadoDispositivo): string {
    return rotuloEstado(e);
  }

  tom(e: EstadoDispositivo): string {
    return TOM[e] ?? 'var(--ink-subtle)';
  }

  dot(e: EstadoDispositivo): string {
    return DOT[e] ?? '';
  }

  quando(iso: string | null): string {
    return quandoComHaQuanto(iso, new Date(this.agoraMs()));
  }

  /** "14:05" hoje; "30/11 14:05" em outro dia (Brasília). */
  horaOuData(iso: string): string {
    if (diaSaoPaulo(iso) === diaSaoPaulo(this.agoraMs())) return horaSaoPaulo(iso);
    return `${diaMesSaoPaulo(iso)} ${horaSaoPaulo(iso)}`;
  }

  aparelho(x: DispositivoPainel): string {
    const partes = [x.fabricante, x.modelo].filter((p): p is string => !!p && !!p.trim());
    return partes.length ? partes.join(' · ') : 'Modelo não informado';
  }

  sinal(x: DispositivoPainel): string {
    if (x.estado === 'desativado') return 'Desativado no cadastro';
    if (x.estado === 'offline' && x.offlineDesde) {
      return `Sem resposta — offline desde ${this.horaOuData(x.offlineDesde)} (${this.quando(x.offlineDesde).split(' · ')[1]})`;
    }
    if (!x.ultimoSinal) return 'Nunca reportado pelo agente local';
    return `Último sinal ${this.quando(x.ultimoSinal)}`;
  }

  evento(ev: { quando: string; evento: string; nome: string | null }): string {
    return [rotuloEvento(ev.evento), ev.nome, this.horaOuData(ev.quando)].filter(Boolean).join(' · ');
  }
}
