import { Injectable, signal } from '@angular/core';

/** De quanto em quanto tempo conferir se saiu versão nova. */
export const INTERVALO_VERSAO_MS = 5 * 60_000;

/** Nome do pacote principal (`main-ABC123.js`) dentro de um HTML ou caminho; null se não houver (ex.: servidor de desenvolvimento). */
export function pacotePrincipal(html: string): string | null {
  return /main-[A-Za-z0-9_-]+\.js/.exec(html)?.[0] ?? null;
}

/**
 * Avisa quando saiu versão nova do console. Cada publicação troca o hash do `main-*.js`; a aba aberta há horas
 * segue na versão velha até alguém recarregar (e o porteiro não recarrega). Complementa `recarregarSeVersaoMudou`,
 * que só age quando uma navegação já quebrou por pedaço velho (404).
 */
@Injectable({ providedIn: 'root' })
export class VersaoNovaService {
  readonly disponivel = signal(false);

  private base: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  iniciar(intervaloMs: number = INTERVALO_VERSAO_MS): void {
    if (this.timer) return;
    // A versão em execução é a do <script> carregado; sem ele, a primeira consulta vira a referência.
    const src =
      typeof document !== 'undefined' ? document.querySelector('script[src*="main-"]')?.getAttribute('src') : null;
    this.base = src ? pacotePrincipal(src) : null;
    this.timer = setInterval(() => void this.verificar(), intervaloMs);
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async verificar(): Promise<void> {
    if (this.disponivel()) return;
    try {
      const resp = await fetch('/index.html', { cache: 'no-store' });
      if (!resp.ok) return;
      const atual = pacotePrincipal(await resp.text());
      if (!atual) return;
      if (!this.base) this.base = atual;
      else if (atual !== this.base) this.disponivel.set(true);
    } catch {
      /* sem rede: tenta no próximo ciclo */
    }
  }

  recarregar(): void {
    window.location.reload();
  }
}
