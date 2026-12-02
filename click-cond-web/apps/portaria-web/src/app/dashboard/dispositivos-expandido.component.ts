import { Component, OnDestroy, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { diaMesSaoPaulo, diaSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { AuthService } from '../auth/auth.service';
import { ehSindicoDoToken } from '../auth/papel';
import { DashboardApi, DispositivoPainel, DispositivosDashboard, EstadoDispositivo } from './dashboard.service';
import {
  type Tom,
  blocosDoResumo,
  centralDoPainel,
  haQuanto,
  iniciaisDe,
  quandoComHaQuanto,
  rotuloEstado,
  rotuloEvento,
} from './dispositivos.util';

/** Recarga com o painel aberto (a mesma cadência do cartão). */
const RECARGA_MS = 30_000;

const TOM_ESTADO: Record<EstadoDispositivo, Tom | null> = {
  online: 'ok',
  offline: 'danger',
  sem_sinal: 'warn',
  desativado: null,
};

const COR: Record<Tom, string> = {
  ok: 'var(--signal-ok)',
  warn: 'var(--signal-warn)',
  danger: 'var(--signal-danger)',
};

/** Ícones (traço 1.5, 24×24) por tipo de aparelho e por serviço. */
const ICONE: Record<string, string> = {
  facial:
    'M7.5 3.75H6A2.25 2.25 0 003.75 6v1.5M16.5 3.75H18A2.25 2.25 0 0120.25 6v1.5m0 9V18A2.25 2.25 0 0118 20.25h-1.5m-9 0H6A2.25 2.25 0 013.75 18v-1.5M15 10.5a3 3 0 11-6 0 3 3 0 016 0zM7.5 17.25a4.5 4.5 0 019 0',
  tag_reader:
    'M8.288 15.038a5.25 5.25 0 017.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 011.06 0z',
  qrcode_reader:
    'M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5zM13.5 13.5h.75v.75h-.75v-.75zM19.5 13.5h.75v.75h-.75v-.75zM19.5 19.5h.75v.75h-.75v-.75zM13.5 19.5h.75v.75h-.75v-.75zM16.5 16.5h.75v.75h-.75v-.75z',
  lpr:
    'M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12',
  aparelho:
    'M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25',
  interfone:
    'M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z',
  central:
    'M21.75 17.25v-.228a4.5 4.5 0 00-.12-1.03l-2.268-9.64a3.375 3.375 0 00-3.285-2.602H7.923a3.375 3.375 0 00-3.285 2.602l-2.268 9.64a4.5 4.5 0 00-.12 1.03v.228m19.5 0a3 3 0 01-3 3H5.25a3 3 0 01-3-3m19.5 0a3 3 0 00-3-3H5.25a3 3 0 00-3 3m16.5 0h.008v.008h-.008v-.008zm-3 0h.008v.008h-.008v-.008z',
  ia: 'M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z',
  relogio: 'M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z',
};

interface LinhaServico {
  id: string;
  icone: string;
  nome: string;
  detalhe: string;
  titulo?: string;
  rotulo: string;
  tom: Tom | null;
}

/**
 * Painel expandido "Dispositivos" (01/12), aberto pelo cartão do dashboard: resumo no topo (faciais,
 * antenas e interfone), cada aparelho num cartão (tipo, estado, marca/modelo, último sinal relativo e
 * último acesso com a foto) e a seção Serviços (interfone de cada facial, central de voz monitorada pelo
 * batimento e portaria virtual). Mesmo vocabulário de "Movimento de hoje" e "Na portaria agora".
 * Sem zone.js: tudo que chega por callback grava em signal.
 */
@Component({
  selector: 'app-dispositivos-expandido',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet],
  template: `
    <div class="ps-scrim on z-[80]" (click)="fechar.emit()">
      <aside class="ps-drawer on !w-[min(820px,100%)]" role="dialog" aria-modal="true" aria-labelledby="titulo-dispositivos-exp"
             (click)="$event.stopPropagation()">
        <div class="ps-drawer-head !px-5 !py-4 gap-3">
          <div class="min-w-0">
            <h2 id="titulo-dispositivos-exp" class="ps-h2">Dispositivos</h2>
            <p class="ps-cap mt-1">
              @if (dados(); as d) {
                {{ d.resumo.online }}/{{ d.resumo.total }} online
                @if (d.resumo.offline) { · <span [style.color]="cor('danger')">{{ d.resumo.offline }} offline</span> }
                @if (d.resumo.semSinal) { · <span [style.color]="cor('warn')">{{ d.resumo.semSinal }} sem sinal</span> }
              } @else {
                Faciais, antenas e serviços do condomínio
              }
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()" [disabled]="carregando()"
                    [attr.aria-busy]="carregando()">
              {{ carregando() && dados() ? 'Atualizando…' : 'Atualizar' }}
            </button>
            <button type="button" class="ps-ibtn" aria-label="Fechar" (click)="fechar.emit()">
              <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        </div>

        @if (dados(); as d) {
          @if (!d.agente.conectado && d.resumo.total) {
            <p class="px-5 py-2.5 text-sm border-b border-[var(--line-100)] flex items-start gap-2" role="status"
               [style.background]="'color-mix(in srgb, var(--signal-warn) 8%, transparent)'">
              <span class="ps-dot ps-dot-warn mt-1.5 shrink-0" aria-hidden="true"></span>
              <span>
                <b>Agente local desconectado</b> — último sinal {{ quando(d.agente.ultimoSinal) }}.
                Sem ele, o estado dos aparelhos não é atualizado e a nuvem não alcança a rede do condomínio.
              </span>
            </p>
          }
        }

        @if (erro() && dados()) {
          <p class="px-5 py-2.5 text-sm border-b border-[var(--line-100)]" [style.color]="cor('danger')" role="alert">{{ erro() }}</p>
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
            <!-- Resumo -->
            <div class="mx-5 mt-4 grid grid-cols-3 gap-px bg-[var(--line-100)] border border-[var(--line-100)]" data-teste="resumo-dispositivos">
              @for (b of blocos(); track b.chave) {
                <div class="bg-[var(--bg-200)] px-3 min-[480px]:px-4 py-3 min-w-0" role="group"
                     [attr.aria-label]="b.rotulo + ': ' + b.valor + ' de ' + b.total"
                     [style.box-shadow]="b.tom && b.tom !== 'ok' ? 'inset 0 3px 0 ' + cor(b.tom) : null">
                  <span class="flex items-center gap-2">
                    <span class="ps-dot shrink-0" [class.ps-dot-ok]="b.tom === 'ok'" [class.ps-dot-warn]="b.tom === 'warn'"
                          [class.ps-dot-danger]="b.tom === 'danger'" [class.ps-dot-pulse]="b.tom === 'danger'" aria-hidden="true"></span>
                    <b class="font-display font-medium text-2xl min-[480px]:text-3xl leading-none tabular-nums"
                       [style.color]="b.total ? null : 'var(--ink-subtle)'">{{ b.valor }}/{{ b.total }}</b>
                  </span>
                  <span class="ps-cap block mt-1.5 leading-tight">{{ b.rotulo }}</span>
                </div>
              }
            </div>

            <!-- Faciais -->
            <section aria-labelledby="disp-faciais" class="mt-5">
              <h3 id="disp-faciais" class="ps-label px-5 pb-2 flex items-center gap-2">
                Faciais <span class="ps-tag !h-[18px] !tracking-[0.08em]">{{ d.faciais.length }}</span>
              </h3>
              @if (d.faciais.length) {
                <ul class="border-t border-[var(--line-100)]">
                  @for (x of d.faciais; track x.id) {
                    <ng-container *ngTemplateOutlet="cartao; context: { $implicit: x }" />
                  }
                </ul>
              } @else {
                <ng-container *ngTemplateOutlet="vazio; context: { titulo: 'Nenhum facial cadastrado', texto: 'Os terminais de reconhecimento facial aparecem aqui quando cadastrados.', icone: icone('facial') }" />
              }
            </section>

            <!-- Antenas e outros leitores -->
            <section aria-labelledby="disp-antenas" class="mt-5">
              <h3 id="disp-antenas" class="ps-label px-5 pb-2 flex items-center gap-2">
                Antenas e leitores <span class="ps-tag !h-[18px] !tracking-[0.08em]">{{ d.antenas.length }}</span>
              </h3>
              @if (d.antenas.length) {
                <ul class="border-t border-[var(--line-100)]">
                  @for (x of d.antenas; track x.id) {
                    <ng-container *ngTemplateOutlet="cartao; context: { $implicit: x }" />
                  }
                </ul>
              } @else {
                <ng-container *ngTemplateOutlet="vazio; context: { titulo: 'Nenhuma antena ou leitor cadastrado', texto: 'Leitores de tag, QR Code e placa, catracas e botoeiras aparecem aqui.', icone: icone('tag_reader') }" />
              }
            </section>

            <!-- Serviços -->
            <section aria-labelledby="disp-servicos" class="mt-5 pb-3">
              <h3 id="disp-servicos" class="ps-label px-5 pb-2">Serviços</h3>
              <ul class="border-t border-[var(--line-100)]">
                @for (s of servicos(); track s.id) {
                  <li class="flex items-center gap-3 px-5 py-3 border-b border-[var(--line-100)]" data-teste="servico"
                      [style.box-shadow]="s.tom === 'danger' ? 'inset 3px 0 0 ' + cor('danger') : null">
                    <span class="ps-kic !w-9 !h-9 shrink-0" aria-hidden="true">
                      <svg class="w-[18px] h-[18px]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="s.icone" />
                      </svg>
                    </span>
                    <div class="min-w-0 flex-1">
                      <p class="text-sm font-medium break-words">{{ s.nome }}</p>
                      <p class="ps-cap mt-0.5 break-words" [attr.title]="s.titulo ?? null">{{ s.detalhe }}</p>
                    </div>
                    <span class="ps-tag !h-[20px] shrink-0"
                          [style.color]="s.tom ? cor(s.tom) : null" [style.border-color]="s.tom ? cor(s.tom) : null">
                      <span class="ps-dot" [class.ps-dot-ok]="s.tom === 'ok'" [class.ps-dot-warn]="s.tom === 'warn'"
                            [class.ps-dot-danger]="s.tom === 'danger'" aria-hidden="true"></span>{{ s.rotulo }}
                    </span>
                  </li>
                }
              </ul>
            </section>
          }
        </div>

        <div class="ps-drawer-foot !justify-between !py-3 ps-cap">
          <span>
            @if (dados(); as d) { Atualizado {{ horaOuData(d.geradoEm) }} · {{ haQuantoTexto(d.geradoEm) }} }
          </span>
          <span class="hidden sm:inline">Esc ou clique fora para fechar</span>
        </div>
      </aside>
    </div>

    <!-- Um aparelho -->
    <ng-template #cartao let-x>
      <li class="flex flex-wrap items-start gap-x-4 gap-y-3 px-5 py-4 border-b border-[var(--line-100)]"
          data-teste="dispositivo"
          [style.box-shadow]="tomDe(x.estado) === 'danger' || tomDe(x.estado) === 'warn' ? 'inset 3px 0 0 ' + cor(tomDe(x.estado)!) : null"
          [style.background]="x.estado === 'offline' ? 'color-mix(in srgb, var(--signal-danger) 5%, transparent)' : null">
        <div class="flex items-start gap-3 min-w-0 flex-1 basis-[260px]">
          <span class="ps-kic !w-10 !h-10 shrink-0 relative" aria-hidden="true" [class.opacity-60]="x.estado === 'desativado'">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="icone(x.tipo)" />
            </svg>
            <span class="absolute -right-1 -bottom-1 w-3 h-3 rounded-full border-2 border-[var(--bg-100)]"
                  [style.background]="tomDe(x.estado) ? cor(tomDe(x.estado)!) : 'var(--ink-subtle)'"></span>
          </span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h4 class="text-[15px] leading-5 font-medium break-words min-w-0">{{ x.nome }}</h4>
              <span class="ps-tag !h-[20px] shrink-0"
                    [style.color]="tomDe(x.estado) ? cor(tomDe(x.estado)!) : null"
                    [style.border-color]="tomDe(x.estado) ? cor(tomDe(x.estado)!) : null">{{ estado(x.estado) }}</span>
            </div>
            <p class="ps-cap mt-1 break-words">{{ x.tipoRotulo }} · {{ aparelho(x) }}</p>
            <p class="text-[13px] mt-1.5 flex items-center gap-1.5"
               [style.color]="x.estado === 'online' ? 'var(--ink-muted)' : tomDe(x.estado) ? cor(tomDe(x.estado)!) : 'var(--ink-subtle)'"
               [attr.title]="x.ultimoSinal ? 'Último sinal ' + quando(x.ultimoSinal) : null">
              <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="icone('relogio')" />
              </svg>
              <span class="break-words min-w-0">{{ sinal(x) }}</span>
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2.5 min-w-0 flex-1 basis-[220px] min-[640px]:max-w-[290px] px-3 py-2 bg-[var(--bg-200)] border border-[var(--line-100)]">
          @if (x.ultimoEvento; as ev) {
            <span class="ps-avatar !w-8 !h-8 !text-[11px] overflow-hidden relative shrink-0" aria-hidden="true">
              {{ iniciais(ev.nome) }}
              @if (ev.foto) {
                <img [src]="ev.foto" alt="" class="absolute inset-0 w-full h-full object-cover" (error)="$any($event.target).hidden = true" />
              }
            </span>
            <div class="min-w-0 flex-1">
              <p class="ps-label !text-[10px] !leading-3 !tracking-[0.14em]">Último acesso</p>
              <p class="text-[13px] mt-0.5 flex items-baseline gap-1.5 min-w-0">
                <span class="font-medium truncate">{{ evento(ev.evento) }}</span>
                <span class="ps-cap shrink-0 tabular-nums" [attr.title]="quando(ev.quando)">{{ horaOuData(ev.quando) }}</span>
              </p>
              @if (ev.nome) { <p class="ps-cap truncate" [attr.title]="ev.nome">{{ ev.nome }}</p> }
            </div>
          } @else {
            <p class="ps-cap py-1.5">Nenhum acesso registrado</p>
          }
        </div>
      </li>
    </ng-template>

    <!-- Estado vazio de um grupo -->
    <ng-template #vazio let-titulo="titulo" let-texto="texto" let-icone="icone">
      <div class="mx-5 px-4 py-6 border border-dashed border-[var(--line-200)] flex flex-col items-center text-center gap-2" data-teste="vazio">
        <span class="ps-kic !w-11 !h-11 !rounded-full" aria-hidden="true">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="icone" />
          </svg>
        </span>
        <p class="text-sm font-medium">{{ titulo }}</p>
        <p class="ps-cap max-w-[340px]">{{ texto }}</p>
        @if (souSindico) {
          <a routerLink="/terminais-faciais" class="ps-btn ps-btn-sec ps-btn-sm mt-1" (click)="fechar.emit()">Cadastrar em Terminais</a>
        } @else {
          <p class="ps-cap">O cadastro é feito pelo síndico em Terminais.</p>
        }
      </div>
    </ng-template>
  `,
})
export class DispositivosExpandidoComponent implements OnInit, OnDestroy {
  private readonly api = inject(DashboardApi);
  private readonly auth = inject(AuthService, { optional: true });

  /** Hora do servidor (o relógio do dashboard). */
  readonly agora = input.required<Date>();
  readonly fechar = output<void>();
  /** Dados novos: o cartão do dashboard acompanha sem esperar a própria recarga. */
  readonly carregou = output<DispositivosDashboard>();

  readonly dados = signal<DispositivosDashboard | null>(null);
  readonly carregando = signal(true);
  readonly erro = signal<string | null>(null);

  /** O atalho para Terminais só para o síndico (a rota é dele; o porteiro levaria 403). */
  readonly souSindico = ehSindicoDoToken(this.auth?.token);

  /** Referência estável para o template (o relógio muda a cada segundo). */
  readonly agoraMs = computed(() => this.agora().getTime());

  readonly blocos = computed(() => {
    const d = this.dados();
    return d ? blocosDoResumo(d) : [];
  });

  /** Interfone de cada facial, central de voz e portaria virtual. Recalcula com o relógio ("há X"). */
  readonly servicos = computed<LinhaServico[]>(() => {
    const d = this.dados();
    if (!d) return [];
    const agora = new Date(this.agoraMs());
    const linhas: LinhaServico[] = [];
    const itf = d.interfone;
    if (!itf.moduloAtivo) {
      linhas.push({ id: 'itf', icone: ICONE['interfone'], nome: 'Interfone', detalhe: 'Interfone não está ligado neste condomínio.', rotulo: 'Desligado', tom: null });
    } else if (!itf.faciais.length) {
      linhas.push({ id: 'itf', icone: ICONE['interfone'], nome: 'Interfone', detalhe: 'Nenhum facial com interfone habilitado.', rotulo: 'Sem facial', tom: 'warn' });
    } else {
      for (const f of itf.faciais) {
        linhas.push({
          id: `itf-${f.id}`,
          icone: ICONE['interfone'],
          nome: `Interfone · ${f.nome}`,
          detalhe: f.conectado
            ? `Conectado à central${f.conectadoEm ? ' desde ' + this.horaOuData(f.conectadoEm) : ''}`
            : 'Sem registro na central — o facial não recebe nem faz chamadas',
          rotulo: f.conectado ? 'Conectado' : 'Desconectado',
          tom: f.conectado ? 'ok' : 'danger',
        });
      }
    }
    const c = centralDoPainel(itf.central, agora);
    linhas.push({
      id: 'central',
      icone: ICONE['central'],
      nome: 'Central de voz',
      detalhe: c.detalhe,
      titulo: itf.central?.ultimoEm ? `Último sinal ${this.quando(itf.central.ultimoEm)}` : undefined,
      rotulo: c.rotulo,
      tom: c.tom,
    });
    linhas.push({
      id: 'ia',
      icone: ICONE['ia'],
      nome: 'Portaria virtual (IA)',
      detalhe: itf.portariaVirtual.ativa ? 'Atende o interfone quando chamada' : 'Não contratada ou desligada neste condomínio',
      rotulo: itf.portariaVirtual.ativa ? 'Ativa' : 'Desligada',
      tom: itf.portariaVirtual.ativa ? 'ok' : null,
    });
    return linhas;
  });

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

  tomDe(e: EstadoDispositivo): Tom | null {
    return TOM_ESTADO[e] ?? null;
  }

  cor(t: Tom): string {
    return COR[t];
  }

  icone(tipo: string): string {
    return ICONE[tipo] ?? ICONE['aparelho'];
  }

  iniciais(nome: string | null): string {
    return iniciaisDe(nome);
  }

  quando(iso: string | null): string {
    return quandoComHaQuanto(iso, new Date(this.agoraMs()));
  }

  haQuantoTexto(iso: string | null): string {
    return haQuanto(iso, new Date(this.agoraMs()));
  }

  /** "14:05" hoje; "30/11 14:05" em outro dia (Brasília). */
  horaOuData(iso: string): string {
    if (diaSaoPaulo(iso) === diaSaoPaulo(this.agoraMs())) return horaSaoPaulo(iso);
    return `${diaMesSaoPaulo(iso)} ${horaSaoPaulo(iso)}`;
  }

  /** "Intelbras · SS3530 MF" (o cadastro grava em minúsculas). */
  aparelho(x: DispositivoPainel): string {
    const fab = x.fabricante?.trim();
    const mod = x.modelo?.trim();
    const partes = [fab ? fab[0].toUpperCase() + fab.slice(1) : '', mod ? mod.toUpperCase() : ''].filter(Boolean);
    return partes.length ? partes.join(' · ') : 'Modelo não informado';
  }

  /** Último sinal relativo ("há 3 min"), que acompanha o relógio. */
  sinal(x: DispositivoPainel): string {
    if (x.estado === 'desativado') return 'Desativado no cadastro';
    if (x.estado === 'offline' && x.offlineDesde) {
      return `Offline ${this.haQuantoTexto(x.offlineDesde)} · desde ${this.horaOuData(x.offlineDesde)}`;
    }
    if (!x.ultimoSinal) return 'Nunca reportado pelo agente local';
    if (x.estado === 'sem_sinal') return `Sem resposta do agente · último sinal ${this.haQuantoTexto(x.ultimoSinal)}`;
    return `Último sinal ${this.haQuantoTexto(x.ultimoSinal)}`;
  }

  evento(e: string): string {
    return rotuloEvento(e);
  }
}
