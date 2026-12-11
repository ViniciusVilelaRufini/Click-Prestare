/**
 * Segurança 11/12 (A3/P7): o QR fixo do morador precisa de pelo menos 12 caracteres. Os curtos
 * (ex.: "101", CPF parcial) deixaram de abrir no leitor; a ficha mostra "QR fraco — gere outro".
 * Mesmo mínimo da API (`facial/credencial-estatica.util.ts`).
 */
export const QR_FIXO_MIN = 12;

export function qrFixoFraco(qr: string | null | undefined): boolean {
  return !!qr && qr.trim().length > 0 && qr.trim().length < QR_FIXO_MIN;
}

/** QR fixo aleatório de 128 bits (hex), gerado no navegador. */
export function gerarQrFixo(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return 'M' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}
