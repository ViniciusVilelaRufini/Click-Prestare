/**
 * Comandos da operadora da Prestare executados no console (suporte remoto, forma A). O nó vem do mirror do rrweb
 * (o id que a operadora viu no replay). Regras:
 *  - nó inexistente, fora da página, dentro da faixa do suporte ou dentro (ou igual) de um elemento bloqueado
 *    (SELETOR_BLOQUEADO: vídeo, canvas, guia e `data-tela-bloqueado`, como a chave do acesso direto, os botões que
 *    abrem portão e o Sair): ignorado — só rolar passa;
 *  - nunca navega para fora do domínio: link externo (ou javascript:, mailto:, tel:), formulário que envia para fora
 *    e window.open para outro domínio durante o clique são barrados;
 *  - digitar não escreve em senha nem em arquivo, e respeita disabled, readonly e maxlength.
 * Tudo por API do DOM (nada de innerHTML).
 */

export type TipoComando = 'destacar' | 'clicar' | 'digitar' | 'rolar';
export const TIPOS_COMANDO: readonly TipoComando[] = ['destacar', 'clicar', 'digitar', 'rolar'];

export const DURACAO_DESTAQUE_MS = 3_000;
const TAMANHO_DESTAQUE_PX = 44;

/** Tipos de input em que digitar faz sentido (texto). Senha, arquivo, checkbox etc. ficam de fora. */
const INPUTS_DE_TEXTO = new Set(['text', 'search', 'email', 'tel', 'url', 'number', 'date', 'time', 'datetime-local', 'month', 'week']);

/** Elemento do nó (texto vira o pai). null se não houver ou se não estiver mais na página. */
export function elementoDoNo(no: Node | null | undefined): HTMLElement | null {
  if (!no) return null;
  const el = no.nodeType === Node.ELEMENT_NODE ? (no as Element) : no.parentElement;
  if (!el || !el.isConnected || !(el instanceof HTMLElement)) return null;
  return el;
}

/**
 * Elementos que nunca saem na gravação (viram um retângulo vazio no replay) e nunca recebem comando. Nada que abre
 * porta ou portão pode ser acionado por fora das regras: esses botões levam `data-tela-bloqueado`.
 */
export const SELETOR_BLOQUEADO = 'video, canvas, [data-guia-livre], [data-tela-bloqueado]';

function dentroDaFaixa(el: Element): boolean {
  return !!el.closest('[data-tela-faixa]');
}

function bloqueado(el: Element): boolean {
  return !!el.closest(SELETOR_BLOQUEADO);
}

