import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { PassoGuia, RoteiroGuia, roteiroGuiaPorId } from './roteiros';

/** Chave do progresso na sessionStorage (retoma depois de F5; a navegação interna não perde o estado). */
export const CHAVE_GUIA = 'prestare.ajuda.guia.v1';

/** Caminho sem query/fragmento ("/delivery?registrar=1" → "/delivery"). */
export function caminhoDaRota(url: string | null | undefined): string {
  return (url ?? '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
}

function ler(): { id: string; passo: number } | null {
  try {
    const bruto = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(CHAVE_GUIA) : null;
    if (!bruto) return null;
    const v = JSON.parse(bruto) as { id?: unknown; passo?: unknown };
    return typeof v.id === 'string' && typeof v.passo === 'number' ? { id: v.id, passo: v.passo } : null;
  } catch {
    return null;
  }
}

function gravar(v: { id: string; passo: number } | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (v) sessionStorage.setItem(CHAVE_GUIA, JSON.stringify(v));
    else sessionStorage.removeItem(CHAVE_GUIA);
  } catch {
    /* sem storage o guia só não retoma depois do F5 */
  }
}

/**
 * Estado do tutorial em tempo real ("passo a passo") da Ajuda. Só estado e navegação: a parte de DOM
 * (achar a âncora, destacar, ouvir clique/digitação) é do GuiaOverlayComponent.
 */
@Injectable({ providedIn: 'root' })
export class GuiaService {
  private readonly router = inject(Router);

  readonly roteiro = signal<RoteiroGuia | null>(null);
  readonly indice = signal(0);
  /** Aviso no balão (ex.: "Abra a tela Visitantes pelo menu."); some ao mudar de passo. */
  readonly aviso = signal<string | null>(null);
  /** Muda a cada passo (e ao parar/recomeçar): o overlay reinicia a procura da âncora. */
  readonly geracao = signal(0);

  readonly ativo = computed(() => this.roteiro() !== null);
  readonly passo = computed<PassoGuia | null>(() => this.roteiro()?.passos[this.indice()] ?? null);
  readonly total = computed(() => this.roteiro()?.passos.length ?? 0);
  readonly ultimo = computed(() => this.ativo() && this.indice() >= this.total() - 1);

  constructor() {
    const sub = this.router.events?.subscribe((e) => {
      if (e instanceof NavigationEnd) this.aoNavegar(e.urlAfterRedirects ?? e.url);
    });
    inject(DestroyRef).onDestroy(() => sub?.unsubscribe());

    const salvo = ler();
    const r = salvo ? roteiroGuiaPorId(salvo.id) : null;
    if (r && salvo && salvo.passo >= 0 && salvo.passo < r.passos.length) {
      this.roteiro.set(r);
      this.indice.set(salvo.passo);
    } else if (salvo) {
      gravar(null);
    }
  }

  /** Começa um roteiro do zero. Id desconhecido → false e nada muda. */
  iniciar(id: string | null | undefined): boolean {
    const r = roteiroGuiaPorId(id);
    if (!r) return false;
    this.roteiro.set(r);
    this.irPara(0);
    return true;
  }

  parar(): void {
    this.roteiro.set(null);
    this.indice.set(0);
    this.aviso.set(null);
    this.geracao.update((g) => g + 1);
    gravar(null);
  }

  avancar(): void {
    if (!this.ativo()) return;
    if (this.ultimo()) {
      this.parar();
      return;
    }
    this.irPara(this.indice() + 1);
  }

  voltar(): void {
    if (this.ativo() && this.indice() > 0) this.irPara(this.indice() - 1);
  }

  irPara(i: number): void {
    const r = this.roteiro();
    if (!r || i < 0 || i >= r.passos.length) return;
    this.indice.set(i);
    this.aviso.set(null);
    this.geracao.update((g) => g + 1);
    gravar({ id: r.id, passo: i });
    // Passo "abra a tela X" com o porteiro já nela: segue direto.
    const p = r.passos[i];
    if (p.espera === 'rota' && p.rota && caminhoDaRota(this.router.url) === caminhoDaRota(p.rota)) this.avancar();
  }

  /**
   * "Não achei": `existe` diz se uma âncora está na tela agora.
   * 1) passo com rota e o porteiro em outra tela → leva à tela;
   * 2) um passo anterior está na tela (ex.: a gaveta fechou) → volta para ele;
   * 3) senão, avisa para abrir a tela pelo menu.
   */
  naoAchei(existe: (ancora: string) => boolean): void {
    const r = this.roteiro();
    const p = this.passo();
    if (!r || !p) return;
    if (p.rota && caminhoDaRota(this.router.url) !== caminhoDaRota(p.rota)) {
      this.aviso.set(null);
      void this.router.navigateByUrl(p.rota);
      return;
    }
    for (let i = this.indice() - 1; i >= 0; i--) {
      if (r.passos[i].espera !== 'rota' && existe(r.passos[i].ancora)) {
        this.irPara(i);
        this.aviso.set('Vamos voltar um passo.');
        return;
      }
    }
    this.aviso.set(`Abra a tela ${r.tela} pelo menu.`);
  }

  private aoNavegar(url: string): void {
    const p = this.passo();
    if (p?.espera === 'rota' && p.rota && caminhoDaRota(url) === caminhoDaRota(p.rota)) this.avancar();
  }
}
