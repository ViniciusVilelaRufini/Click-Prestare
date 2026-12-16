import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ResumoGrupoSaude, SaudeService } from './saude.service';

/**
 * Card "Saúde do condomínio" do Dashboard (mesmo formato `ps-kpi`, ocupa a linha inteira da grade de KPIs): total de
 * itens abertos e os 3 maiores grupos, com link para /saude. "Tudo em ordem" só quando nenhum grupo deixou de ser lido.
 */
@Component({
  selector: 'app-saude-resumo',
  standalone: true,
  imports: [RouterLink],
  host: { class: 'ps-kpi col-span-full', '[class.ps-tone-warn]': 'total() > 0' },
  template: `
<a routerLink="/configuracoes" [queryParams]="{ aba: 'saude' }" class="group flex flex-wrap items-center justify-between gap-4 cursor-pointer" data-teste="saude-resumo"
   [attr.aria-label]="'Saúde do condomínio: ' + rotulo()">
  <span class="flex items-center gap-3 min-w-0">
    <span class="ps-kic"><svg class="w-[17px] h-[17px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M4.318 6.318a4.5 4.5 0 016.364 0L12 7.636l1.318-1.318a4.5 4.5 0 116.364 6.364L12 20.364l-7.682-7.682a4.5 4.5 0 010-6.364z"/>
    </svg></span>
    <span class="ps-kpi-lab">Saúde do condomínio</span>
    @if (estado() === 'carregado') {
      @if (total() > 0) {
        <span class="ps-num !text-[32px] !leading-[32px] tabular-nums" data-teste="saude-resumo-total">{{ total() }}</span>
        <span class="text-sm text-[var(--ink-muted)]">{{ total() === 1 ? 'item aberto' : 'itens abertos' }}</span>
      } @else if (tudoEmOrdem()) {
        <span class="ps-tag" data-teste="saude-tudo-em-ordem"><span class="ps-dot ps-dot-ok"></span>Tudo em ordem</span>
      }
      @if (algumNaoLido()) {
        <span class="ps-tag" data-teste="saude-resumo-nao-lido"><span class="ps-dot ps-dot-warn"></span>Parte não pôde ser lida agora</span>
      }
    } @else if (estado() === 'erro') {
      <span class="ps-cap text-[var(--signal-danger)]">Falha ao carregar</span>
    }
  </span>
  <span class="flex flex-wrap items-center gap-2">
    @for (g of maiores(); track g.tipo) {
      <span class="ps-tag" [attr.data-grupo]="g.tipo"><span class="ps-dot ps-dot-warn"></span>{{ g.titulo }}: {{ g.total }}</span>
    }
    <span class="ps-label !text-[10px] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">Acessar</span>
    <svg class="w-3.5 h-3.5 transition-transform group-hover:translate-x-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 5l7 7-7 7"/>
    </svg>
  </span>
</a>
  `,
})
export class SaudeResumoComponent implements OnInit {
  private readonly saude = inject(SaudeService);

  readonly grupos = signal<ResumoGrupoSaude[]>([]);
  readonly estado = signal<'carregando' | 'carregado' | 'erro'>('carregando');

  readonly total = computed(() => this.grupos().filter((g) => !g.naoVerificado).reduce((s, g) => s + (g.total || 0), 0));
  readonly algumNaoLido = computed(() => this.grupos().some((g) => g.naoVerificado));
  readonly tudoEmOrdem = computed(() => this.estado() === 'carregado' && this.total() === 0 && !this.algumNaoLido());
  readonly maiores = computed(() =>
    this.grupos().filter((g) => !g.naoVerificado && g.total > 0).sort((a, b) => b.total - a.total).slice(0, 3),
  );
  readonly rotulo = computed(() => {
    if (this.estado() !== 'carregado') return 'abrir';
    if (this.total() > 0) return `${this.total()} ${this.total() === 1 ? 'item aberto' : 'itens abertos'}`;
    return this.tudoEmOrdem() ? 'tudo em ordem' : 'parte não pôde ser lida agora';
  });

  ngOnInit(): void {
    void this.carregar();
  }

  async carregar(): Promise<void> {
    try {
      const r = await firstValueFrom(this.saude.resumo());
      this.grupos.set(Array.isArray(r) ? r : []);
      this.estado.set('carregado');
    } catch {
      this.estado.set('erro');
    }
  }
}
