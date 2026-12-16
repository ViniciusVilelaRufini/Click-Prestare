/**
 * Cópia de TECLAS_PC e MODS_PC da API (apps/api/src/app/suporte-tela/tela-pc.ts); o teclas-pc.spec.ts confere a
 * igualdade lendo o arquivo da API. Teclas especiais pelo `KeyboardEvent.code`; caractere comum vai como `texto`.
 */
export const TECLAS_PC: readonly string[] = Object.freeze([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `Key${l}`),
  ...'0123456789'.split('').map((d) => `Digit${d}`),
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'Insert',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Space',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
]);

export const MODS_PC = ['ctrl', 'alt', 'shift', 'win'] as const;
export type ModPc = (typeof MODS_PC)[number];

const CONJUNTO = new Set(TECLAS_PC);

/** `code` fora da lista que tem equivalente nela. */
const APELIDOS: Readonly<Record<string, string>> = { NumpadEnter: 'Enter' };

/**
 * Teclas de navegação aceitas pelo `key` quando o `code` não está na lista: o numpad sem NumLock manda
 * `code` Numpad8 com `key` ArrowUp, NumpadDecimal com Delete etc.
 */
const PELO_KEY: ReadonlySet<string> = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
  'Enter', 'Tab', 'Escape', 'Backspace',
]);

/**
 * `KeyboardEvent.code` (e o `key`, de reserva) → tecla aceita pela API, ou null (fora da lista não sai).
 * NumpadEnter vira Enter; sem o `code` na lista, vale o `key` das teclas de navegação.
 */
export function codigoParaTecla(code: string, key?: string): string | null {
  if (CONJUNTO.has(code)) return code;
  const apelido = APELIDOS[code];
  if (apelido) return apelido;
  return key && PELO_KEY.has(key) && CONJUNTO.has(key) ? key : null;
}

/** Mac (Cmd faz o papel do Ctrl do Windows: Cmd+C/V viram Ctrl+C/V no PC). */
export function ehMac(nav: { platform?: string; userAgentData?: { platform?: string } } | undefined = globalThis.navigator as any): boolean {
  if (!nav) return false;
  const p = nav.userAgentData?.platform || nav.platform || '';
  return /mac/i.test(p);
}

/** Teclas de modificador: sozinhas só saem quando soltas sem outra tecla no meio (Alt sozinho abre o menu). */
export const TECLAS_MODIFICADORAS: ReadonlySet<string> = new Set([
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);
