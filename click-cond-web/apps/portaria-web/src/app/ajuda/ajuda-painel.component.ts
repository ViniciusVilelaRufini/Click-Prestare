import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  AjudaService, CorrecaoDiag, ExecucaoDiag, MensagemSuporte, VERIFICACOES_VISIVEIS, VerificacaoDiag, execucaoDaMensagem, roteiroDaMensagem,
} from './ajuda.service';
import { RoteiroGuia, roteiroGuiaPorId } from './guia/roteiros';
import { TelaSuporteService } from './tela/tela-suporte.service';

/** Tempo máximo do aviso "Assistente está digitando…" depois da mensagem do porteiro (cobre o turno de diagnóstico de 45 s). */
export const DIGITANDO_MAX_MS = 50_000;
/** Depois deste tempo sem resposta o aviso vira "Verificando…" (a IA está consultando as fichas). */
export const VERIFICANDO_APOS_MS = 4_000;

/** Largura da coluna e variável no <html> (`--ajuda-coluna`), somada à `--chamada-coluna` por quem fica ao lado das colunas. */
export const LARGURA_COLUNA_AJUDA_PX = 360;
export const VAR_COLUNA_AJUDA = '--ajuda-coluna';
/**
 * Sobreposta a partir de 900 px (360 px à direita, sem empurrar o conteúdo): a largura vai em `--ajuda-sobreposta`,
 * só para a faixa do suporte remoto não ficar por cima dela. Abaixo de 900 px a Ajuda é tela cheia e a faixa fica
 * por cima, com o painel começando abaixo dela (`--tela-faixa`).
 */
export const VAR_SOBREPOSTA_AJUDA = '--ajuda-sobreposta';
export const LARGURA_TELA_CHEIA_PX = 900;
/** Larguras do layout: o painel só vira coluna se o conteúdo principal ainda fica com pelo menos MIN_CONTEUDO_PX. */
export const LARGURA_SIDEBAR_PX = 248;
export const MIN_CONTEUDO_PX = 720;
/** Cabe a coluna da Ajuda? (largura da janela − sidebar − Ajuda − coluna do interfone aberta) ≥ conteúdo mínimo. */
export function cabeColunaAjuda(larguraJanela: number, colunaChamadaPx: number): boolean {
  return larguraJanela - LARGURA_SIDEBAR_PX - LARGURA_COLUNA_AJUDA_PX - colunaChamadaPx >= MIN_CONTEUDO_PX;
}

function lerColunaChamada(): number {
  return parseInt(document.documentElement.style.getPropertyValue('--chamada-coluna'), 10) || 0;
}

/**
 * Painel de chat do suporte: é uma coluna de 360 px, filha do flex do shell (empurra o conteúdo, à esquerda da coluna do
 * interfone), só quando sobram 720 px ao conteúdo (cabeColunaAjuda); senão fica sobreposto à esquerda da coluna do interfone
 * (360 px, tela cheia abaixo de 900 px) e não publica --ajuda-coluna. Texto sempre por interpolação.
 */
