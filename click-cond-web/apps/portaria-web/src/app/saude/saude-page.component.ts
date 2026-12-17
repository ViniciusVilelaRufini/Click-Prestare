import { Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { AjudaService } from '../ajuda/ajuda.service';
import { ToastService } from '../shared/toast.service';
import { GrupoSaude, ItemSaude, PainelSaude, RespostaResolver, SaudeService, TipoItemSaude } from './saude.service';

export const TEXTO_VARREDURA_DESLIGADA = 'Conferência noturna das fotos desligada pelo síndico (logo abaixo, nesta aba)';
export const TEXTO_NAO_VERIFICADO = 'Não consegui ler isto agora';
export const TEXTO_ITEM_RESOLVIDO = 'Esse item já foi resolvido';
/** Para que serve a área (aparece no topo da aba em Configurações). */
export const TEXTO_PARA_QUE_SERVE =
  'O que está atrapalhando a portaria agora — rosto que não foi para o facial, foto ruim, possível cadastro duplicado, aparelho fora do ar, PIN ou encomenda presa, morador sem o app ou sem o aceite da biometria — com o botão Resolver ao lado de cada item.';
export const TEXTO_CORRECAO_FALHOU = 'Não deu certo agora. Tente de novo ou peça ajuda no botão Ajuda.';
const ATUALIZAR_MS = 60_000;

const PARTES = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** "DD/MM às HH:MM" no horário de Brasília ('' se inválido). */
export function quandoBrasilia(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return '';
  const p: Record<string, string> = {};
  for (const x of PARTES.formatToParts(d)) p[x.type] = x.value;
  return `${p['day']}/${p['month']} às ${p['hour'] === '24' ? '00' : p['hour']}:${p['minute']}`;
}

/** Grupos que dependem do morador (aceitar a biometria, instalar o app): seção à parte, sem cor de perigo. */
export const TIPOS_PENDENCIAS: ReadonlySet<TipoItemSaude> = new Set<TipoItemSaude>(['aguardando_aceite', 'sem_app']);
/** Itens mostrados ao abrir um grupo e a cada "Mostrar mais". */
export const PASSO_ITENS = 10;
const BUSCA_MIN = 2;
const BUSCA_MAX = 60;
const ESPERA_BUSCA_MS = 300;
/** Quanto pedir à API quando acabar o que veio no painel. */
const LOTE_API = 50;

/**
 * Tela "Saúde do condomínio" (porteiro e síndico): um índice do que está errado agora, lido ao vivo pela API.
 * Cada grupo é uma linha fechada (um aberto por vez, 10 itens e "Mostrar mais"); a busca procura morador, unidade ou
 * aparelho na API. Botão Resolver: correção simples aplica na hora; o resto abre o "Pedir ajuda" com o diagnóstico.
 */
@Component({
  selector: 'app-saude-page',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet],
  template: `
<div [class]="embutido ? 'space-y-5' : 'min-h-screen p-6 lg:p-8 space-y-5'">
  <div [class]="embutido ? 'flex flex-wrap items-start justify-between gap-4' : 'ps-phead'">
    <div class="ps-phead-t min-w-0">
      @if (embutido) {
        <h2 class="ps-h2">Saúde do condomínio</h2>
        <p class="text-sm text-[var(--ink-muted)]" data-teste="saude-para-que">{{ textoParaQue }}</p>
      } @else {
        <h1 class="ps-h1">Saúde do condomínio</h1>
      }
      @if (painel(); as p) {
        @if (p.varreduraLigada === false) {
          <p class="ps-cap mt-1" data-teste="saude-varredura-desligada">{{ textoDesligada }}</p>
        } @else {
          <p class="ps-cap mt-1" data-teste="saude-fotos">{{ textoFotos() }}</p>
        }
      }
    </div>
    <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" (click)="carregar()" [disabled]="carregando()">Atualizar</button>
  </div>

  <div class="flex flex-wrap gap-2">
    <label class="ps-field flex-1 min-w-[220px]">
      <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
      </svg>
      <input #campoBusca type="text" data-teste="saude-busca" aria-label="Buscar morador, unidade ou aparelho"
             placeholder="Buscar morador, unidade ou aparelho" [attr.maxlength]="buscaMax"
             [value]="textoBusca()" (input)="aoDigitar(campoBusca.value)" />
    </label>
    @if (textoBusca()) {
      <button type="button" class="ps-btn ps-btn-sec" data-teste="saude-limpar-busca" (click)="limparBusca()">Limpar busca</button>
    }
  </div>

  @if (erro()) {
    <div class="ps-panel p-5 text-sm text-[var(--signal-danger)]" role="alert">{{ erro() }}</div>
  }

  @if (buscaAtiva(); as q) {
    <section class="space-y-3" data-teste="saude-resultados" aria-live="polite">
      @if (resultado(); as r) {
        @if (!r.grupos.length) {
          <div class="ps-panel p-6 text-center text-sm text-[var(--ink-muted)]" data-teste="saude-sem-resultado">
            Nada encontrado para “{{ q }}”.
          </div>
        }
        @for (g of r.grupos; track g.tipo) {
          <div class="ps-panel" [attr.data-grupo]="g.tipo">
            <div class="flex items-center gap-3 px-4 py-3 border-b border-[var(--line-100)]">
              <span class="ps-dot" [class.ps-dot-danger]="!ehPendencia(g)"></span>
              <span class="flex-1 min-w-0 font-medium">{{ g.titulo }}</span>
              <span class="ps-tag">{{ g.total }}</span>
            </div>
            <ng-container *ngTemplateOutlet="listaTpl; context: { $implicit: g.itens }" />
            @if (g.total > g.itens.length) {
              <p class="px-4 py-2 ps-cap">Mostrando {{ g.itens.length }} de {{ g.total }}. Escreva mais para achar o que procura.</p>
            }
          </div>
        }
      } @else if (buscando()) {
        <div class="ps-panel p-6 text-center text-sm text-[var(--ink-muted)]">Buscando…</div>
      }
    </section>
  } @else if (painel(); as p) {
    @if (!p.grupos.length) {
      <div class="ps-panel ps-empty p-8 text-center" data-teste="saude-tudo-certo">
        <p class="ps-h2">Tudo em ordem</p>
        <p class="text-sm text-[var(--ink-muted)] mt-1">Nada precisa de atenção agora.</p>
      </div>
    } @else {
      <section class="ps-panel" data-secao="acao">
        <div class="px-4 py-3 border-b border-[var(--line-100)]">
          <h3 class="font-semibold">Precisa de ação</h3>
        </div>
        @if (gruposAcao().length) {
          <ul class="divide-y divide-[var(--line-100)]">
            @for (g of gruposAcao(); track g.tipo) {
              <ng-container *ngTemplateOutlet="grupoTpl; context: { $implicit: g, perigo: true }" />
            }
          </ul>
        } @else {
          <p class="px-4 py-3 text-sm text-[var(--ink-muted)]">Nada urgente agora.</p>
        }
      </section>
      @if (gruposPendencias().length) {
        <section class="ps-panel" data-secao="pendencias">
          <div class="px-4 py-3 border-b border-[var(--line-100)]">
            <h3 class="font-semibold">Pendências dos moradores</h3>
            <p class="ps-cap">Dependem do morador: aceitar a biometria ou instalar o app.</p>
          </div>
          <ul class="divide-y divide-[var(--line-100)]">
            @for (g of gruposPendencias(); track g.tipo) {
              <ng-container *ngTemplateOutlet="grupoTpl; context: { $implicit: g, perigo: false }" />
            }
          </ul>
        </section>
      }
    }
  } @else if (carregando()) {
    <div class="ps-panel p-8 text-center text-sm text-[var(--ink-muted)]">Carregando…</div>
  }

  <p class="ps-cap">A lista se atualiza sozinha a cada minuto.@if (!embutido) { <a routerLink="/dashboard" class="underline">Voltar ao Dashboard</a>}</p>
</div>

<ng-template #grupoTpl let-g let-perigo="perigo">
  <li [attr.data-grupo]="g.tipo">
    @if (g.naoVerificado) {
      <div class="flex items-center gap-3 px-4 py-3">
        <span class="ps-dot ps-dot-warn"></span>
        <span class="flex-1 min-w-0 font-medium">{{ g.titulo }}</span>
        <span class="ps-cap">{{ textoNaoVerificado }}</span>
      </div>
    } @else {
      <button type="button" data-teste="saude-grupo-abrir" (click)="alternar(g)"
              class="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-[var(--bg-300)]"
              [attr.aria-expanded]="aberto() === g.tipo">
        <span class="ps-dot" [class.ps-dot-danger]="perigo"></span>
        <span class="flex-1 min-w-0 font-medium">{{ g.titulo }}</span>
        <span class="ps-tag">{{ g.total }}</span>
        <svg class="w-4 h-4 shrink-0 transition-transform" [class.rotate-90]="aberto() === g.tipo"
             fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
        </svg>
      </button>
      @if (aberto() === g.tipo) {
        <div class="border-t border-[var(--line-100)] bg-[var(--bg-100)]">
          <ng-container *ngTemplateOutlet="listaTpl; context: { $implicit: visiveis(g) }" />
          @if (faltam(g) > 0) {
            <div class="px-4 py-2">
              <button type="button" class="ps-btn ps-btn-ghost ps-btn-sm" data-teste="saude-mais"
                      [disabled]="carregandoMais()" (click)="mostrarMais(g)">
                {{ carregandoMais() ? 'Carregando…' : 'Mostrar mais (faltam ' + faltam(g) + ')' }}
              </button>
            </div>
          }
        </div>
      }
    }
  </li>
</ng-template>

<ng-template #listaTpl let-itens>
  <ul class="divide-y divide-[var(--line-100)]">
    @for (it of itens; track it.chave) {
      <li class="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4" [attr.data-item]="it.chave">
        <p class="min-w-0 text-sm">
          <span class="font-semibold">{{ it.titulo }}</span>
          <span class="text-[var(--ink-muted)]"> · {{ it.texto }}</span>
          @if (desde(it); as d) {
            <span class="ps-cap whitespace-nowrap"> · Desde {{ d }}</span>
          }
        </p>
        <button type="button" class="ps-btn ps-btn-sm shrink-0 self-start sm:self-auto" data-teste="saude-resolver"
                [disabled]="resolvendo() !== null" (click)="resolver(it)">
          {{ resolvendo() === it.chave ? 'Resolvendo…' : 'Resolver' }}
        </button>
      </li>
    }
  </ul>
</ng-template>
  `,
})
export class SaudePageComponent implements OnInit, OnDestroy {
  /** Dentro da aba de Configurações: sem o cabeçalho de página e sem o link de volta. */
  @Input() embutido = false;
  readonly textoParaQue = TEXTO_PARA_QUE_SERVE;
  readonly buscaMax = BUSCA_MAX;
  private readonly saude = inject(SaudeService);
  private readonly ajuda = inject(AjudaService);
  private readonly toast = inject(ToastService);

