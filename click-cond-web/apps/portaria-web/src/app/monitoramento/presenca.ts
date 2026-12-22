/**
 * Transforma a contagem de rostos quadro a quadro em movimento ("chegou" / "saiu").
 *
 * O detector pisca: perde um rosto por um quadro quando a pessoa vira a cabeça. A contagem só muda depois de o número
 * novo se repetir: rápido para subir (não perder quem passa), mais lento para descer.
 */
export const LEITURAS_PARA_SUBIR = 2;
export const LEITURAS_PARA_DESCER = 6;

export interface MudancaPresenca {
  antes: number;
  agora: number;
}

export class Presenca {
  private atual = 0;
  private candidata = 0;
  private repeticoes = 0;

  /** Registra uma leitura. Devolve a mudança quando ela se confirma; senão, null. */
  ler(rostos: number): MudancaPresenca | null {
    if (rostos === this.atual) {
      this.repeticoes = 0;
      this.candidata = this.atual;
      return null;
    }
    this.repeticoes = rostos === this.candidata ? this.repeticoes + 1 : 1;
    this.candidata = rostos;
    if (this.repeticoes < (rostos > this.atual ? LEITURAS_PARA_SUBIR : LEITURAS_PARA_DESCER)) return null;
    const antes = this.atual;
    this.atual = rostos;
    this.repeticoes = 0;
    return { antes, agora: rostos };
  }

  zerar(): void {
    this.atual = this.candidata = this.repeticoes = 0;
  }
}

export function textoDaMudanca({ antes, agora }: MudancaPresenca): string {
  if (agora === 0) return 'Ninguém em frente à câmera';
  const total = agora === 1 ? '1 pessoa em frente' : `${agora} pessoas em frente`;
  return agora > antes ? `Chegou alguém: ${total}` : `Saiu alguém: ${total}`;
}
