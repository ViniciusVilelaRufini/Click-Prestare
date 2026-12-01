import { mascararDocumento } from '../common/auditoria-redacao.util';
import { cpfValido } from '../common/documento.util';

/** Depois de CPF/RG/documento: 5 ou mais dígitos (com ponto, traço, barra ou espaço) e o X do RG. */
const DEPOIS_DA_PALAVRA = new RegExp(
  String.raw`(\b(?:cpf|rg|cnh|documento|doc|identidade)\b(?:\s*(?:n[º°o]\.?|n[uú]mero|é|:|-))*\s*)` +
    String.raw`(\d(?:[\s.\-\/]?\d){4,}(?:[\s.\-\/]?[xX](?![A-Za-z0-9]))?)`,
  'gi',
);
/** Forma de CPF (3-3-3-2, com ou sem pontuação). Sai se estiver formatado como CPF ou o dígito bater. */
const FORMA_DE_CPF = /(?<![\d*])\d{3}[.\s]?\d{3}[.\s]?\d{3}[-.\s]?\d{2}(?!\d)/g;
const CPF_FORMATADO = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;
/** RG formatado ("12.345.678-9", "1.234.567-X") sem palavra-chave. */
const RG_FORMATADO = /(?<![\d*])\d{1,2}\.\d{3}\.\d{3}-[\dxX](?![A-Za-z0-9])/g;

/**
 * Auditoria 01/12 (B13/B14): texto livre (motivo do pedido ao morador, motivo do alerta ao síndico)
 * sem o documento completo — CPF vira "***.***.*XX-XX" e outro documento "***" + 4 últimos dígitos
 * (`mascararDocumento`, o mesmo da auditoria). O telefone de retorno fica: numa emergência ele é útil.
 * Idempotente (o já mascarado não muda). Null/undefined → null.
 */
export function mascararDocumentosNoTexto(texto: string | null | undefined): string | null {
  if (texto == null) return null;
  return String(texto)
    .replace(DEPOIS_DA_PALAVRA, (_m, palavra: string, doc: string) => `${palavra}${mascararDocumento(doc)}`)
    .replace(FORMA_DE_CPF, (m) => (CPF_FORMATADO.test(m) || cpfValido(m) ? mascararDocumento(m) : m))
    .replace(RG_FORMATADO, (m) => mascararDocumento(m));
}