@Component({
  selector: 'app-ajuda-painel',
  standalone: true,
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'contents',
    '(document:keydown.escape)': 'fecharMenu()',
    '(document:click)': 'cliqueFora($event)',
  },
  template: `
    <aside
      data-teste="ajuda-painel"
      role="dialog"
      aria-label="Ajuda — Suporte Prestare"
      class="fixed top-[var(--tela-faixa,0px)] left-0 right-[var(--chamada-coluna,0px)] bottom-[var(--chamada-faixa,0px)] z-[190] flex flex-col bg-[var(--bg-100)] border-l border-[var(--line-100)] min-[900px]:left-auto min-[900px]:w-[360px]"
      [class.ps-ajuda-painel]="emColuna()"
    >
      <header class="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--line-100)] relative">
        @if (ajuda.arquivadasAberta()) {
          <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-teste="ajuda-voltar" (click)="ajuda.voltar()">Voltar</button>
          <h2 class="text-[15px] font-semibold text-[var(--ink)] m-0 flex-1 truncate">{{ ajuda.leitura() ? 'Conversa arquivada' : 'Arquivadas' }}</h2>
        } @else {
          <h2 class="text-[15px] font-semibold text-[var(--ink)] m-0 flex-1">Ajuda — Suporte Prestare</h2>
        }
        <button #botaoMenu type="button" class="ps-ibtn" data-teste="ajuda-menu" aria-label="Mais opções" aria-haspopup="menu" [attr.aria-expanded]="menuAberto()" (click)="menuAberto.set(!menuAberto())">
          <span aria-hidden="true" class="text-[18px] leading-none">⋯</span>
        </button>
        <button type="button" class="ps-ibtn" data-teste="ajuda-fechar" aria-label="Fechar ajuda" (click)="ajuda.fechar()">
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>
        @if (menuAberto()) {
          <div #menuLista role="menu" data-teste="ajuda-menu-lista" class="absolute right-3 top-[calc(100%-4px)] z-10 min-w-[190px] rounded-lg border border-[var(--line-100)] bg-[var(--bg-200)] py-1 shadow-lg flex flex-col">
            @if (ajuda.arquivadasAberta()) {
              <!-- Lista de arquivadas ou uma arquivada aberta: só voltar ou começar outra conversa. -->
              <button type="button" role="menuitem" class="text-left px-3 py-2 text-[13px] text-[var(--ink)] hover:bg-[var(--bg-300)]" data-teste="ajuda-menu-voltar" (click)="voltar()">Voltar</button>
              <button type="button" role="menuitem" class="text-left px-3 py-2 text-[13px] text-[var(--ink)] hover:bg-[var(--bg-300)]" data-teste="ajuda-menu-nova" (click)="nova()">Nova conversa</button>
            } @else {
              <button type="button" role="menuitem" class="text-left px-3 py-2 text-[13px] text-[var(--ink)] hover:bg-[var(--bg-300)]" data-teste="ajuda-menu-nova" (click)="nova()">Nova conversa</button>
              <button type="button" role="menuitem" class="text-left px-3 py-2 text-[13px] text-[var(--ink)] hover:bg-[var(--bg-300)]" data-teste="ajuda-menu-arquivar" (click)="arquivar()">Arquivar</button>
              <button type="button" role="menuitem" class="text-left px-3 py-2 text-[13px] text-[var(--ink)] hover:bg-[var(--bg-300)]" data-teste="ajuda-menu-limpar" (click)="limpar()">Limpar tela</button>
              <button type="button" role="menuitem" class="text-left px-3 py-2 text-[13px] text-[var(--ink)] hover:bg-[var(--bg-300)]" data-teste="ajuda-menu-arquivadas" (click)="arquivadas()">Arquivadas{{ ajuda.totalArquivadas() !== null ? ' (' + ajuda.totalArquivadas() + ')' : '' }}</button>
            }
          </div>
        }
      </header>

      @if (ajuda.arquivadasAberta() && !ajuda.leitura()) {
        <div class="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-2" data-teste="ajuda-arquivadas">
          @for (a of ajuda.arquivadas() ?? []; track a.id) {
            <button type="button" class="text-left rounded-lg border border-[var(--line-100)] bg-[var(--bg-200)] px-3 py-2 flex flex-col gap-0.5" data-teste="ajuda-arquivada-item" (click)="ajuda.lerArquivada(a)">
              <span class="text-[13px] text-[var(--ink)] break-words">{{ a.resumo || 'Conversa sem mensagem' }}</span>
              <span class="text-[11px] text-[var(--ink-subtle)]">{{ a.arquivada_em | date: 'dd/MM/yyyy HH:mm' }}</span>
            </button>
          } @empty {
            <p class="text-[13px] text-[var(--ink-muted)] m-0" data-teste="ajuda-arquivadas-vazio">Nenhuma conversa arquivada.</p>
          }
        </div>
      } @else {
      <div #lista class="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-2" data-teste="ajuda-mensagens">
        @if (!visiveis().length) {
          <p class="text-[13px] text-[var(--ink-muted)] m-0">Descreva o problema e o suporte da Prestare responde aqui.</p>
        }
        @for (m of visiveis(); track m.id) {
          @if (m.autor_tipo === 'ia') {
            <div class="flex flex-col max-w-[85%] items-start" data-teste="ajuda-mensagem-ia">
              <div
                class="rounded-lg px-3 py-2 text-[13px] whitespace-pre-wrap break-words text-[var(--ink)] border border-[var(--brand)]"
                style="background: color-mix(in srgb, var(--brand) 10%, transparent)"
                data-teste="ajuda-mensagem"
              >{{ m.texto }}</div>
              @if (!ajuda.leitura() && roteiroDe(m); as r) {
                <button
                  type="button"
                  class="ps-btn ps-btn-sm mt-1.5"
                  data-teste="ajuda-guia-comecar"
                  [attr.aria-label]="'Começar o passo a passo: ' + r.titulo"
                  (click)="ajuda.comecarGuia(m)"
                >Começar o passo a passo</button>
              }
              @if (execDe(m); as ex) {
                <div class="mt-1.5 w-full rounded-lg border border-[var(--line-100)] bg-[var(--bg-200)] px-3 py-2 flex flex-col gap-1.5" data-teste="ajuda-diagnostico">
                  <p class="text-[13px] font-semibold text-[var(--ink)] m-0" data-teste="ajuda-diag-titulo">{{ ex.rotulo }}</p>
                  @for (v of verificacoesVisiveis(m, ex); track v.codigo) {
                    <p class="text-[12px] text-[var(--ink)] m-0 flex gap-1.5" data-teste="ajuda-diag-linha">
                      <span class="shrink-0 font-semibold" [class.text-emerald-400]="v.estado === 'ok'" [class.text-red-400]="v.estado === 'problema'" [class.text-amber-400]="v.estado === 'alerta'" aria-hidden="true">{{ simbolo(v) }}</span>
                      <span>{{ textoLinha(v) }}</span>
                    </p>
                  }
                  @if (ex.verificacoes.length > visiveisPorMensagem && !expandidas()[m.id]) {
                    <button type="button" class="self-start text-[12px] underline text-[var(--ink-muted)] bg-transparent border-0 p-0 cursor-pointer" data-teste="ajuda-diag-ver-todas" (click)="verTodas(m)">ver todas ({{ ex.verificacoes.length }})</button>
                  }
                  @for (c of ex.correcoes; track c.id) {
                    @if (ajuda.leitura() && c.estado === 'oferecida') {
                      <!-- arquivada: só leitura, sem botão -->
                    } @else if (estadoDe(c); as est) {
                      <p class="text-[12px] text-[var(--ink)] m-0" data-teste="ajuda-correcao-resultado" role="status">{{ est.fase === 'feito' ? '✓ feito: ' : '' }}{{ est.texto }}</p>
                    } @else if (c.estado === 'aplicada') {
                      <p class="text-[12px] text-[var(--ink)] m-0" data-teste="ajuda-correcao-resultado">✓ feito: {{ c.texto || c.titulo }}</p>
                    } @else if (c.estado === 'falhou') {
                      <p class="text-[12px] text-red-400 m-0" data-teste="ajuda-correcao-resultado">{{ c.texto || 'Não consegui aplicar.' }}</p>
                    } @else if (c.autonomia === 'confirmar') {
                      @if (c.soSindico && ajuda.porteiro()) {
                        <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-correcao-sindico">{{ c.titulo }}: o síndico faz isso</p>
                      } @else {
                        <button type="button" class="ps-btn ps-btn-sm self-start" data-teste="ajuda-correcao" (click)="ajuda.corrigir(c)">{{ c.titulo }}</button>
                      }
                    } @else if (c.autonomia === 'guia' && c.roteiroId && c.soSindico && ajuda.porteiro()) {
                      <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-correcao-sindico">{{ c.titulo }}: o síndico faz isso</p>
                    } @else if (c.autonomia === 'guia' && c.roteiroId) {
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm self-start" data-teste="ajuda-correcao-guia" [attr.aria-label]="'Mostrar na tela: ' + c.titulo" (click)="ajuda.mostrarNaTela(c)">Mostrar na tela</button>
                    }
                  }
                  @if (ajuda.resolveuPorExecucao()[ex.id]; as r) {
                    @if (r !== 'enviando') {
                      <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-resolveu-ok">Obrigado pela resposta.</p>
                    }
                  } @else if (ex.resolveu !== null && ex.resolveu !== undefined) {
                    <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-resolveu-ok">Obrigado pela resposta.</p>
                  } @else if (!ajuda.leitura() && (ex.correcoes.length || ex.verificacoes.length)) {
                    <div class="flex items-center gap-2 pt-1" data-teste="ajuda-resolveu">
                      <span class="text-[12px] text-[var(--ink-muted)]">Resolveu?</span>
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-teste="ajuda-resolveu-sim" (click)="ajuda.responderResolveu(ex.id, true)">Sim</button>
                      <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-teste="ajuda-resolveu-nao" (click)="ajuda.responderResolveu(ex.id, false)">Não</button>
                    </div>
                  }
                </div>
              }
              <span class="text-[11px] text-[var(--ink-subtle)] mt-0.5">Assistente Prestare (IA) · {{ m.criada_em | date: 'HH:mm' }}</span>
            </div>
          } @else {
            <div class="flex flex-col max-w-[85%]" [class.self-end]="deMim(m.autor_tipo)" [class.items-end]="deMim(m.autor_tipo)">
              <div
                class="rounded-lg px-3 py-2 text-[13px] whitespace-pre-wrap break-words text-[var(--ink)]"
                [class.bg-[var(--bg-300)]]="deMim(m.autor_tipo)"
                [class.bg-[var(--bg-200)]]="!deMim(m.autor_tipo)"
                data-teste="ajuda-mensagem"
              >{{ m.texto }}</div>
              <span class="text-[11px] text-[var(--ink-subtle)] mt-0.5">
                {{ deMim(m.autor_tipo) ? 'Você' : m.autor_tipo === 'sistema' ? 'Prestare' : m.autor_nome }} · {{ m.criada_em | date: 'HH:mm' }}
              </span>
            </div>
          }
        }
        @if (ajuda.leitura()) {
          <!-- só leitura -->
        } @else if (digitando()) {
          <p class="text-[12px] italic text-[var(--ink-muted)] m-0" data-teste="ajuda-digitando" aria-live="polite">{{ verificando() ? 'Verificando…' : 'Assistente está digitando…' }}</p>
        } @else if (ajuda.conversa() && aguardandoResposta()) {
          <p class="text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-enviada">
            Mensagem enviada — o suporte da Prestare vai responder aqui
          </p>
        }
        @if (ajuda.encerrada() && !ajuda.leitura()) {
          <p class="text-[12px] font-semibold text-[var(--ink-muted)] m-0" data-teste="ajuda-encerrada">Atendimento encerrado</p>
        }
      </div>

      @if (ajuda.iaAtiva() && !ajuda.leitura()) {
        <div class="flex items-center justify-between gap-2 px-4 py-2 border-t border-[var(--line-100)]">
          <span class="text-[12px] text-[var(--ink-muted)]">Quem responde agora é o Assistente Prestare (IA).</span>
          <button
            type="button"
            class="ps-btn ps-btn-sec ps-btn-sm shrink-0"
            data-teste="ajuda-atendente"
            [disabled]="ajuda.chamandoAtendente()"
            (click)="ajuda.chamarAtendente()"
          >Falar com atendente</button>
        </div>
      }
      <!-- Depois do "Falar com atendente" o botão some; o aviso é a mensagem "sistema" que a API grava. -->

      <!-- Suporte remoto: com sessão aberta (pedida ou ativa) o botão some; a faixa no topo mostra o estado e o Encerrar. -->
      @if (!ajuda.leitura() && !tela.sessao()) {
        <div class="flex flex-col gap-1 px-4 py-2 border-t border-[var(--line-100)]">
          <button
            type="button"
            class="ps-btn ps-btn-sec ps-btn-sm self-start"
            data-teste="ajuda-ver-tela"
            [disabled]="tela.pedindo()"
            (click)="pedirTela()"
          >{{ tela.pedindo() ? 'Pedindo…' : 'Deixar o suporte ver a tela' }}</button>
          @if (tela.erroPedido(); as erroTela) {
            <p class="text-[12px] text-red-400 m-0" role="alert" data-teste="ajuda-ver-tela-erro">{{ erroTela }}</p>
          }
        </div>
      }

      @if (ajuda.erro(); as erro) {
        <p class="px-4 py-2 text-[12px] text-red-400 m-0" role="alert" data-teste="ajuda-erro">{{ erro }}</p>
      }

      @if (!ajuda.leitura()) {
      <form class="flex gap-2 p-3 border-t border-[var(--line-100)]" (submit)="enviar($event)">
        <textarea
          data-teste="ajuda-texto"
          class="flex-1 resize-none rounded-lg border border-[var(--line-100)] bg-[var(--bg-200)] text-[var(--ink)] text-[13px] px-3 py-2"
          rows="2"
          maxlength="2000"
          placeholder="Descreva o problema…"
          [value]="texto()"
          (input)="texto.set($any($event.target).value)"
          (keydown.enter)="enter($event)"
        ></textarea>
        <button type="submit" class="ps-btn self-end" data-teste="ajuda-enviar" [disabled]="ajuda.enviando() || !texto().trim()">Enviar</button>
      </form>
      } @else {
        <p class="px-4 py-3 border-t border-[var(--line-100)] text-[12px] text-[var(--ink-muted)] m-0" data-teste="ajuda-somente-leitura">Conversa arquivada, só para leitura.</p>
      }
      }
    </aside>
  `,
})
export class AjudaPainelComponent {
  protected readonly ajuda = inject(AjudaService);
  protected readonly tela = inject(TelaSuporteService);
  protected readonly texto = signal('');
  protected readonly menuAberto = signal(false);
  /** Mensagens de diagnóstico com "ver todas" aberto (por id da mensagem). */
  protected readonly expandidas = signal<Record<number, true>>({});
  protected readonly visiveisPorMensagem = VERIFICACOES_VISIVEIS;
  private readonly botaoMenu = viewChild<ElementRef<HTMLElement>>('botaoMenu');
  private readonly menuLista = viewChild<ElementRef<HTMLElement>>('menuLista');
  /** Mensagens da tela: a conversa arquivada em leitura ou a conversa atual. */
  protected readonly visiveis = computed(() => this.ajuda.leitura()?.mensagens ?? this.ajuda.mensagens());
  /** "Assistente está digitando…": a última mensagem é do porteiro, a IA atende e ainda não passou DIGITANDO_MAX_MS. */
  protected readonly digitando = signal(false);
  /** A última mensagem é do porteiro há mais de VERIFICANDO_APOS_MS sem resposta: o aviso vira "Verificando…". */
  protected readonly verificando = signal(false);
  private readonly lista = viewChild<ElementRef<HTMLElement>>('lista');
  /** Prazo do aviso por id de mensagem: recarregar a lista não reinicia a contagem. */
  private prazoDigitando: { id: number; ate: number } | null = null;

