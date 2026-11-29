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

/**
 * O visitante disse que é CPF (`documento_tipo: 'cpf'`), mas o que a IA anotou não é um CPF: sem
 * 11 dígitos ou com dígito verificador errado. A IA pergunta de novo. Sem documento ou sem
 * `documento_tipo` (serviço de voz antigo): false — vale a regra de antes.
 */
export function cpfDitoInvalido(doc: unknown, tipo: unknown): boolean {
  if (tipo !== 'cpf' || typeof doc !== 'string' || !doc.trim()) return false;
  return !cpfValido(somenteDigitos(doc));
}
