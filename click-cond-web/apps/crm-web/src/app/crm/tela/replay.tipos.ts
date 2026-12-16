import { InjectionToken } from '@angular/core';
import type { EventoTela } from './tela-eventos';

/** Campo de texto do console sob o clique (para a operadora digitar nele no modo controlar). */
export interface CampoReplay {
  rotulo: string;
  /** Campo de senha: a operadora não digita nele (só o porteiro). */
  senha: boolean;
}

/** Nó do mirror do rrweb sob um ponto do visor. */
export interface AlvoReplay {
  id: number;
  campo: CampoReplay | null;
  /** O que foi clicado, em palavras (aria-label, title ou texto curto), só para a auditoria; nunca o valor de um campo. */
  rotulo?: string | null;
}

/** Replay ao vivo da tela do console (rrweb). A implementação real fica em replay-vivo.ts, carregada sob demanda. */
export interface ReplayVivoLike {
  /** O replay saiu do compasso do console (nó que não existe, erro ao aplicar, relógio parado): pedir snapshot novo. */
  aoDivergir?: ((motivo: string) => void) | null;
  /** Monta (ou remonta) a tela a partir de um snapshot completo e dos eventos que chegaram depois dele. */
  montar(host: HTMLElement, snapshot: EventoTela[], depois: EventoTela[]): void;
  adicionar(evento: EventoTela): void;
  /** Encaixa a tela do console na área disponível (largura × altura em px). */
  ajustar(largura: number, altura: number): void;
  /** Ponto relativo ao canto do host → nó do mirror (ou null). */
  alvoEm(x: number, y: number): AlvoReplay | null;
  destruir(): void;
}

export type CriarReplay = () => Promise<ReplayVivoLike>;

/**
 * Fábrica do replay. O padrão importa replay-vivo.ts (e o rrweb) só quando o primeiro snapshot chega: o CRM não
 * carrega o replayer até alguém abrir uma tela.
 */
export const CRIAR_REPLAY = new InjectionToken<CriarReplay>('CRIAR_REPLAY', {
  providedIn: 'root',
  factory: () => async () => {
    const m = await import('./replay-vivo');
    return new m.ReplayVivo();
  },
});
