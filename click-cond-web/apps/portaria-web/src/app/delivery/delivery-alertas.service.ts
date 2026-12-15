import { Injectable, Injector, computed, inject, signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { diaSaoPaulo } from '../core/sao-paulo-time';
import { DeliveryApi, DeliveryStatus } from './delivery.service';

const INTERVALO_MS = 20_000;
const SILENCIO_MS = 8_000;
const PENDENTES: DeliveryStatus[] = ['CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA'];
const EVENTOS_GESTO = ['pointerdown', 'keydown'] as const;

/**
 * Sinal sonoro do Delivery: dois bipes curtos (agudo, grave) pelo Web Audio. Injetável para os testes trocarem por
 * um falso. Mesma regra do alarme da Central: contexto suspenso (sem gesto na página) pede resume() e toca quando
 * ele volta; o primeiro clique/tecla em qualquer lugar destrava. Qualquer erro é engolido (o contador avisa).
 */
@Injectable({ providedIn: 'root' })
export class SinalDelivery {
  private ctx: AudioContext | null = null;
  /** Já há um aviso esperando o contexto voltar: não empilha bipes. */
  private aguardando = false;
  private ouvindoGesto = false;
  private readonly aoGesto = () => this.destravar();

  constructor() {
    this.ouvirGesto();
  }

  tocar(): void {
    const ctx = this.contexto();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      if (this.aguardando) return;
      this.aguardando = true;
      this.ouvirGesto();
      try {
        ctx.resume().then(
          () => {
            this.aguardando = false;
            this.bipes(ctx);
          },
          () => (this.aguardando = false),
        );
      } catch {
        this.aguardando = false;
      }
      return;
    }
    this.bipes(ctx);
  }

  /** Para de ouvir os gestos (testes e descarte). */
  descartar(): void {
    this.pararDeOuvirGesto();
  }

  /** Dentro de um gesto do usuário: o navegador deixa o áudio voltar. */
  private destravar(): void {
    const ctx = this.contexto();
    if (!ctx) return;
    try {
      ctx.resume().then(() => this.pararDeOuvirGesto(), () => undefined);
    } catch {
      /* sem áudio */
    }
  }

  private bipes(ctx: AudioContext): void {
    try {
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

  private contexto(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      return null;
    }
    return this.ctx;
  }

  private ouvirGesto(): void {
    if (this.ouvindoGesto || typeof document === 'undefined') return;
    this.ouvindoGesto = true;
    for (const ev of EVENTOS_GESTO) document.addEventListener(ev, this.aoGesto, { capture: true });
  }

  private pararDeOuvirGesto(): void {
    if (!this.ouvindoGesto || typeof document === 'undefined') return;
    this.ouvindoGesto = false;
    for (const ev of EVENTOS_GESTO) document.removeEventListener(ev, this.aoGesto, { capture: true });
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
  /** A próxima leitura traz a ação do próprio porteiro: só refaz a base, sem som. */
  private pularProxima = false;
  /** Condomínio da base atual; trocar de condomínio recomeça do zero. */
  private condominio: number | null = null;
  /** Ordem das leituras: resposta mais velha que a última aplicada é descartada. */
  private seq = 0;
  private aplicada = 0;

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
    this.condominio = null;
    this.pularProxima = false;
    this._pendentes.set(0);
  }

  /**
   * O porteiro acabou de agir nesta tela: a mudança que vem do servidor não é novidade, sem som. Silencia 8 s e
   * marca a próxima leitura (seja quando for) para só refazer a base.
   */
  marcarAcaoLocal(): void {
    this.silencioAte = Date.now() + SILENCIO_MS;
    this.pularProxima = true;
  }

  /**
   * Fim de um POST/PATCH do porteiro: consulta já, para o contador acompanhar. A leitura só refaz a base (é a
   * ação dele, mesmo que o PATCH tenha demorado mais que o silêncio).
   */
  atualizarAgora(): void {
    if (!this.timer) return;
    this.pularProxima = true;
    this.consultar();
  }

  aplicarResumo(ativos: Partial<Record<DeliveryStatus, number>>): void {
    this._pendentes.set(PENDENTES.reduce((t, s) => t + (ativos[s] ?? 0), 0));
    const atual = { chegou: ativos.CHEGOU ?? 0, autorizada: ativos.AUTORIZADA ?? 0 };
    const antes = this.anterior;
    this.anterior = atual;
    const pular = this.pularProxima;
    this.pularProxima = false;
    if (!antes || pular || Date.now() < this.silencioAte) return;
    if (atual.chegou > antes.chegou || atual.autorizada > antes.autorizada) this.sinal.tocar();
  }

  private consultar(): void {
    const info = this.auth.porteiroInfo();
    if (!info) return this.parar();
    if (info.id_condominio !== this.condominio) {
      // Outro condomínio: a base antiga não vale; a primeira leitura do novo não toca.
      this.condominio = info.id_condominio;
      this.anterior = null;
      this._pendentes.set(0);
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    try {
      const hoje = diaSaoPaulo();
      const n = ++this.seq;
      const condominio = this.condominio;
      this.injector.get(DeliveryApi).resumo(hoje, hoje).subscribe({
        next: (r) => {
          if (n < this.aplicada || condominio !== this.condominio) return;
          this.aplicada = n;
          this.aplicarResumo(r.ativos ?? {});
        },
        error: () => undefined,
      });
    } catch {
      /* sem HTTP disponível: tenta no próximo ciclo */
    }
  }
}
