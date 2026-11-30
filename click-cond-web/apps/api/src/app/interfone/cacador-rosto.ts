/**
 * Caçador de rosto (pedido do dono, 30/11): sem foto aprovada, o app do morador mostrava o snapshot
 * cru do facial (muitas vezes só o hall, sem ninguém). Enquanto a escuta está ligada na chamada do
 * facial (morador ou porteiro que atendeu), tenta a foto do rosto em segundo plano: a cada
 * CACA_INTERVALO_MS depois que a anterior terminou (nunca duas ao mesmo tempo), no máximo
 * CACA_MAX_TENTATIVAS por chamada (contador próprio, fora dos LIMITES_POR_CHAMADA da IA), e para no
 * primeiro rosto aprovado, no fim da escuta ou quando a tentativa diz `parar` (chamada encerrada,
 * facial sem câmera). Estado em memória desta réplica, por chamada. Nunca lança; nada de imagem
 * nem dado pessoal aqui (só o id da chamada).
 */

/** Espera entre o fim de uma tentativa e o começo da próxima. */
export const CACA_INTERVALO_MS = 3_000;
/** Tentativas por chamada (cada uma é um snapshot + um DetectFaces). */
export const CACA_MAX_TENTATIVAS = 10;
/** Por quanto tempo a caça de uma chamada é lembrada (a chamada dura no máximo alguns minutos). */
export const CACA_LEMBRADA_MS = 30 * 60_000;

/** O que o app do morador vê: procurando o rosto, rosto encontrado ou desistiu (`sem_rosto`). */
export type StatusRosto = 'procurando' | 'encontrado' | 'sem_rosto';

/** Resultado de uma tentativa: rosto aprovado, tentar de novo, ou parar de vez. */
export type ResultadoTentativa = 'encontrado' | 'tentar_de_novo' | 'parar';

interface Caca {
  tentativas: number;
  status: StatusRosto;
  /** A escuta está ligada (pode agendar a próxima). */
  ativa: boolean;
  emCurso: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  desde: number;
}

export class CacadorDeRosto {
  /** Públicos para os testes. */
  agora: () => number = () => Date.now();
  intervaloMs = CACA_INTERVALO_MS;
  maxTentativas = CACA_MAX_TENTATIVAS;
  private readonly cacas = new Map<number, Caca>();

  constructor(private readonly tentar: (idChamada: number) => Promise<ResultadoTentativa>) {}

  /** A escuta ligou: começa (ou retoma, com as tentativas que sobraram) a caça. */
  iniciar(id: number): void {
    this.varrer();
    let c = this.cacas.get(id);
    if (!c) {
      c = { tentativas: 0, status: 'procurando', ativa: false, emCurso: false, timer: null, desde: this.agora() };
      this.cacas.set(id, c);
    }
    if (c.status === 'encontrado' || c.tentativas >= this.maxTentativas || c.ativa) return;
    c.ativa = true;
    c.status = 'procurando';
    // A tentativa em curso (de antes do fim da escuta) agenda a próxima quando terminar.
    if (!c.emCurso) this.agendar(id, c, 0);
  }

  /** A escuta acabou: nenhuma tentativa nova (a em curso ainda vale, se achar o rosto). */
  parar(id: number): void {
    const c = this.cacas.get(id);
    if (!c) return;
    this.desligar(c);
    if (c.status === 'procurando') c.status = 'sem_rosto';
  }

  /** O rosto foi aprovado por fora (botão "Tirar foto agora"): para a caça. */
  achou(id: number): void {
    let c = this.cacas.get(id);
    if (!c) {
      c = { tentativas: 0, status: 'encontrado', ativa: false, emCurso: false, timer: null, desde: this.agora() };
      this.cacas.set(id, c);
    }
    this.desligar(c);
    c.status = 'encontrado';
  }

  /** Status da caça da chamada; null sem caça (ou já esquecida). */
  status(id: number): StatusRosto | null {
    const c = this.cacas.get(id);
    if (!c) return null;
    if (this.venceu(c)) {
      this.desligar(c);
      this.cacas.delete(id);
      return null;
    }
    return c.status;
  }

  private agendar(id: number, c: Caca, ms: number): void {
    c.timer = setTimeout(() => {
      c.timer = null;
      void this.rodar(id, c);
    }, ms);
    c.timer.unref?.();
  }

  private async rodar(id: number, c: Caca): Promise<void> {
    if (!c.ativa || c.emCurso || this.cacas.get(id) !== c) return;
    c.emCurso = true;
    c.tentativas++;
    let r: ResultadoTentativa;
    try {
      r = await this.tentar(id);
    } catch {
      r = 'tentar_de_novo';
    } finally {
      c.emCurso = false;
    }
    if (c.status === 'encontrado') return;
    if (r === 'encontrado') {
      this.desligar(c);
      c.status = 'encontrado';
      return;
    }
    if (r === 'parar' || c.tentativas >= this.maxTentativas) {
      this.desligar(c);
      c.status = 'sem_rosto';
      return;
    }
    if (c.ativa) this.agendar(id, c, this.intervaloMs);
  }

  private desligar(c: Caca): void {
    c.ativa = false;
    if (c.timer) clearTimeout(c.timer);
    c.timer = null;
  }

  private venceu(c: Caca): boolean {
    return this.agora() - c.desde >= CACA_LEMBRADA_MS;
  }

  private varrer(): void {
    for (const [k, c] of this.cacas) {
      if (this.venceu(c)) {
        this.desligar(c);
        this.cacas.delete(k);
      }
    }
  }
}