/** URL fora do console: outro domínio ou protocolo que não é http(s). */
function urlExterna(url: string | null | undefined): boolean {
  if (url === null || url === undefined) return false;
  try {
    const u = new URL(url, location.href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    return u.origin !== location.origin;
  } catch {
    return true;
  }
}

/** O clique levaria para fora do console? (link ou envio de formulário). */
export function linkExterno(el: Element): boolean {
  const a = el.closest('a[href]');
  if (a && urlExterna(a.getAttribute('href'))) return true;
  const envio = el.closest('button, input[type="submit"], input[type="image"]') as HTMLButtonElement | HTMLInputElement | null;
  const form = envio?.form;
  if (envio && form && (envio.type === 'submit' || envio.type === 'image')) {
    const destino = envio.getAttribute('formaction') ?? form.getAttribute('action');
    if (destino && urlExterna(destino)) return true;
  }
  return false;
}

function destacar(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const circulo = document.createElement('div');
  circulo.setAttribute('data-tela-destaque', '');
  circulo.setAttribute('aria-hidden', 'true');
  const s = circulo.style;
  s.position = 'fixed';
  s.left = `${r.left + r.width / 2 - TAMANHO_DESTAQUE_PX / 2}px`;
  s.top = `${r.top + r.height / 2 - TAMANHO_DESTAQUE_PX / 2}px`;
  s.width = `${TAMANHO_DESTAQUE_PX}px`;
  s.height = `${TAMANHO_DESTAQUE_PX}px`;
  s.borderRadius = '50%';
  s.border = '3px solid var(--brand, #f59e0b)';
  s.boxShadow = '0 0 0 6px color-mix(in srgb, var(--brand, #f59e0b) 35%, transparent)';
  s.pointerEvents = 'none';
  s.zIndex = '9999';
  document.body.appendChild(circulo);
  if (typeof circulo.animate === 'function') {
    circulo.animate(
      [
        { transform: 'scale(0.6)', opacity: 1 },
        { transform: 'scale(1.4)', opacity: 0.35 },
      ],
      { duration: 750, iterations: Math.ceil(DURACAO_DESTAQUE_MS / 750), direction: 'alternate' },
    );
  }
  setTimeout(() => circulo.remove(), DURACAO_DESTAQUE_MS);
  return true;
}

function clicar(el: HTMLElement): boolean {
  if (linkExterno(el)) return false;
  // window.open de um handler síncrono do clique: só para o próprio console.
  const original = window.open;
  const guarda = function (this: Window, url?: string | URL, ...resto: unknown[]) {
    if (url !== undefined && urlExterna(String(url))) return null;
    return (original as (...a: unknown[]) => Window | null).call(window, url, ...resto);
  };
  window.open = guarda as typeof window.open;
  try {
    el.focus?.({ preventScroll: true });
    el.click();
  } finally {
    if (window.open === guarda) window.open = original;
  }
  return true;
}

function digitar(el: HTMLElement, valor: unknown): boolean {
  if (typeof valor !== 'string') return false;
  if (el instanceof HTMLInputElement) {
    if (!INPUTS_DE_TEXTO.has((el.type || 'text').toLowerCase()) || el.disabled || el.readOnly) return false;
    el.value = el.maxLength > 0 ? valor.slice(0, el.maxLength) : valor;
  } else if (el instanceof HTMLTextAreaElement) {
    if (el.disabled || el.readOnly) return false;
    el.value = el.maxLength > 0 ? valor.slice(0, el.maxLength) : valor;
  } else if (el instanceof HTMLSelectElement) {
    if (el.disabled) return false;
    el.value = valor;
  } else {
    return false;
  }
  el.focus?.({ preventScroll: true });
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function rolar(no: Node, el: HTMLElement | null, valor: unknown): boolean {
  const v = valor as { x?: unknown; y?: unknown } | null | undefined;
  const temPosicao = !!v && Number.isFinite(v.x) && Number.isFinite(v.y);
  // O documento (ou <html>/<body>) rola a janela.
  if (no.nodeType === Node.DOCUMENT_NODE || el === document.documentElement || el === document.body) {
    if (!temPosicao) return false;
    window.scrollTo?.(v!.x as number, v!.y as number);
    return true;
  }
  if (!el) return false;
  if (temPosicao) {
    el.scrollLeft = v!.x as number;
    el.scrollTop = v!.y as number;
  } else {
    el.scrollIntoView?.({ block: 'center' });
  }
  return true;
}

/** Executa o comando no nó. Devolve false quando foi ignorado (nó sumiu, alvo proibido, valor inválido). */
export function executarComando(tipo: TipoComando, no: Node | null | undefined, valor: unknown): boolean {
  if (!no) return false;
  if (tipo === 'rolar' && no.nodeType === Node.DOCUMENT_NODE) return rolar(no, null, valor);
  const el = elementoDoNo(no);
  if (!el || dentroDaFaixa(el)) return false;
  if (tipo !== 'rolar' && bloqueado(el)) return false;
  switch (tipo) {
    case 'destacar':
      return destacar(el);
    case 'clicar':
      return clicar(el);
    case 'digitar':
      return digitar(el, valor);
    case 'rolar':
      return rolar(no, el, valor);
    default:
      return false;
  }
}
