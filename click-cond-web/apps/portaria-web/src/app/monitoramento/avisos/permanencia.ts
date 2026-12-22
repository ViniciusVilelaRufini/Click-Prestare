/** Pessoa que some por menos que isto (o detector pisca) continua ali. */
export const SAIU_MS = 5_000;
/** Vista de novo depois deste tempo confirma: uma leitura isolada pode ser engano. */
const CONFIRMA_MS = 900;

/** Há quanto tempo há alguém em frente à câmera, sem interrupção. */
export class Permanencia {
  private desde: number | null = null;
  private vistoEm = 0;

  /** Tempo de presença em ms; null = ninguém (ou ainda não confirmado). */
  ler(ha: boolean, agora: number): number | null {
    if (ha) {
      this.desde ??= agora;
      this.vistoEm = agora;
    } else if (this.desde !== null && agora - this.vistoEm >= SAIU_MS) this.desde = null;
    if (this.desde === null || this.vistoEm - this.desde < CONFIRMA_MS) return null;
    return agora - this.desde;
  }

  zerar(): void {
    this.desde = null;
  }
}
