import {
  Component,
  EventEmitter,
  Input,
  Output,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE } from './api.config';
import { AuthService } from '../auth/auth.service';
import { fecharComEsc } from './fechar-com-esc';
import { GuiaRostoComponent } from './rosto-guia/guia-rosto.component';
import { confirmarUsoDaFoto } from './rosto-guia/confirmar-foto';
import { DicaRosto } from './rosto-guia/dica-rosto';

/**
 * Modal de captura pela CÂMERA do terminal facial, com preview ao vivo.
 *
 * O aparelho não expõe vídeo (MJPEG vazio; só RTSP H.264). Então o "ao vivo" é
 * uma sucessão de snapshots (~3 fps, teto do aparelho). Dois caminhos:
 *
 *   1. AGENTE LOCAL (preferido): se o navegador está no PC da portaria (mesma
 *      máquina/rede do agente), consome http://localhost:8788/liveview (MJPEG
 *      montado pelo agente) — rápido, sem a nuvem. Captura via /snapshot local.
 *   2. NUVEM (fallback): se o localhost não responde (navegador em outro PC),
 *      cai para snapshots via API (mais lento). O preview avisa.
 *
 * Dicas ao vivo (app-guia-rosto): o <img> local pede CORS (`crossorigin`) para
 * o detector poder ler os pixels. Se o agente recusar (agente antigo, bloqueio
 * de rede privada), tenta a MESMA URL sem crossorigin e segue sem dica; só um
 * erro sem CORS cai para a nuvem. Na nuvem, a fonte das dicas é a prévia.
 */
