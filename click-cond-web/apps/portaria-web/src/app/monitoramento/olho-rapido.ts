import { LeituraCorpos } from './corpo';
import { DetectorCorpo } from './detector-corpo';

/** De quanto em quanto tempo confere se chegou mais alguém. */
const CONFERIR_MS = 1_000;
const SEM_GENTE_MS = 120;
/** Análise até este tempo cabe entre duas imagens da câmera (33 ms) e sobra para a tela. */
const LEVE_MS = 22;

/**
 * Segue os movimentos no ritmo da câmera. Procurar várias pessoas custa quase o triplo de seguir uma: com uma só, usa o
 * detector de uma pessoa em cada imagem e, de tempos em tempos, o completo. Em computador lento, descansa o tempo que gastou.
 */
export class OlhoRapido {
  private varias = false;
  private seguindo = false;
  private conferiu = -Infinity;
  private proxima = -Infinity;

  constructor(
    private readonly um: DetectorCorpo,
    private readonly todos: DetectorCorpo,
    private readonly relogio: () => number = () => performance.now(),
  ) {}

  /** undefined = nada novo agora (fica valendo a leitura anterior). */
  ler(fonte: HTMLCanvasElement | HTMLVideoElement): LeituraCorpos | null | undefined {
    const inicio = this.relogio();
    if (inicio < this.proxima) return undefined;
    const completo = this.varias || inicio - this.conferiu >= CONFERIR_MS;
    const l = (completo ? this.todos : this.um).analisar(fonte, inicio);
    const n = l?.corpos.length ?? 0;
    if (completo) {
      this.conferiu = inicio;
      this.varias = n > 1;
    }
    const fim = this.relogio();
    if (completo && !this.varias && this.seguindo && n) {
      this.proxima = fim;
      return undefined; // só conferia: quem segue a pessoa é o outro detector
    }
    this.seguindo = !completo && n > 0;
    this.proxima = n ? fim + (fim - inicio) * (fim - inicio <= LEVE_MS ? 0.25 : 1) : inicio + SEM_GENTE_MS;
    return l;
  }
}
