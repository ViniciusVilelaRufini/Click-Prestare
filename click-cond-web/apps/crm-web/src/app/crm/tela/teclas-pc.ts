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

/** `KeyboardEvent.code` → tecla aceita pela API, ou null (fora da lista não sai). */
export function codigoParaTecla(code: string): string | null {
  return CONJUNTO.has(code) ? code : null;
}

/** Teclas de modificador: sozinhas só saem quando soltas sem outra tecla no meio (Alt sozinho abre o menu). */
export const TECLAS_MODIFICADORAS: ReadonlySet<string> = new Set([
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);
