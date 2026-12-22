import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { temPortao } from './interfone.api';
import { rotuloUnidade } from './interfone-lista';
import { ChamadaConsole, InterfoneStore } from './interfone.store';
import { NgTemplateOutlet } from '@angular/common';
import { CadastroChamadaComponent } from './cadastro-chamada.component';

/** Texto do motivo da chamada que chegou à portaria. */
export function motivoDaChamada(c: Pick<ChamadaConsole, 'tipo' | 'motivo'>): string {
  if (c.tipo === 'unidade_portaria') return 'Morador ligando';
  if (c.tipo === 'facial_portaria') return 'Visitante chamou a portaria';
  switch (c.motivo) {
    case 'nao_atendeu':
      return 'Morador não atendeu';
    case 'recusou':
      return 'Morador recusou';
    case 'sem_app':
      return 'Ninguém da unidade recebe chamadas';
    default:
      return 'Visitante no portão';
  }
}

const AVISO_FIM_S = 150;
const MAX_CONVERSA_S = 180;

/** A partir desta largura o painel vira coluna ao lado do conteúdo; abaixo, faixa recolhível embaixo. */
export const LARGURA_COLUNA_PX = 1100;
const CONSULTA_COLUNA = `(min-width: ${LARGURA_COLUNA_PX}px)`;
/** Largura da coluna; publicada em `--chamada-coluna` no <html> enquanto ela aparece. */
const LARGURA_COLUNA_PAINEL_PX = 380;
const VAR_COLUNA = '--chamada-coluna';
/** Altura da faixa; publicada em `--chamada-faixa` no <html> para modais, gavetas e avisos subirem acima dela. */
const VAR_FAIXA = '--chamada-faixa';
/** Altura dos avisos soltos do interfone (com a folga); sem eles, a variável não existe. */
export const VAR_AVISOS = '--avisos-interfone';
/** Altura da barra mínima (portão, tempo, Abrir portão e Encerrar) quando a faixa está recolhida. */
const ALTURA_FAIXA_RECOLHIDA_PX = 72;
/** Modal ou gaveta de qualquer tela aberta (a classe `on` mostra o elemento). */
const SELETOR_SOBREPOSICAO = '.ps-modal.on, .ps-drawer.on';

/** A coluna desce a altura da faixa do suporte remoto (`--tela-faixa`, 0 sem ela) para não ficar por baixo dela. */
const CLASSES_COLUNA =
  'relative z-[200] w-[380px] shrink-0 mt-[var(--tela-faixa,0px)] h-[calc(100vh-var(--tela-faixa,0px))] overflow-y-auto border-l border-[var(--line-100)] bg-[var(--bg-100)] p-3';
const CLASSES_FAIXA =
  'fixed inset-x-0 bottom-0 z-[200] max-h-[75dvh] overflow-y-auto border-t border-[var(--line-100)] bg-[var(--bg-100)] p-3';

/**
 * Painel do interfone no console da portaria (montado no shell). Encaixado na tela, sem cobrir o sistema: a partir
 * de 1100 px é uma coluna de 380 px, filha do flex do shell, que empurra o conteúdo; abaixo disso é uma faixa presa
 * embaixo (sem `top`: não cobre a barra do topo nem o menu) que, durante a ligação, recolhe numa barra com o portão,
 * o tempo, "Abrir portão" e "Encerrar". Só aparece para login de porteiro com o módulo ligado — quem decide é o
 * InterfoneStore. Mostra a chamada em andamento com o vídeo do facial, as chamadas tocando e o aviso quando este
 * console não vai tocar (microfone negado, central desconectada).
 */
