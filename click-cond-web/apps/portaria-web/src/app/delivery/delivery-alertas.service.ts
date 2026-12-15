import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { hojeBrasilia } from '../central/central-historico.component';
import { DeliveryApi, DeliveryStatus } from './delivery.service';

const INTERVALO_MS = 20_000;
const SILENCIO_MS = 8_000;
const PENDENTES: DeliveryStatus[] = ['CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA'];

/**
 * Sinal sonoro do Delivery: dois bipes curtos (agudo, grave) pelo Web Audio. Injetável para os testes trocarem por
 * um falso. Contexto suspenso (sem gesto na página) ou qualquer erro é engolido: tenta de novo no próximo aviso.
 */
@Injectable({ providedIn: 'root' })
export class SinalDelivery {
  private ctx: AudioContext | null = null;

  tocar(): void {
    try {
      this.ctx ??= new AudioContext();
      const ctx = this.ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
        return;
      }
      this.bipe(ctx, 880, 0);
      this.bipe(ctx, 660, 0.2);
    } catch {
      /* sem áudio: o contador no menu continua avisando */
    }
  }

  private bipe(ctx: AudioContext, freq: number, atraso: number): void {
    const osc = ctx.createOscillator();
    const ganho = ctx.createGain();
    osc.frequency.value = freq;
    ganho.gain.value = 0.15;
    osc.connect(ganho).connect(ctx.destination);
    const ini = ctx.currentTime + atraso;
    osc.start(ini);
    osc.stop(ini + 0.12);
  }
}

/**
 * Acompanha o resumo do Delivery fora da aba: conta o que pede ação (contador do menu) e toca um aviso quando
 * entregador chega ou uma entrega é liberada. Só consulta com sessão de console e com a página visível.
 */
@Injectable({ providedIn: 'root' })
export class DeliveryAlertasService {
  private readonly injector = inject(Injector);
  private readonly sinal = inject(SinalDelivery);
  private readonly auth = inject(AuthService);

  private readonly _pendentes = signal(0);
  readonly pendentes = computed(() => this._pendentes());

  private timer: ReturnType<typeof setInterval> | null = null;
  private anterior: { chegou: number; autorizada: number } | null = null;
  private silencioAte = 0;

  iniciar(): void {
    if (this.timer || !this.auth.porteiroInfo()) return;
    this.timer = setInterval(() => this.consultar(), INTERVALO_MS);
    (this.timer as { unref?: () => void }).unref?.();
    this.consultar();
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.anterior = null;
    this._pendentes.set(0);
  }

  /** O porteiro acabou de agir nesta tela: a mudança que vem do servidor não é novidade, sem som. */
  marcarAcaoLocal(): void {
    this.silencioAte = Date.now() + SILENCIO_MS;
  }

  aplicarResumo(ativos: Partial<Record<DeliveryStatus, number>>): void {
    this._pendentes.set(PENDENTES.reduce((t, s) => t + (ativos[s] ?? 0), 0));
    const atual = { chegou: ativos.CHEGOU ?? 0, autorizada: ativos.AUTORIZADA ?? 0 };
    const antes = this.anterior;
    this.anterior = atual;
    if (!antes || Date.now() < this.silencioAte) return;
    if (atual.chegou > antes.chegou || atual.autorizada > antes.autorizada) this.sinal.tocar();
  }

  private consultar(): void {
    if (!this.auth.porteiroInfo()) return this.parar();
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    try {
      const hoje = hojeBrasilia();
      this.injector.get(DeliveryApi).resumo(hoje, hoje).subscribe({
        next: (r) => this.aplicarResumo(r.ativos ?? {}),
        error: () => undefined,
      });
    } catch {
      /* sem HTTP disponível: tenta no próximo ciclo */
    }
  }
}
