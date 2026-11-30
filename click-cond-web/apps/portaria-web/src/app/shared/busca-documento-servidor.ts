import { signal } from '@angular/core';
import { Observable } from 'rxjs';

/** Quantos dígitos o termo precisa ter para a busca ir ao servidor (a lista só mostra os 4 finais do CPF). */
export const MIN_DIGITOS_BUSCA_DOCUMENTO = 3;

/**
 * Busca por documento no servidor para telas que filtram uma lista já carregada.
 * A lista vem com o CPF mascarado (`***.***.*88-52`), então `includes` local só
 * acha pelos 4 finais; com 3+ dígitos o termo vai à API (que procura no valor
 * inteiro) e os achados somam-se ao filtro local. Mesmo padrão de Visitantes e
 * Moradores: debounce, e resposta de um termo que o operador já trocou não vale.
 */
export class BuscaDocumentoNoServidor<T> {
  readonly achados = signal<{ termo: string; itens: T[] }>({ termo: '', itens: [] });
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly termoAtual: () => string,
    private readonly buscar: (termo: string) => Observable<T[]>,
    private readonly debounceMs = 300,
  ) {}

  agendar(termo: string): void {
    this.cancelar();
    const t = termo.trim();
    if (t.replace(/\D/g, '').length < MIN_DIGITOS_BUSCA_DOCUMENTO) {
      if (this.achados().itens.length) this.achados.set({ termo: '', itens: [] });
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.buscar(t).subscribe({
        next: (itens) => {
          if (this.termoAtual().trim() === t) this.achados.set({ termo: t, itens });
        },
        // Sem o servidor, fica o filtro local (nome e 4 finais do documento).
        error: () => undefined,
      });
    }, this.debounceMs);
  }

  /** O que o servidor achou para o termo digitado agora (vazio se a resposta é de outro termo). */
  doTermoAtual(): T[] {
    const a = this.achados();
    return a.termo && a.termo === this.termoAtual().trim() ? a.itens : [];
  }

  cancelar(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