  readonly painel = signal<PainelSaude | null>(null);
  readonly carregando = signal(false);
  readonly erro = signal<string | null>(null);
  /** Chave do item em Resolver (um por vez: todos os botões ficam desabilitados). */
  readonly resolvendo = signal<string | null>(null);
  readonly textoDesligada = TEXTO_VARREDURA_DESLIGADA;
  readonly textoNaoVerificado = TEXTO_NAO_VERIFICADO;

  /** Grupo aberto (um por vez) e quantos itens dele estão à mostra. */
  readonly aberto = signal<TipoItemSaude | null>(null);
  readonly mostrar = signal(PASSO_ITENS);
  /** Itens além dos 50 do painel, trazidos da API com `tipo` + `desde`. */
  readonly extras = signal<Partial<Record<TipoItemSaude, ItemSaude[]>>>({});
  /** A API não devolveu mais nada: o total do painel estava velho. */
  private readonly esgotados = signal<ReadonlySet<TipoItemSaude>>(new Set());
  readonly carregandoMais = signal(false);

  /** O que está no campo; `buscaAtiva` é o texto já mandado à API (2 letras ou mais). */
  readonly textoBusca = signal('');
  readonly buscaAtiva = signal<string | null>(null);
  readonly resultado = signal<PainelSaude | null>(null);
  readonly buscando = signal(false);

