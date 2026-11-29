import { cpfValido, erroDocumento, somenteDigitos } from '../common/documento.util';
import { PessoasService } from '../pessoas/pessoas.service';

/**
 * Documento DITO à portaria virtual (a IA transcreve o que ouviu). Nunca volta para a IA nem para o
 * console: só serve, por dentro da API, para conferir o convite de hoje e a Pessoa do cadastro.
 */

/** Documento como o cadastro grava (só letras e números, maiúsculas); vazio → null. */
export function normalizarDocumento(doc: string | null | undefined): string | null {
  return PessoasService.normalizarDoc(doc);
}

/** Documento dito, normalizado como no cadastro; CPF/CNPJ com dígito errado (a IA ouviu mal) → null. */
export function documentoDoPedido(doc: string | null | undefined): string | null {
  return doc && !erroDocumento(doc) ? normalizarDocumento(doc) : null;
}

/** Tipos que o visitante pode dizer (`documento_tipo`). */
const TIPOS_DOCUMENTO: readonly string[] = ['cpf', 'rg', 'outro'];
/** Sem `documento_tipo`, documento mais curto que isto (normalizado) não identifica ninguém (leva 2, A3). */
export const DOCUMENTO_SEM_TIPO_MIN = 5;

/**
 * Documento dito que serve para IDENTIFICAR (convite de hoje, Pessoa do cadastro): o de
 * `documentoDoPedido`, e sem `documento_tipo` só com 5 caracteres ou mais (um "12" solto não
 * identifica). Null quando não serve.
 */
export function documentoQueIdentifica(doc: string | null | undefined, tipo?: unknown): string | null {
  const d = documentoDoPedido(doc);
  if (!d) return null;
  const comTipo = typeof tipo === 'string' && TIPOS_DOCUMENTO.includes(tipo);
  return comTipo || d.length >= DOCUMENTO_SEM_TIPO_MIN ? d : null;
}

/**
 * O que a IA anotou não é o documento que o visitante disse: a IA pergunta de novo.
 * - `cpf`: sem 11 dígitos ou com dígito verificador errado;
 * - `rg` com 11 dígitos que não são um CPF válido (leva 2, A4: é um CPF ouvido errado).
 * Sem documento ou sem `documento_tipo` (serviço de voz antigo): false — vale a regra de antes.
 */
export function cpfDitoInvalido(doc: unknown, tipo: unknown): boolean {
  if ((tipo !== 'cpf' && tipo !== 'rg') || typeof doc !== 'string' || !doc.trim()) return false;
  const digitos = somenteDigitos(doc);
  if (tipo === 'rg') return digitos.length === 11 && !cpfValido(digitos);
  return !cpfValido(digitos);
}