@Component({
  selector: 'app-painel-chamada',
  standalone: true,
  imports: [CadastroChamadaComponent, NgTemplateOutlet],
  host: { class: 'contents' },
  template: `
    <!-- Sempre no DOM (fora do painel que some): o leitor de tela anuncia a chamada nova. -->
    <p class="sr-only" aria-live="assertive" data-teste="anuncio-interfone">{{ anuncio() }}</p>
    <!-- z-[200] (coluna e faixa): acima das gavetas, scrims e modais das telas (z 50–150), abaixo do confirmar (9998)
         e dos avisos (10000). Só aparece com chamada tocando, em andamento ou o cadastro de uma que acabou. -->
    <div
      class="flex flex-col gap-2 overscroll-contain"
      [class]="classesModo()"
      [class.hidden]="!visivel()"
      [attr.data-modo]="modo()"
      data-teste="painel-interfone"
      data-guia-livre
      #painelRaiz
    >
      @if (modo() === 'faixa' && chamadaAqui()) {
        <div class="flex justify-center -mb-1">
          <button
            type="button"
            class="ps-btn ps-btn-sec !py-1 !px-3 text-xs"
            [attr.aria-expanded]="!recolhida()"
            [attr.aria-label]="recolhida() ? 'Expandir chamada' : 'Recolher chamada'"
            aria-controls="painel-interfone-chamada"
            (click)="alternarRecolhido()"
          >{{ recolhida() ? 'Expandir' : 'Recolher' }}</button>
        </div>
      }

      @if (recolhida() && chamadaAqui(); as c) {
        <div class="ps-panel flex items-center gap-3 px-4 py-2.5" data-teste="faixa-recolhida">
          <span class="ps-dot shrink-0" [class.ps-dot-ok]="store.estado() === 'em_chamada'" [class.ps-dot-warn]="store.estado() !== 'em_chamada'"></span>
          <div class="min-w-0 flex-1">
            <p class="text-sm truncate">{{ comPortao(c) ? portao() : unidadeDe(c) }}</p>
            <p class="ps-cap tabular-nums">{{ situacao() }}</p>
          </div>
          @if (comPortao(c) && store.estado() === 'em_chamada') {
            <button type="button" class="ps-btn disabled:opacity-40" [disabled]="!store.podeAbrir()" (click)="store.abrir()" data-guia="interfone-abrir-portao" data-tela-bloqueado>
              {{ store.abrindo() ? 'Abrindo…' : 'Abrir portão' }}
            </button>
          }
          <button type="button" class="ps-btn ps-btn-danger" (click)="store.encerrar()" data-guia="interfone-encerrar">Encerrar</button>
        </div>
      }

      <!-- Task 7b: ligação hospedada no painel Liberar não aparece aqui (o <video> fica no DOM, escondido). -->
      <section id="painel-interfone-chamada" class="ps-panel" [class.hidden]="!chamadaAqui() || recolhida()" aria-label="Chamada em andamento">
        @if (!recolhida() && chamadaAqui(); as c) {
          <div class="px-4 pt-4 pb-3">
            <p class="ps-label flex items-center gap-2">
              <span class="ps-dot" [class.ps-dot-ok]="store.estado() === 'em_chamada'" [class.ps-dot-warn]="store.estado() !== 'em_chamada'"></span>
              {{ tituloEmChamada(c) }}
            </p>
            <h2 class="ps-h2 mt-1.5 truncate">{{ unidadeDe(c) }}</h2>
            @if (c.morador_nome) {
              <p class="text-sm mt-0.5 truncate">{{ c.morador_nome }}</p>
            }
            <p class="ps-cap mt-1 tabular-nums">{{ situacao() }}</p>
          </div>
        }
        <!-- O <video> e o <audio> ficam sempre no DOM: o store registra os elementos uma vez (ngAfterViewInit). -->
        <div class="relative bg-[var(--bg-000)] border-y border-[var(--line-100)]" [class.hidden]="!mostraVideo() || recolhida()">
          <video #video autoplay playsinline muted class="w-full aspect-video object-contain"></video>
          @if (fotoEnquantoConecta(); as foto) {
            <img [src]="foto" alt="Foto do visitante" class="absolute inset-0 w-full h-full object-contain" />
          }
        </div>
        @if (!recolhida() && chamadaAqui(); as c) {
          <div class="flex flex-wrap gap-2 px-4 py-4">
            @if (comPortao(c) && store.estado() === 'em_chamada') {
              <button type="button" class="ps-btn flex-1 disabled:opacity-40" [disabled]="!store.podeAbrir()" (click)="store.abrir()" data-guia="interfone-abrir-portao" data-tela-bloqueado>
                {{ store.abrindo() ? 'Abrindo…' : 'Abrir portão' }}
              </button>
            }
            <button type="button" class="ps-btn ps-btn-sec disabled:opacity-40" [disabled]="store.estado() !== 'em_chamada'" (click)="store.alternarMudo()" data-guia="interfone-mudo">
              {{ store.mudo() ? 'Tirar mudo' : 'Mudo' }}
            </button>
            <button type="button" class="ps-btn ps-btn-danger" (click)="store.encerrar()" data-guia="interfone-encerrar">Encerrar</button>
            <!-- Ligação para o facial (01/12): o cadastro rápido fica atrás deste botão (não abre sozinho). -->
            @if (store.podeIniciarCadastro()) {
              <button type="button" class="ps-btn ps-btn-sec w-full" data-teste="iniciar-cadastro" (click)="store.iniciarCadastro()">
                Iniciar cadastro
              </button>
            }
          </div>
        }
      </section>

      <!--
        Sem chamada em andamento, o ATENDER de uma chamada nova vem antes do cadastro da que acabou (nunca embaixo de um
        formulário velho). O cadastro fica sempre no mesmo lugar do DOM: o que o porteiro digitou não se perde.
      -->
      @if (!store.emChamada()) {
        <ng-container [ngTemplateOutlet]="tocandoTpl" />
      }

      <!--
        Cadastro do visitante logo abaixo da chamada: fora da seção da chamada para continuar depois do fim (Cadastrar
        vale até 5 min). Escondido (não destruído) com a faixa recolhida: o que o porteiro digitou fica.
      -->
      @if (store.cadastro() && !store.cadastroHospedado()) {
        <div [class.hidden]="recolhida()" data-teste="cadastro-no-painel"><app-cadastro-chamada /></div>
      }

      <!-- Com chamada em andamento, o toque vem depois do cadastro dela; sem, antes do cadastro que ficou. -->
      @if (store.emChamada()) {
        <ng-container [ngTemplateOutlet]="tocandoTpl" />
      }

      <audio #audio autoplay class="hidden"></audio>
    </div>

    <ng-template #tocandoTpl>
      @if (store.ativo() && !recolhida()) {
        <div data-painel-interfone class="contents">
          @for (c of store.tocando(); track c.id) {
            <section class="ps-panel" [attr.aria-label]="'Chamada do interfone: ' + unidadeDe(c)">
              <div class="flex items-start gap-3 px-4 pt-4 pb-3">
                @if (c.foto_url) {
                  <img [src]="c.foto_url" alt="Foto do visitante" class="w-16 h-16 object-cover border border-[var(--line-200)] shrink-0" />
                }
                <div class="min-w-0 flex-1">
                  <p class="ps-label flex items-center gap-2"><span class="ps-dot ps-dot-warn ps-dot-pulse"></span>{{ c.tipo === 'unidade_portaria' ? 'Interfone · Morador' : 'Interfone · Portão' }}</p>
                  <h2 class="ps-h2 mt-1.5 truncate">{{ unidadeDe(c) }}</h2>
                  <p class="ps-cap mt-1">{{ motivoDe(c) }}</p>
                  @if (c.morador_nome) {
                    <p class="text-sm mt-0.5 truncate">{{ c.morador_nome }}</p>
                  }
                </div>
              </div>
              <div class="flex gap-2 px-4 pb-4">
                <button
                  type="button"
                  class="ps-btn flex-1 disabled:opacity-40"
                  [disabled]="!!store.emChamada() || store.atendendo() !== null || store.discando()"
                  (click)="store.atender(c.id)" data-guia="interfone-atender"
                >{{ store.atendendo() === c.id ? 'Atendendo…' : 'Atender' }}</button>
              </div>
              @if (store.emChamada() || store.discando()) {
                <p class="ps-cap px-4 pb-3 -mt-2" data-teste="motivo-ocupado">Encerre a chamada atual para atender.</p>
              }
            </section>
          }
        </div>
      }
    </ng-template>

    <!--
      Avisos soltos (som bloqueado, central/microfone, aviso e erro): pequenos, fixos no topo à direita, nos dois modos.
      Não abrem nem reservam a coluna; com ela aberta ficam à esquerda dela. Abaixo de 900 px começam sob a barra do topo (não cobrem o menu).
      Com a faixa do suporte remoto na tela, descem a altura dela (--tela-faixa).
    -->
    @if (store.ativo() && temAvisoSolto()) {
      <div
        #avisosSoltos
        class="fixed top-[calc(64px+var(--tela-faixa,0px))] min-[900px]:top-[calc(0.75rem+var(--tela-faixa,0px))] right-4 left-4 min-[900px]:left-auto min-[900px]:w-[340px] z-[200] flex flex-col gap-2 pointer-events-none"
        [style.right]="colunaAberta() ? 'calc(396px + var(--ajuda-coluna, 0px))' : 'calc(1rem + var(--ajuda-coluna, 0px))'"
        data-teste="avisos-interfone"
        data-guia-livre
      >
        @for (al of store.alertasUrgentes(); track al.id) {
          <!-- Emergência da portaria virtual: fica até o porteiro fechar; o som toca enquanto estiver aberta. -->
          <div role="alert" class="ps-panel pointer-events-auto flex items-start gap-2.5 px-4 py-3 border-[var(--danger,#e5484d)]" data-teste="alerta-urgente">
            <span class="ps-dot ps-dot-danger ps-dot-pulse mt-1.5"></span>
            <div class="min-w-0 flex-1">
              <p class="ps-label">Emergência</p>
              <p class="text-sm">{{ al.descricao }}</p>
              @if (al.id_chamada) {
                <button type="button" class="ps-btn ps-btn-sec !py-0.5 !px-2 text-xs mt-2" data-teste="ver-chamada-alerta" (click)="verChamada(al.id_chamada)">Ver a chamada</button>
              }
            </div>
            <button type="button" class="ps-ibtn -mr-2 -mt-1" aria-label="Fechar alerta" data-teste="fechar-alerta" (click)="store.fecharAlertaUrgente(al.id)">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        }

        @if (store.semChamadas(); as motivo) {
          <div role="alert" class="ps-panel pointer-events-auto flex items-start gap-2.5 px-4 py-3">
            <span class="ps-dot ps-dot-danger mt-1.5"></span>
            <p class="text-sm text-[var(--ink-muted)]">{{ motivo }}</p>
          </div>
        }

        @if (store.somBloqueado()) {
          <!-- Autoplay: o navegador só deixa tocar depois de um clique na página. -->
          <button type="button" class="ps-panel pointer-events-auto ml-auto flex w-auto max-w-full items-center gap-2 px-3 py-1.5 text-left text-xs opacity-80 hover:opacity-100" (click)="store.ativarSom()"><span class="ps-dot ps-dot-warn ps-dot-pulse"></span>Clique para ativar o som do interfone</button>
        }

        @if (store.aviso() || store.erro()) {
          <!-- Aviso do interfone bem visível (01/12: o dono achou o anterior "invisível para o porteiro"):
               barra e fundo na cor do tipo, ícone, rótulo e texto grande; entra com destaque. -->
          <div role="alert" class="aviso-interfone pointer-events-auto" [attr.data-tom]="tomDoAviso()">
            <span class="aviso-icone" aria-hidden="true">
              @switch (tomDoAviso()) {
                @case ('ok') {
                  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M5 13l4 4L19 7"/></svg>
                }
                @case ('erro') {
                  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/></svg>
                }
                @default {
                  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 8l6-6m0 6l-6-6M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/></svg>
                }
              }
            </span>
            <div class="flex-1 min-w-0">
              <p class="aviso-rotulo">Interfone</p>
              <p class="aviso-texto">{{ store.aviso() ?? store.erro() }}</p>
            </div>
            <button type="button" class="ps-ibtn shrink-0" aria-label="Fechar aviso" (click)="fecharAviso()">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        }
      </div>
    }
  `,
  styles: [`
    .aviso-interfone {
      --tom: var(--signal-warn);
      display: flex; align-items: center; gap: 14px;
      min-width: min(420px, 100%);
      padding: 16px 16px 16px 18px;
      /* Fundo do tema (--bg-000: preto no escuro, branco no claro) tingido de leve pela cor do tipo. */
      background: color-mix(in srgb, var(--tom) 12%, var(--bg-000));
      color: var(--ink);
      border: 1px solid color-mix(in srgb, var(--tom) 45%, var(--line-100));
      border-left: 5px solid var(--tom);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
      animation: avisoEntra 0.35s cubic-bezier(0.2, 0.8, 0.2, 1), avisoPulsa 1.2s ease-out 0.35s 2;
    }
    .aviso-interfone[data-tom='ok'] { --tom: var(--signal-ok); }
    .aviso-interfone[data-tom='erro'] { --tom: var(--signal-danger); }
    .aviso-icone {
      display: grid; place-items: center; flex: none;
      width: 40px; height: 40px;
      background: var(--tom); color: var(--bg-000);
    }
    .aviso-icone svg { width: 22px; height: 22px; }
    .aviso-rotulo {
      font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase;
      color: var(--tom); margin: 0 0 2px;
    }
    .aviso-texto { font-size: 17px; font-weight: 600; line-height: 1.3; margin: 0; }
    @keyframes avisoEntra { from { opacity: 0; transform: translateY(-10px) scale(0.98); } to { opacity: 1; transform: none; } }
    @keyframes avisoPulsa {
      0% { outline: 0 solid color-mix(in srgb, var(--tom) 70%, transparent); outline-offset: 0; }
      100% { outline: 10px solid transparent; outline-offset: 4px; }
    }
    :host-context(html.light) .aviso-interfone { box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16); }
    @media (prefers-reduced-motion: reduce) { .aviso-interfone { animation: none; } }
  `],
})
export class PainelChamadaComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly store = inject(InterfoneStore);
  private readonly router = inject(Router);

  private readonly painelRaiz = viewChild<ElementRef<HTMLElement>>('painelRaiz');
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly audio = viewChild.required<ElementRef<HTMLAudioElement>>('audio');

  /** Relógio do contador (gravado por timer: zoneless). */
  private readonly agora = signal(Date.now());
  private relogio: ReturnType<typeof setInterval> | null = null;

  /** Largura da janela: o callback do matchMedia (fora de evento do Angular, zoneless) grava no signal `modo`. */
  private readonly consulta: MediaQueryList | null =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(CONSULTA_COLUNA) : null;
  private readonly aoVirar = (e: { matches: boolean }) => this.modo.set(e.matches ? 'coluna' : 'faixa');

  /** Sem matchMedia (ambiente sem janela): coluna, o layout de desktop. */
  readonly modo = signal<'coluna' | 'faixa'>(this.consulta && !this.consulta.matches ? 'faixa' : 'coluna');
  readonly recolhido = signal(false);
  /** Recolher só vale na faixa e durante a ligação: o card de Atender nunca fica escondido. */
  readonly recolhida = computed(() => this.modo() === 'faixa' && this.recolhido() && !!this.chamadaAqui());
  readonly classesModo = computed(() => (this.modo() === 'coluna' ? CLASSES_COLUNA : CLASSES_FAIXA));
  /** Nome do facial que chamou (vem no `interfone:chamada`). */
  readonly portao = computed(() => this.store.emChamada()?.portao || 'Portão');

  /**
   * Chamada em andamento mostrada neste painel. Task 7b: a ligação hospedada no painel Liberar fica lá dentro (vídeo,
   * botões e cadastro); aqui não aparece nem ocupa a coluna/faixa até ser devolvida (null).
   */
  readonly chamadaAqui = computed(() => (this.store.chamadaHospedada() ? null : this.store.emChamada()));

  readonly visivel = computed(
    () =>
      this.store.ativo() &&
      (this.store.tocando().length > 0 ||
        !!this.chamadaAqui() ||
        (!!this.store.cadastro() && !this.store.cadastroHospedado())),
  );

  /** Avisos que não abrem a coluna: ficam soltos no topo à direita. */
  readonly temAvisoSolto = computed(
    () => this.store.alertasUrgentes().length > 0 || !!this.store.semChamadas() || this.store.somBloqueado() || !!this.store.aviso() || !!this.store.erro(),
  );

  /** A coluna está ocupando os 380 px (as gavetas `.ps-drawer` abrem ao lado dela por `--chamada-coluna`). */
  readonly colunaAberta = computed(() => this.modo() === 'coluna' && this.visivel());

  /** Anúncio para o leitor de tela: muda quando entra chamada nova tocando. */
  readonly anuncio = computed(() => {
    const t = this.store.tocando();
    return t.length ? `Interfone tocando: ${t.map((c) => rotuloUnidade(c)).join(', ')}` : '';
  });

  readonly mostraVideo = computed(() => temPortao(this.store.emChamada()?.tipo));

  /** A foto do visitante cobre o vídeo até a conversa começar. */
  readonly fotoEnquantoConecta = computed(() => {
    const c = this.store.emChamada();
    return c?.foto_url && this.store.estado() !== 'em_chamada' ? c.foto_url : null;
  });

  readonly duracaoS = computed(() => {
    const inicio = this.store.inicioConversa();
    return inicio ? Math.max(0, Math.floor((this.agora() - inicio) / 1000)) : 0;
  });

  readonly situacao = computed(() => {
    const c = this.store.emChamada();
    if (!c) return '';
    if (this.store.estado() !== 'em_chamada') return c.saindo ? 'Chamando…' : 'Conectando…';
    const d = this.duracaoS();
    const texto = `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
    return d >= AVISO_FIM_S ? `${texto} · encerra em ${Math.max(0, MAX_CONVERSA_S - d)} s` : texto;
  });

  /** Há modal ou gaveta aberto (observado no <body>, fora de evento do Angular: grava no signal). */
  readonly sobreposicaoAberta = signal(false);
  private observador: MutationObserver | null = null;

  /** Altura que a faixa ocupa embaixo; 0 na coluna ou sem painel visível. */
  readonly alturaFaixaPx = computed(() => {
    if (this.modo() !== 'faixa' || !this.visivel()) return 0;
    if (this.recolhida()) return ALTURA_FAIXA_RECOLHIDA_PX;
    const el = this.faixaEl();
    return el && el.offsetHeight > 0 ? el.offsetHeight : ALTURA_FAIXA_RECOLHIDA_PX;
  });
  private readonly avisosSoltos = viewChild<ElementRef<HTMLElement>>('avisosSoltos');
  private readonly faixaEl = signal<HTMLElement | null>(null);

  constructor() {
    this.consulta?.addEventListener('change', this.aoVirar);
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      const verificar = () => this.sobreposicaoAberta.set(!!document.querySelector(SELETOR_SOBREPOSICAO));
      this.observador = new MutationObserver(verificar);
      this.observador.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
      verificar();
    }
    // Faixa + chamada em andamento + modal/gaveta aberto: recolhe na barra mínima, para o modal não ficar escondido embaixo dela.
    effect(() => {
      if (this.modo() === 'faixa' && this.sobreposicaoAberta() && this.chamadaAqui()) {
        untracked(() => this.recolhido.set(true));
      }
    });
    effect(() => {
      document.documentElement.style.setProperty(VAR_FAIXA, `${this.alturaFaixaPx()}px`);
    });
    effect(() => {
      const largura = this.colunaAberta() ? `${LARGURA_COLUNA_PAINEL_PX}px` : '0px';
      document.documentElement.style.setProperty(VAR_COLUNA, largura);
    });
    // Avisos do Monitoramento ficam no mesmo canto: descem a altura destes, que muda com o texto.
    effect((aoLimpar) => {
      const el = this.avisosSoltos()?.nativeElement;
      const raiz = document.documentElement.style;
      if (!el) return void raiz.removeProperty(VAR_AVISOS);
      const publicar = () => raiz.setProperty(VAR_AVISOS, `${el.offsetHeight + 12}px`);
      publicar();
      if (typeof ResizeObserver === 'undefined') return;
      const tamanho = new ResizeObserver(publicar);
      tamanho.observe(el);
      aoLimpar(() => tamanho.disconnect());
    });
    // A próxima ligação começa expandida.
    effect(() => {
      if (!this.store.emChamada()) untracked(() => this.recolhido.set(false));
    });
  }

  alternarRecolhido(): void {
    this.recolhido.update((r) => !r);
  }

  motivoDe(c: ChamadaConsole): string {
    return motivoDaChamada(c);
  }

  unidadeDe(c: ChamadaConsole): string {
    return rotuloUnidade(c);
  }

  /** Cor do aviso: verde no que deu certo (portão aberto, cadastro), vermelho em erro, âmbar no resto (não atendeu, caiu). */
  tomDoAviso(): 'ok' | 'alerta' | 'erro' {
    const aviso = this.store.aviso();
    if (!aviso) return 'erro';
    if (/aberto|cadastrad|liberad|autorizad/i.test(aviso)) return 'ok';
    if (/falha|erro|não foi possível/i.test(aviso)) return 'erro';
    return 'alerta';
  }

  /** Chamada de facial (unidade ou portaria): tem portão para abrir. */
  comPortao(c: ChamadaConsole): boolean {
    return temPortao(c.tipo);
  }

  tituloEmChamada(c: ChamadaConsole): string {
    if (c.tipo === 'portaria_unidade') return 'Interfone · Ligando para';
    if (c.tipo === 'portaria_facial') return 'Interfone · Ligando para o facial';
    if (c.tipo === 'unidade_portaria') return 'Interfone · Morador';
    return 'Interfone · Portão';
  }

  /** Atalho do alerta: abre a área do interfone com a chamada da emergência. */
  verChamada(id: number): void {
    void this.router.navigate(['/interfone'], { queryParams: { chamada: id } });
  }

  fecharAviso(): void {
    this.store.aviso.set(null);
    this.store.erro.set(null);
  }

  ngOnInit(): void {
    this.store.iniciar();
    this.relogio = setInterval(() => {
      if (this.store.inicioConversa() !== null) this.agora.set(Date.now());
    }, 1000);
  }

  ngAfterViewInit(): void {
    this.store.registrarMidia(this.video().nativeElement, this.audio().nativeElement);
    this.faixaEl.set(this.painelRaiz()?.nativeElement ?? null);
  }

  ngOnDestroy(): void {
    if (this.relogio) clearInterval(this.relogio);
    this.consulta?.removeEventListener('change', this.aoVirar);
    document.documentElement.style.removeProperty(VAR_COLUNA);
    document.documentElement.style.removeProperty(VAR_FAIXA);
    document.documentElement.style.removeProperty(VAR_AVISOS);
    this.observador?.disconnect();
    this.store.registrarMidia(null, null);
    this.store.parar();
  }
}