@Component({
  selector: 'app-facial-capture',
  standalone: true,
  imports: [CommonModule, GuiaRostoComponent],
  template: `
    @if (open) {
      <div
        class="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4"
        (click)="cancelar()"
      >
        <div
          class="ps-panel p-4 w-full max-w-md"
          (click)="$event.stopPropagation()"
        >
          <div class="text-sm font-semibold text-white mb-3">
            Capturar pela câmera do facial
          </div>

          <div
            class="relative aspect-[3/4] overflow-hidden bg-black flex items-center justify-center"
          >
            @if (liveUrl()) {
              @if (comCors()) {
                <img
                  #live
                  [src]="liveUrl()"
                  crossorigin="anonymous"
                  (error)="onLiveErro()"
                  class="w-full h-full object-cover"
                />
                <app-guia-rosto
                  [fonte]="live"
                  [ativo]="comCors()"
                  (dicaMudou)="dicaAtual = $event"
                />
              } @else {
                <img
                  [src]="liveUrl()"
                  (error)="onLiveErro()"
                  class="w-full h-full object-cover"
                />
              }
            } @else if (previewUrl()) {
              <img #prev [src]="previewUrl()" class="w-full h-full object-cover" />
              <app-guia-rosto
                [fonte]="prev"
                [ativo]="true"
                (dicaMudou)="dicaAtual = $event"
              />
            } @else if (erro()) {
              <div class="text-rose-400 text-xs p-6 text-center">{{ erro() }}</div>
            } @else {
              <div class="flex flex-col items-center gap-2 text-slate-400 text-xs">
                <div
                  class="w-6 h-6 border-2 border-white/20 border-t-white rounded-full animate-spin"
                ></div>
                Conectando à câmera…
              </div>
            }

            @if (liveUrl() || previewUrl()) {
              <div
                class="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div
                  class="w-40 h-52 border-2 border-white/80 rounded-[50%]"
                  style="box-shadow: 0 0 0 9999px rgba(0,0,0,0.35)"
                ></div>
              </div>
              <div
                class="absolute top-2 right-2 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-300 bg-black/40 px-2 py-1 rounded-full"
              >
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                AO VIVO
              </div>
            }
          </div>

          <div class="text-[11px] text-slate-400 mt-2 text-center">
            @if (liveFalhou()) {
              Preview pela nuvem (mais lento) — abra no PC da portaria para o tempo real.
            } @else {
              Posicione o rosto dentro da moldura e capture no melhor momento.
            }
          </div>

          <div class="flex gap-2 mt-3">
            <button
              type="button"
              (click)="cancelar()"
              class="ps-btn ps-btn-sec flex-1"
            >
              Cancelar
            </button>
            <button
              type="button"
              (click)="capturar()"
              [disabled]="capturando() || (!liveUrl() && !previewUrl())"
              class="ps-btn flex-1 disabled:opacity-50"
            >
              {{ capturando() ? 'Capturando…' : 'Capturar foto' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class FacialCaptureComponent {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  /** Agente local (preview/captura rápidos). */
  private readonly localBase = 'http://localhost:8788';

  readonly liveUrl = signal<string | null>(null); // MJPEG do agente local
  readonly previewUrl = signal<string | null>(null); // fallback nuvem
  readonly liveFalhou = signal(false);
  readonly erro = signal<string | null>(null);
  readonly capturando = signal(false);
  /** O <img> local pede CORS (para as dicas). Cai para false no 1º erro. */
  readonly comCors = signal(true);
  /** Última dica do guia; null = sem detector ou sem dica (não pergunta). */
  dicaAtual: DicaRosto | null = null;

  constructor() {
    // Camada acima de qualquer drawer: o Esc fecha a captura antes do formulário por baixo.
    fecharComEsc(() => this._open, () => this.cancelar(), 20);
  }

  private _open = false;
  @Input() set open(v: boolean) {
    if (v === this._open) return;
    this._open = v;
    if (v) this.start();
    else this.reset();
  }
  get open(): boolean {
    return this._open;
  }

  @Output() captured = new EventEmitter<string>();
  @Output() cancelled = new EventEmitter<void>();

  private reset() {
    this.liveUrl.set(null);
    this.previewUrl.set(null);
    this.liveFalhou.set(false);
    this.erro.set(null);
    this.capturando.set(false);
    this.comCors.set(true);
    this.dicaAtual = null;
  }

  private start() {
    this.reset();
    this.liveUrl.set(`${this.localBase}/liveview?t=${Date.now()}`);
  }

  /**
   * O <img> local falhou. 1º erro com CORS: pode ser só o agente recusando o
   * crossorigin — tenta a mesma URL sem ele (preview segue, sem dica). Erro já
   * sem CORS: navegador fora do PC do agente → fallback nuvem.
   */
  onLiveErro() {
    if (this.liveFalhou()) return;
    this.dicaAtual = null;
    if (this.comCors()) {
      this.comCors.set(false);
      return;
    }
    this.liveFalhou.set(true);
    this.liveUrl.set(null);
    this.tickNuvem();
  }

  private tickNuvem() {
    if (!this._open || !this.liveFalhou()) return;
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    const params = new HttpParams().set('id_condominio', String(cid));
    this.http
      .post<{ foto: string }>(`${API_BASE}/facial/snapshot`, {}, { params })
      .subscribe({
        next: (r) => {
          if (!this._open) return;
          this.previewUrl.set(r.foto);
          setTimeout(() => this.tickNuvem(), 300);
        },
        error: (e) => {
          this.erro.set(
            e?.error?.message ?? 'Falha ao acessar a câmera do terminal.',
          );
        },
      });
  }

  async capturar() {
    // Foto não-boa: pergunta. Recusou → fica no modal, sem capturar.
    if (!confirmarUsoDaFoto(this.dicaAtual)) return;
    this.capturando.set(true);
    try {
      let dataUrl = '';
      if (!this.liveFalhou()) {
        const resp = await fetch(`${this.localBase}/snapshot?t=${Date.now()}`);
        if (!resp.ok) throw new Error('snapshot local falhou');
        dataUrl = await this.blobToDataUrl(await resp.blob());
      } else {
        dataUrl = this.previewUrl() ?? '';
      }
      this.capturando.set(false);
      this._open = false;
      if (dataUrl) this.captured.emit(dataUrl);
    } catch {
      this.capturando.set(false);
      this.erro.set('Falha ao capturar a foto. Tente novamente.');
    }
  }

  private blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  cancelar() {
    this._open = false;
    this.cancelled.emit();
  }
}
