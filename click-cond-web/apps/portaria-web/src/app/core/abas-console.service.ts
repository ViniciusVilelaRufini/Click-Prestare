import { Injectable, signal } from '@angular/core';

const CANAL = 'prestare-console';

type Mensagem = { de: string; tipo: 'oi' | 'aqui' | 'tchau' };

/**
 * Detecta outra aba do console aberta no mesmo navegador (BroadcastChannel). Duas abas com a mesma sessão
 * duplicam o tempo real e o painel de interfone, e o "Sair" de uma derruba a outra: o aviso evita a surpresa.
 *
 * Protocolo: ao abrir, a aba grita "oi"; quem ouve responde "aqui" e passa a contar a recém-chegada. Ao sair
 * (pagehide) manda "tchau". Navegador sem BroadcastChannel: nunca avisa (não é erro).
 */
@Injectable({ providedIn: 'root' })
export class AbasConsoleService {
  /** Há outra aba do console aberta agora. */
  readonly outraAba = signal(false);

  private readonly id = Math.random().toString(36).slice(2);
  private readonly outras = new Set<string>();
  private canal: BroadcastChannel | null = null;
  private readonly aoSair = () => this.enviar('tchau');

  iniciar(): void {
    if (this.canal || typeof BroadcastChannel === 'undefined') return;
    try {
      this.canal = new BroadcastChannel(CANAL);
    } catch {
      return;
    }
    this.canal.onmessage = (ev: MessageEvent<Mensagem>) => this.receber(ev.data);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.aoSair);
    this.enviar('oi');
  }

  parar(): void {
    if (!this.canal) return;
    this.enviar('tchau');
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.aoSair);
    this.canal.close();
    this.canal = null;
    this.outras.clear();
    this.outraAba.set(false);
  }

  private receber(m: Mensagem | null | undefined): void {
    if (!m || typeof m.de !== 'string' || m.de === this.id) return;
    if (m.tipo === 'tchau') {
      this.outras.delete(m.de);
    } else {
      this.outras.add(m.de);
      if (m.tipo === 'oi') this.enviar('aqui');
    }
    this.outraAba.set(this.outras.size > 0);
  }

  private enviar(tipo: Mensagem['tipo']): void {
    try {
      const m: Mensagem = { de: this.id, tipo };
      this.canal?.postMessage(m);
    } catch {
      /* canal já fechado */
    }
  }
}
