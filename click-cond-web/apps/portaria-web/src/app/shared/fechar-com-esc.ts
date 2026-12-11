import { ChangeDetectorRef, DestroyRef, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { ConfirmService } from './confirm.service';

interface Registro {
  aberto: () => boolean;
  fechar: () => void;
  camada: number;
  ordem: number;
  cdr: ChangeDetectorRef | null;
}

const registros = new Set<Registro>();
let contador = 0;
let ouvindoEm: Document | null = null;

/**
 * Esc fecha UMA camada por vez: a aberta de maior `camada` (empate: a registrada por
 * último). Assim a câmera por cima do drawer fecha primeiro, e o drawer no Esc seguinte.
 */
function aoApertarEsc(ev: KeyboardEvent) {
  if (ev.key !== 'Escape' || ev.defaultPrevented) return;
  let alvo: Registro | null = null;
  for (const r of registros) {
    if (!r.aberto()) continue;
    if (!alvo || r.camada > alvo.camada || (r.camada === alvo.camada && r.ordem > alvo.ordem)) alvo = r;
  }
  if (!alvo) return;
  alvo.fechar();
  // Esc tratado: o (window:keydown.escape) das telas (que roda depois, no window) não fecha outra camada junto —
  // a câmera aberta sobre o painel Liberar fechava a gaveta e apagava o formulário (revisão final, B1).
  ev.preventDefault();
  // Sem zone.js o listener solto no document não agenda a renderização sozinho
  // (e várias telas guardam o "aberto" em campo comum, não em signal).
  alvo.cdr?.markForCheck();
}

/**
 * Esc fecha o drawer/modal do componente. Chamar no construtor ou em campo
 * (contexto de injeção). Camadas que abrem POR CIMA de outra (câmera, foto
 * ampliada, PIN sobre o drawer) passam `camada` maior.
 *
 * Com a confirmação (confirm-host) aberta, o Esc é dela: o host marca o evento
 * como tratado (preventDefault) e a confirmação também barra aqui.
 */
export function fecharComEsc(aberto: () => boolean, fechar: () => void, camada = 0): void {
  const doc = inject(DOCUMENT);
  const confirm = inject(ConfirmService, { optional: true });
  const cdr = inject(ChangeDetectorRef, { optional: true });
  const reg: Registro = {
    aberto: () => !confirm?.state?.() && aberto(),
    fechar,
    camada,
    ordem: ++contador,
    cdr,
  };
  if (ouvindoEm !== doc) {
    ouvindoEm?.removeEventListener('keydown', aoApertarEsc);
    doc.addEventListener('keydown', aoApertarEsc);
    ouvindoEm = doc;
  }
  registros.add(reg);
  inject(DestroyRef).onDestroy(() => registros.delete(reg));
}
