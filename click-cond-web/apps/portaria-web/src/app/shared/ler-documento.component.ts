import { Component, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { LerDocumentoApi } from './ler-documento.service';
import { leituraVazia, type RespostaLeituraDocumento } from './leitura-documento.util';

export const TEXTO_LER_DOCUMENTO = 'Ler documento';
export const TEXTO_LENDO_DOCUMENTO = 'Lendo documento…';
export const TEXTO_LEITURA_VAZIA = 'Não consegui ler o documento. Tente outra foto ou preencha à mão.';
export const TEXTO_LIMITE_LEITURA = 'Limite diário de leituras atingido. Preencha à mão.';
export const TEXTO_ERRO_LEITURA = 'Não deu para ler o documento. Preencha à mão.';

/**
 * Botão "Ler documento", ao lado da foto do documento nas telas de cadastro do console.
 * Emite `lido` com a leitura; quem preenche o formulário é a tela (regra "preencher só o vazio").
 * Foto trocada ou removida durante a leitura: a resposta velha é descartada.
 */
@Component({
  selector: 'app-ler-documento',
  standalone: true,
  host: { class: 'contents' },
  template: `
    @if (imagem()) {
      <button
        type="button"
        data-testid="btn-ler-documento"
        class="ps-btn ps-btn-sec ps-btn-sm"
        [disabled]="lendo()"
        (click)="ler()"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2M15 11h3m-3 4h2"/></svg>
        {{ lendo() ? textoLendo : textoLer }}
      </button>
    }
    @if (aviso()) {
      <p data-testid="aviso-ler-documento" class="basis-full text-[11px] text-amber-700 dark:text-amber-400" role="status">{{ aviso() }}</p>
    }
  `,
})
export class LerDocumentoComponent {
  private readonly api = inject(LerDocumentoApi);

  readonly imagem = input<string | null>(null);
  readonly lido = output<RespostaLeituraDocumento>();

  readonly lendo = signal(false);
  readonly aviso = signal<string | null>(null);

  protected readonly textoLer = TEXTO_LER_DOCUMENTO;
  protected readonly textoLendo = TEXTO_LENDO_DOCUMENTO;

  /** Cada leitura (e cada troca de foto) ganha um número; resposta de número velho é descartada. */
  private vez = 0;
  private sub: Subscription | null = null;

  constructor() {
    // Foto trocada ou removida: a leitura em andamento deixa de valer e o aviso velho some.
    effect(() => {
      this.imagem();
      untracked(() => {
        this.vez++;
        this.lendo.set(false);
        this.aviso.set(null);
      });
    });
    inject(DestroyRef).onDestroy(() => this.sub?.unsubscribe());
  }

  ler(): void {
    const imagem = this.imagem();
    if (!imagem || this.lendo()) return;
    const vez = ++this.vez;
    const valendo = () => vez === this.vez && imagem === this.imagem();
    this.lendo.set(true);
    this.aviso.set(null);
    this.sub = this.api.ler(imagem).subscribe({
      next: (r) => {
        if (!valendo()) return;
        this.lendo.set(false);
        if (leituraVazia(r)) {
          this.aviso.set(TEXTO_LEITURA_VAZIA);
          return;
        }
        this.lido.emit(r);
      },
      error: (e: unknown) => {
        if (!valendo()) return;
        this.lendo.set(false);
        this.aviso.set(e instanceof HttpErrorResponse && e.status === 429 ? TEXTO_LIMITE_LEITURA : TEXTO_ERRO_LEITURA);
      },
    });
  }
}
