import { Component, Input, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AjudaService } from '../ajuda/ajuda.service';
import { ToastService } from '../shared/toast.service';
import { ItemSaude, PainelSaude, RespostaResolver, SaudeService } from './saude.service';

export const TEXTO_VARREDURA_DESLIGADA = 'Conferência noturna das fotos desligada pelo síndico (logo abaixo, nesta aba)';
export const TEXTO_NAO_VERIFICADO = 'Não consegui ler isto agora';
export const TEXTO_ITEM_RESOLVIDO = 'Esse item já foi resolvido';
/** Para que serve a área (aparece no topo da aba em Configurações). */
export const TEXTO_PARA_QUE_SERVE =
  'O que está atrapalhando a portaria agora — rosto que não foi para o facial, foto ruim, aparelho fora do ar, PIN ou encomenda presa, morador sem o app ou sem o aceite da biometria — com o botão Resolver ao lado de cada item.';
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

/**
 * Tela "Saúde do condomínio" (porteiro e síndico): o que está errado agora, lido ao vivo pela API, com o botão
 * Resolver. Correção simples aplica na hora; o resto abre o "Pedir ajuda" com o diagnóstico pronto.
 */
@Component({
  selector: 'app-saude-page',
  standalone: true,
  imports: [RouterLink],
  template: `
<div [class]="embutido ? 'space-y-6' : 'min-h-screen p-6 lg:p-8 space-y-6'">
  <div [class]="embutido ? 'flex flex-wrap items-start justify-between gap-4' : 'ps-phead'">
    <div class="ps-phead-t">
      @if (embutido) {
        <h2 class="ps-h2">Saúde do condomínio</h2>
        <p class="text-sm text-[var(--ink-muted)]" data-teste="saude-para-que">{{ textoParaQue }}</p>
      } @else {
        <h1 class="ps-h1">Saúde do condomínio</h1>
      }
      @if (painel(); as p) {
        @if (p.varreduraLigada === false) {
          <p class="text-sm" data-teste="saude-varredura-desligada">{{ textoDesligada }}</p>
        } @else {
          <p class="text-sm" data-teste="saude-fotos">{{ textoFotos() }}</p>
        }
      } @else {
        <p class="text-sm">O que precisa de atenção agora: fotos, faciais, aparelhos, PIN e encomendas.</p>
      }
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="ps-btn ps-btn-sec" (click)="carregar()" [disabled]="carregando()">Atualizar</button>
    </div>
  </div>

  @if (erro()) {
    <div class="ps-panel p-5 text-sm text-[var(--signal-danger)]" role="alert">{{ erro() }}</div>
  }

  @if (painel(); as p) {
    @if (!p.grupos.length) {
      <div class="ps-panel ps-empty p-8 text-center" data-teste="saude-tudo-certo">
        <p class="ps-h2">Tudo em ordem</p>
        <p class="text-sm text-[var(--ink-muted)] mt-1">Nada precisa de atenção agora.</p>
      </div>
    }
    @for (g of p.grupos; track g.tipo) {
      <section class="ps-panel" [attr.data-grupo]="g.tipo">
        <div class="ps-panel-head">
          <h2 class="ps-h2">{{ g.titulo }}</h2>
          @if (g.naoVerificado) {
            <span class="ps-tag"><span class="ps-dot ps-dot-warn"></span>{{ textoNaoVerificado }}</span>
          } @else {
            <span class="ps-tag">{{ g.total }}</span>
          }
        </div>
        @if (g.naoVerificado) {
          <p class="px-5 py-4 text-sm text-[var(--ink-muted)]">{{ textoNaoVerificado }}. Tente de novo em instantes.</p>
        } @else {
          <ul class="divide-y divide-[var(--line-100)]">
            @for (it of g.itens; track it.chave) {
              <li class="flex items-start justify-between gap-4 px-5 py-3" [attr.data-item]="it.chave">
                <div class="min-w-0">
                  <p class="font-medium truncate">{{ it.titulo }}</p>
                  <p class="text-sm text-[var(--ink-muted)]">{{ it.texto }}</p>
                  @if (desde(it); as d) {
                    <p class="ps-cap mt-0.5">Desde {{ d }}</p>
                  }
                </div>
                <button type="button" class="ps-btn ps-btn-sm shrink-0" data-teste="saude-resolver"
                        [disabled]="resolvendo() !== null" (click)="resolver(it)">
                  {{ resolvendo() === it.chave ? 'Resolvendo…' : 'Resolver' }}
                </button>
              </li>
            }
          </ul>
          @if (g.total > g.itens.length) {
            <p class="px-5 py-3 ps-cap">Mostrando {{ g.itens.length }} de {{ g.total }}.</p>
          }
        }
      </section>
    }
  } @else if (carregando()) {
    <div class="ps-panel p-8 text-center text-sm text-[var(--ink-muted)]">Carregando…</div>
  }

  <p class="ps-cap">A lista se atualiza sozinha a cada minuto.@if (!embutido) { <a routerLink="/dashboard" class="underline">Voltar ao Dashboard</a>}</p>
</div>
  `,
})
export class SaudePageComponent implements OnInit, OnDestroy {
  /** Dentro da aba de Configurações: sem o cabeçalho de página e sem o link de volta. */
  @Input() embutido = false;
  readonly textoParaQue = TEXTO_PARA_QUE_SERVE;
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

  readonly textoFotos = computed(() => {
    const q = quandoBrasilia(this.painel()?.ultimaVarreduraEm);
    return q ? `Fotos conferidas pela última vez em ${q}` : 'Fotos ainda não conferidas';
  });

  private timer: ReturnType<typeof setInterval> | null = null;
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
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.aoVoltar);
    if (typeof window !== 'undefined') window.removeEventListener('focus', this.aoVoltar);
  }

  desde(it: ItemSaude): string {
    return quandoBrasilia(it.desde);
  }

  /** Uma leitura por vez; pedido no meio de outra leitura faz mais uma volta no fim (o item resolvido some). */
  async carregar(): Promise<void> {
    if (this.carregando()) {
      this.deNovo = true;
      return;
    }
    this.carregando.set(true);
    try {
      this.painel.set(await firstValueFrom(this.saude.painel()));
      this.erro.set(null);
    } catch {
      this.erro.set('Não consegui carregar a Saúde do condomínio agora.');
    } finally {
      this.carregando.set(false);
    }
    if (this.deNovo) {
      this.deNovo = false;
      await this.carregar();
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
