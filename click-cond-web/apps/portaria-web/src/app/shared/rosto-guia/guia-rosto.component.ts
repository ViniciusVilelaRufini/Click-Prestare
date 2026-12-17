import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  inject,
  signal,
} from '@angular/core';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from './detector-rosto';
import { DicaRosto, TEXTO_DICA, dicaDoQuadro } from './dica-rosto';

export const INTERVALO_GUIA_MS = 200;

/**
 * Sobreposição de dicas ao vivo sobre um <video> ou <img>. Colocar dentro do
 * contêiner `relative` da imagem: ocupa o contêiner inteiro, sem capturar clique.
 *
 * Detector indisponível ou análise quebrando: não mostra nada (a tela segue
 * como antes). Console sem zone.js: a dica é signal gravado no callback.
 */
@Component({
  selector: 'app-guia-rosto',
  standalone: true,
  host: { class: 'pointer-events-none absolute inset-0 block' },
  template: `
    @if (dica(); as d) {
      <div
        class="absolute inset-0 rounded border-4 transition-colors"
        [class.border-emerald-400]="d === 'boa'"
        [class.border-amber-400]="d !== 'boa'"
        [attr.data-guia-rosto]="d"
      ></div>
      <div class="absolute inset-x-0 bottom-3 flex justify-center px-3">
        <span
          class="rounded-full px-3 py-1 text-xs font-semibold shadow"
          [class.bg-emerald-500]="d === 'boa'"
          [class.text-white]="d === 'boa'"
          [class.bg-amber-400]="d !== 'boa'"
          [class.text-slate-900]="d !== 'boa'"
          >{{ texto[d] }}</span
        >
      </div>
    }
  `,
})
export class GuiaRostoComponent implements OnChanges, OnDestroy {
  private readonly carregar = inject(DETECTOR_ROSTO);

  @Input() fonte: HTMLVideoElement | HTMLImageElement | null = null;
  @Input() ativo = false;
  @Output() dicaMudou = new EventEmitter<DicaRosto | null>();

  readonly dica = signal<DicaRosto | null>(null);
  protected readonly texto = TEXTO_DICA;

  private timer: ReturnType<typeof setInterval> | null = null;
  /** Invalida carregamentos antigos quando desliga ou religa. */
  private geracao = 0;

  ngOnChanges(): void {
    if (this.ativo) this.iniciar();
    else this.parar();
  }

  ngOnDestroy(): void {
    this.geracao++;
    this.limparTimer();
  }

  private iniciar(): void {
    if (this.timer) return;
    const minha = ++this.geracao;
    this.carregar()
      .catch(() => null)
      .then((det) => {
        if (minha !== this.geracao || !this.ativo || !det || this.timer) return;
        this.timer = setInterval(() => this.tick(det), INTERVALO_GUIA_MS);
      });
  }

  private tick(det: DetectorRostoNavegador): void {
    const fonte = this.fonte;
    if (!fonte) return;
    let d: DicaRosto;
    try {
      d = dicaDoQuadro(det.analisarVideo(fonte, performance.now()));
    } catch {
      // Ex.: canvas contaminado. Some e para; religar o `ativo` tenta de novo.
      this.geracao++;
      this.limparTimer();
      this.mudar(null);
      return;
    }
    this.mudar(d);
  }

  private parar(): void {
    this.geracao++;
    this.limparTimer();
    this.mudar(null);
  }

  private limparTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private mudar(d: DicaRosto | null): void {
    if (this.dica() === d) return;
    this.dica.set(d);
    this.dicaMudou.emit(d);
  }
}