  readonly gruposAcao = computed(() => (this.painel()?.grupos ?? []).filter((g) => !TIPOS_PENDENCIAS.has(g.tipo)));
  readonly gruposPendencias = computed(() => (this.painel()?.grupos ?? []).filter((g) => TIPOS_PENDENCIAS.has(g.tipo)));

  readonly textoFotos = computed(() => {
    const q = quandoBrasilia(this.painel()?.ultimaVarreduraEm);
    return q ? `Fotos conferidas pela última vez em ${q}` : 'Fotos ainda não conferidas';
  });

  private timer: ReturnType<typeof setInterval> | null = null;
  private esperaBusca: ReturnType<typeof setTimeout> | null = null;
  private seqBusca = 0;
  private deNovo = false;
  private readonly aoVoltar = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void this.carregar();
  };

  ngOnInit(): void {
    void this.carregar();
    this.timer = setInterval(() => void this.carregar(), ATUALIZAR_MS);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.aoVoltar);
    if (typeof window !== 'undefined') window.addEventListener('focus', this.aoVoltar);
  }

  ngOnDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.esperaBusca) clearTimeout(this.esperaBusca);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.aoVoltar);
    if (typeof window !== 'undefined') window.removeEventListener('focus', this.aoVoltar);
  }

  desde(it: ItemSaude): string {
    return quandoBrasilia(it.desde);
  }

  ehPendencia(g: GrupoSaude): boolean {
    return TIPOS_PENDENCIAS.has(g.tipo);
  }

  /** O que já veio do grupo: os do painel e os trazidos depois (sem repetir). */
  private carregados(g: GrupoSaude): ItemSaude[] {
    const mais = this.extras()[g.tipo];
    if (!mais?.length) return g.itens;
    const vistos = new Set(g.itens.map((i) => i.chave));
    return [...g.itens, ...mais.filter((i) => !vistos.has(i.chave))];
  }

  private totalDe(g: GrupoSaude): number {
    return this.esgotados().has(g.tipo) ? this.carregados(g).length : g.total;
  }

  visiveis(g: GrupoSaude): ItemSaude[] {
    return this.carregados(g).slice(0, this.mostrar());
  }

  faltam(g: GrupoSaude): number {
    return Math.max(0, this.totalDe(g) - this.visiveis(g).length);
  }

  /** Abre o grupo (fechando o outro) com os 10 primeiros; clicar no aberto fecha. */
  alternar(g: GrupoSaude): void {
    if (this.aberto() === g.tipo) {
      this.aberto.set(null);
      return;
    }
    this.aberto.set(g.tipo);
    this.mostrar.set(PASSO_ITENS);
  }

  /** Mais 10. Quando acabar o que veio no painel, pede o resto à API (`tipo` + `desde`). */
  async mostrarMais(g: GrupoSaude): Promise<void> {
    if (this.carregandoMais()) return;
    const alvo = this.mostrar() + PASSO_ITENS;
    const ja = this.carregados(g);
    if (alvo > ja.length && ja.length < this.totalDe(g)) {
      this.carregandoMais.set(true);
      try {
        const r = await firstValueFrom(this.saude.consultar({ tipo: g.tipo, desde: ja.length, limite: LOTE_API }));
        const novos = r.grupos.find((x) => x.tipo === g.tipo)?.itens ?? [];
        if (!novos.length) this.esgotados.update((s) => new Set(s).add(g.tipo));
        this.extras.update((e) => ({ ...e, [g.tipo]: [...(e[g.tipo] ?? []), ...novos] }));
      } catch (e) {
        this.toast.error(mensagemDoErro(e, 'Não consegui carregar mais agora. Tente de novo.'), 5000);
        return;
      } finally {
        this.carregandoMais.set(false);
      }
    }
    this.mostrar.set(alvo);
  }

  /** Campo de busca: espera 300 ms sem digitar; com menos de 2 letras volta ao índice. */
  aoDigitar(valor: string): void {
    this.textoBusca.set(valor);
    if (this.esperaBusca) clearTimeout(this.esperaBusca);
    this.esperaBusca = null;
    const q = valor.trim().slice(0, BUSCA_MAX);
    if (q.length < BUSCA_MIN) {
      this.seqBusca++;
      this.buscaAtiva.set(null);
      this.resultado.set(null);
      return;
    }
    this.esperaBusca = setTimeout(() => {
      this.esperaBusca = null;
      this.buscaAtiva.set(q);
      this.resultado.set(null);
      void this.buscar();
    }, ESPERA_BUSCA_MS);
  }

  limparBusca(): void {
    this.aoDigitar('');
  }

  /** Busca na API o texto ativo; resposta atrasada de uma busca anterior é descartada. */
  private async buscar(): Promise<void> {
    const q = this.buscaAtiva();
    if (!q) return;
    const seq = ++this.seqBusca;
    this.buscando.set(true);
    try {
      const r = await firstValueFrom(this.saude.consultar({ busca: q }));
      if (seq === this.seqBusca) {
        this.resultado.set(r);
        this.erro.set(null);
      }
    } catch {
      if (seq === this.seqBusca) this.erro.set('Não consegui buscar agora. Tente de novo.');
    } finally {
      if (seq === this.seqBusca) this.buscando.set(false);
    }
  }

  /**
   * Uma leitura por vez; pedido no meio de outra leitura faz mais uma volta no fim (o item resolvido some). Mantém o
   * grupo aberto e quantos itens estão à mostra; refaz a busca ativa e os itens trazidos além dos 50 do grupo aberto.
   */
  async carregar(): Promise<void> {
    if (this.carregando()) {
      this.deNovo = true;
      return;
    }
    this.carregando.set(true);
    try {
      this.painel.set(await firstValueFrom(this.saude.painel()));
      this.erro.set(null);
      await this.recarregarExtras();
    } catch {
      this.erro.set('Não consegui carregar a Saúde do condomínio agora.');
    } finally {
      this.carregando.set(false);
    }
    if (this.buscaAtiva()) await this.buscar();
    if (this.deNovo) {
      this.deNovo = false;
      await this.carregar();
    }
  }

  /** Painel novo: os itens extras dos grupos fechados saem; os do grupo aberto são pedidos de novo. */
  private async recarregarExtras(): Promise<void> {
    const tipo = this.aberto();
    const antes = tipo ? this.extras()[tipo] : undefined;
    this.extras.set({});
    this.esgotados.set(new Set());
    const g = tipo ? this.painel()?.grupos.find((x) => x.tipo === tipo) : undefined;
    if (!g || !antes?.length || g.itens.length >= g.total) return;
    try {
      const r = await firstValueFrom(
        this.saude.consultar({ tipo: g.tipo, desde: g.itens.length, limite: Math.min(100, Math.max(LOTE_API, antes.length)) }),
      );
      this.extras.set({ [g.tipo]: r.grupos.find((x) => x.tipo === g.tipo)?.itens ?? [] });
    } catch {
      // Sem os extras, o "Mostrar mais" pede de novo.
    }
  }

  /** Resolver: aplicada → aviso e recarrega; chat → abre o "Pedir ajuda" com o diagnóstico; 404 → já resolvido. */
  async resolver(it: ItemSaude): Promise<void> {
    if (this.resolvendo() !== null) return;
    this.resolvendo.set(it.chave);
    try {
      let r: RespostaResolver;
      try {
        r = await firstValueFrom(this.saude.resolver(it));
      } catch (e) {
        if (e instanceof HttpErrorResponse && e.status === 404) {
          this.toast.info(TEXTO_ITEM_RESOLVIDO, 4000);
          await this.carregar();
        } else {
          this.toast.error(mensagemDoErro(e, 'Não consegui resolver agora. Tente de novo.'), 5000);
        }
        return;
      }
      if (r.acao === 'aplicada') {
        if (r.ok) this.toast.success(r.texto, 5000);
        // Com ok:false o texto pode trazer o erro bruto do aparelho: o porteiro vê uma frase fixa.
        else this.toast.error(TEXTO_CORRECAO_FALHOU, 6000);
        await this.carregar();
        return;
      }
      try {
        await firstValueFrom(this.saude.abrirConversaDiagnostico(r.idExecucao));
      } catch (e) {
        this.toast.error(mensagemDoErro(e, 'Não consegui abrir a conversa com o diagnóstico. Tente de novo.'), 5000);
        return;
      }
      await this.ajuda.carregar();
      await this.ajuda.abrir();
    } finally {
      this.resolvendo.set(null);
    }
  }
}

function mensagemDoErro(e: unknown, padrao: string): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return 'Sem conexão com o servidor. Tente de novo.';
    // Frases fixas: a `message` crua da API não vai para a tela nestes dois casos.
    if (e.status === 404) return TEXTO_ITEM_RESOLVIDO;
    if (e.status === 429) return 'Muitas tentativas. Espere um pouco e tente de novo.';
    const m = (e.error as any)?.message;
    if (e.status < 500 && typeof m === 'string' && m.trim()) return m;
  }
  return padrao;
}
