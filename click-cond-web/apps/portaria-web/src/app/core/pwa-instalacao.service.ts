import { Injectable, signal } from '@angular/core';

interface EventoInstalacao extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Oferece "Instalar o console como aplicativo". O Chrome dispara `beforeinstallprompt` uma vez, cedo: o serviço
 * escuta desde o início do app (injetado no App) e guarda o evento até a pessoa clicar em Instalar. O app instalado
 * no Chrome desktop pode tocar o interfone sem gesto prévio na página.
 */
@Injectable({ providedIn: 'root' })
export class PwaInstalacaoService {
  /** Há instalação oferecida pelo navegador agora. */
  readonly disponivel = signal(false);
  /** Já roda como aplicativo instalado. */
  readonly instalado = signal(this.rodandoComoApp());
  private evento: EventoInstalacao | null = null;

  constructor() {
    if (typeof window === 'undefined') return;
    // Fora de evento do Angular (zoneless): os callbacks gravam em signal.
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.evento = e as EventoInstalacao;
      this.disponivel.set(true);
    });
    window.addEventListener('appinstalled', () => {
      this.evento = null;
      this.disponivel.set(false);
      this.instalado.set(true);
    });
  }

  async instalar(): Promise<boolean> {
    const e = this.evento;
    if (!e) return false;
    this.evento = null;
    this.disponivel.set(false);
    await e.prompt();
    const r = await e.userChoice;
    return r.outcome === 'accepted';
  }

  private rodandoComoApp(): boolean {
    try {
      return typeof window !== 'undefined' && !!window.matchMedia?.('(display-mode: standalone)').matches;
    } catch {
      return false;
    }
  }
}
