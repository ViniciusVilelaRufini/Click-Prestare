import { Component, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Subscription, timeout } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from './api.config';
import { compressImage } from './image-compress.util';
import { LER_DOCUMENTO_TIMEOUT_MS } from './ler-documento.service';
import { leituraPrestadorVazia, type LeituraPrestador } from './ler-prestador.util';

export const TEXTO_CRACHA_VAZIO = 'Não consegui ler o crachá. Tente outra foto ou preencha à mão.';
export const TEXTO_CRACHA_ERRO = 'Não deu para ler o crachá. Preencha à mão.';
export const TEXTO_CRACHA_LIMITE = 'Limite diário de leituras atingido. Preencha à mão.';
export const TEXTO_CRACHA_ARQUIVO = 'Não foi possível abrir a foto.';

/**
 * "Ler crachá ou ordem de serviço": foto da câmera da tela (`imagem`, pedida por `camera`) ou de um arquivo.
 * Lê assim que a foto chega e emite `lido`; quem preenche o formulário é a tela. A foto não é guardada.
 */
@Component({
  selector: 'app-ler-prestador',
  standalone: true,
  template: `
    <div class="space-y-1.5" data-testid="ler-prestador">
      <div class="flex items-center gap-2 flex-wrap">
        <button type="button" class="ps-btn ps-btn-sec ps-btn-sm" data-testid="btn-ler-cracha" [disabled]="lendo()" (click)="camera.emit()">
          {{ lendo() ? 'Lendo…' : 'Ler crachá ou ordem de serviço' }}
        </button>
        @if (!lendo()) {
          <label class="ps-btn ps-btn-sec ps-btn-sm cursor-pointer">
            Upload
            <input type="file" accept="image/*" class="hidden" aria-label="Enviar foto do crachá ou da ordem de serviço" (change)="onArquivo($event)" />
          </label>
        }
      </div>
      @if (aviso()) {
        <p class="text-[11px] font-semibold" style="color: var(--signal-warn)" role="status" data-testid="aviso-ler-cracha">{{ aviso() }}</p>
      } @else if (resumo()) {
        <p class="text-[11px] font-semibold" style="color: var(--signal-warn)" role="status" data-testid="resumo-ler-cracha">{{ resumo() }}</p>
      } @else {
        <p class="ps-cap">Preenche nome, empresa e serviço. A foto não é guardada.</p>
      }
    </div>
  `,
})
export class LerPrestadorComponent {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** Foto tirada na câmera da tela; cada foto nova é lida sozinha. */
  readonly imagem = input<string | null>(null);
  readonly resumo = input<string | null>(null);
  readonly camera = output<void>();
  readonly lido = output<LeituraPrestador>();

  readonly lendo = signal(false);
  readonly aviso = signal<string | null>(null);
  private sub: Subscription | null = null;
  private destruido = false;

  constructor() {
    effect(() => {
      const imagem = this.imagem();
      untracked(() => {
        if (imagem) this.ler(imagem);
        else this.parar();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.destruido = true;
      this.parar();
    });
  }

  /** Foto trocada ou formulário fechado: a resposta velha não vale mais. */
  private parar(): void {
    this.sub?.unsubscribe();
    this.sub = null;
    this.lendo.set(false);
    this.aviso.set(null);
  }

  async onArquivo(ev: Event): Promise<void> {
    const campo = ev.target as HTMLInputElement;
    const arquivo = campo.files?.[0];
    campo.value = '';
    if (!arquivo) return;
    this.parar();
    try {
      const foto = await compressImage(arquivo, 1600, 1600, 0.85);
      if (!this.destruido) this.ler(foto);
    } catch {
      this.aviso.set(TEXTO_CRACHA_ARQUIVO);
    }
  }

  private ler(imagem: string): void {
    this.parar();
    this.lendo.set(true);
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    this.sub = this.http
      .post<LeituraPrestador>(`${API_BASE}/condominios/${cid}/documento/ler-prestador`, { imagem })
      .pipe(timeout(LER_DOCUMENTO_TIMEOUT_MS))
      .subscribe({
        next: (l) => {
          this.lendo.set(false);
          if (leituraPrestadorVazia(l)) this.aviso.set(TEXTO_CRACHA_VAZIO);
          else this.lido.emit(l);
        },
        error: (e: unknown) => {
          this.lendo.set(false);
          this.aviso.set(e instanceof HttpErrorResponse && e.status === 429 ? TEXTO_CRACHA_LIMITE : TEXTO_CRACHA_ERRO);
        },
      });
  }
}