  /** A partir de 1024 px o painel é coluna que empurra o conteúdo; abaixo, fica sobreposto. */
  /** Largura da coluna do interfone aberta (lida de --chamada-coluna no <html>) e da janela; reavaliadas ao abrir/fechar a chamada e no resize. */
  private readonly larguraJanela = signal(typeof window !== 'undefined' ? window.innerWidth : 1920);
  private readonly colunaChamada = signal(lerColunaChamada());
  /** Coluna só quando cabe; senão sobreposta, à esquerda da coluna do interfone (right = --chamada-coluna). */
  protected readonly emColuna = computed(() => cabeColunaAjuda(this.larguraJanela(), this.colunaChamada()));

  constructor() {
    const reler = () => {
      this.larguraJanela.set(window.innerWidth);
      this.colunaChamada.set(lerColunaChamada());
    };
    window.addEventListener('resize', reler);
    const obs = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(reler) : null;
    obs?.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    reler();
    // Publica a largura da coluna no <html> (o guia e as gavetas descontam); sobreposta ou fechada: sem --ajuda-coluna.
    effect(() => {
      const raiz = document.documentElement.style;
      const coluna = this.emColuna();
      const sobreposta = !coluna && this.larguraJanela() >= LARGURA_TELA_CHEIA_PX;
      if (coluna) raiz.setProperty(VAR_COLUNA_AJUDA, `${LARGURA_COLUNA_AJUDA_PX}px`);
      else raiz.removeProperty(VAR_COLUNA_AJUDA);
      if (sobreposta) raiz.setProperty(VAR_SOBREPOSTA_AJUDA, `${LARGURA_COLUNA_AJUDA_PX}px`);
      else raiz.removeProperty(VAR_SOBREPOSTA_AJUDA);
    });
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('resize', reler);
      obs?.disconnect();
      document.documentElement.style.removeProperty(VAR_COLUNA_AJUDA);
      document.documentElement.style.removeProperty(VAR_SOBREPOSTA_AJUDA);
    });
    // Rola para a última mensagem sempre que a lista muda.
    effect(() => {
      this.ajuda.mensagens();
      this.digitando();
      const el = this.lista()?.nativeElement;
      if (el) queueMicrotask(() => (el.scrollTop = el.scrollHeight));
    });

    effect((limpar) => {
      const ultima = this.ajuda.mensagens().at(-1);
      const espera = !!ultima && this.deMim(ultima.autor_tipo) && this.ajuda.iaAtiva();
      untracked(() => {
        if (!espera || !ultima) {
          this.digitando.set(false);
          this.verificando.set(false);
          return;
        }
        if (this.prazoDigitando?.id !== ultima.id) this.prazoDigitando = { id: ultima.id, ate: Date.now() + DIGITANDO_MAX_MS };
        const resta = this.prazoDigitando.ate - Date.now();
        this.digitando.set(resta > 0);
        if (resta <= 0) {
          this.verificando.set(false);
          return;
        }
        const ateVerificar = this.prazoDigitando.ate - DIGITANDO_MAX_MS + VERIFICANDO_APOS_MS - Date.now();
        this.verificando.set(ateVerificar <= 0);
        const t = setTimeout(() => {
          this.digitando.set(false);
          this.verificando.set(false);
        }, resta);
        const t2 = ateVerificar > 0 ? setTimeout(() => this.verificando.set(true), ateVerificar) : null;
        limpar(() => {
          clearTimeout(t);
          if (t2) clearTimeout(t2);
        });
      });
    });
  }

  protected fecharMenu(): void {
    if (this.menuAberto()) this.menuAberto.set(false);
  }

  /** Clique fora do menu (e fora do botão "⋯", que alterna sozinho) fecha o menu. */
  protected cliqueFora(ev: Event): void {
    if (!this.menuAberto()) return;
    const alvo = ev.target as Node | null;
    if (alvo && (this.menuLista()?.nativeElement.contains(alvo) || this.botaoMenu()?.nativeElement.contains(alvo))) return;
    this.menuAberto.set(false);
  }

  protected voltar(): void {
    this.menuAberto.set(false);
    this.ajuda.voltar();
  }

  protected verificacoesVisiveis(m: MensagemSuporte, ex: ExecucaoDiag): VerificacaoDiag[] {
    return this.expandidas()[m.id] ? ex.verificacoes : ex.verificacoes.slice(0, VERIFICACOES_VISIVEIS);
  }

  protected verTodas(m: MensagemSuporte): void {
    this.expandidas.update((e) => ({ ...e, [m.id]: true }));
  }

  protected async nova(): Promise<void> {
    this.menuAberto.set(false);
    if (await this.ajuda.arquivar()) this.texto.set('');
  }

  protected async arquivar(): Promise<void> {
    this.menuAberto.set(false);
    if (await this.ajuda.arquivar()) this.texto.set('');
  }

  protected async limpar(): Promise<void> {
    this.menuAberto.set(false);
    await this.ajuda.limparTela();
  }

  protected async arquivadas(): Promise<void> {
    this.menuAberto.set(false);
    await this.ajuda.abrirArquivadas();
  }

  /** O aviso só vale enquanto a última mensagem é nossa (ninguém do suporte respondeu depois). */
  protected aguardandoResposta(): boolean {
    const ms = this.ajuda.mensagens();
    return ms.length > 0 && this.deMim(ms[ms.length - 1].autor_tipo);
  }

  protected deMim(autor: string): boolean {
    return autor === 'porteiro' || autor === 'sindico';
  }

  /** Roteiro do console de uma mensagem `guia` (id que o console não conhece → sem botão). */
  protected roteiroDe(m: MensagemSuporte): RoteiroGuia | null {
    return roteiroGuiaPorId(roteiroDaMensagem(m));
  }

  protected execDe(m: MensagemSuporte): ExecucaoDiag | null {
    return execucaoDaMensagem(m);
  }

  protected simbolo(v: VerificacaoDiag): string {
    return v.estado === 'ok' ? '✓' : v.estado === 'problema' ? '✗' : v.estado === 'alerta' ? '!' : '—';
  }

  protected textoLinha(v: VerificacaoDiag): string {
    return v.estado === 'nao_verificado' ? `${v.titulo}: não consegui verificar` : v.texto || v.titulo;
  }

  protected estadoDe(c: CorrecaoDiag) {
    return this.ajuda.estadoCorrecoes()[c.id] ?? null;
  }

  /** "Deixar o suporte ver a tela": a sessão fica amarrada a este console (e à conversa, se houver). */
  protected pedirTela(): void {
    void this.tela.pedir(this.ajuda.conversa()?.id ?? null);
  }

  protected enter(e: Event): void {
    const ev = e as KeyboardEvent;
    if (ev.shiftKey) return;
    ev.preventDefault();
    void this.enviar();
  }

  protected async enviar(e?: Event): Promise<void> {
    e?.preventDefault();
    if (await this.ajuda.enviar(this.texto())) this.texto.set('');
  }
}
