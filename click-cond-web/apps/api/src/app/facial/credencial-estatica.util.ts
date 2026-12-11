import { randomBytes } from 'crypto';

/**
 * Segurança 11/12 (A3/P7/E8): QR fixo do morador (`Moradores.qrcode_acesso`).
 *
 * Era texto livre, permanente e sem mínimo: "101" ou o CPF abriam para sempre, e um QR de 6
 * dígitos podia coincidir com o PIN de uma visita (o PIN é de 6 dígitos). Agora:
 *  - só abre com pelo menos QR_ESTATICO_MIN caracteres (nunca colide com um PIN de visita);
 *  - com "QR no app" ligado no condomínio, o QR fixo deixa de abrir (o dinâmico substitui);
 *  - os curtos já cadastrados não abrem mais (falha fechado) e o console mostra "QR fraco".
 */
export const QR_ESTATICO_MIN = 12;

export const MOTIVO_QR_ESTATICO_FRACO = 'QR fixo do morador fraco (menos de 12 caracteres): gere outro no cadastro';
export const MOTIVO_QR_ESTATICO_DESLIGADO = 'QR fixo do morador desativado: "QR no app" está ligado neste condomínio';

/** true = o valor tem o tamanho mínimo para valer como QR fixo. */
export function qrEstaticoForte(qr: string | null | undefined): boolean {
  return typeof qr === 'string' && qr.trim().length >= QR_ESTATICO_MIN;
}

/**
 * Motivo pelo qual o QR fixo do morador NÃO abre (null = abre). O chamador já achou o morador
 * pelo valor lido.
 */
export function recusaQrEstatico(qr: string | null | undefined, qrAppLigado: boolean): string | null {
  if (qrAppLigado) return MOTIVO_QR_ESTATICO_DESLIGADO;
  if (!qrEstaticoForte(qr)) return MOTIVO_QR_ESTATICO_FRACO;
  return null;
}

/** Erro de cadastro (null = ok). Usado na criação e edição do morador. */
export function erroCadastroQrEstatico(qr: string | null | undefined): string | null {
  if (qr == null || qr.trim() === '') return null;
  if (!qrEstaticoForte(qr)) {
    return `QR Code fraco: use pelo menos ${QR_ESTATICO_MIN} caracteres (ou gere um no botão "Gerar").`;
  }
  return null;
}

/** QR fixo aleatório (128 bits, hex) — o console usa um gerador equivalente no navegador. */
export function gerarQrEstaticoMorador(): string {
  return 'M' + randomBytes(16).toString('hex').toUpperCase();
}
