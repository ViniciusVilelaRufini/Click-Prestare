/**
 * Regra de senha nova do console (troca de senha). O app mobile tem as próprias regras e não passa por aqui.
 */
export const MSG_SENHA_FRACA = 'A senha precisa ter pelo menos 8 caracteres e não pode ser uma senha comum.';

const SENHAS_COMUNS = new Set(['admin123', '12345678', 'senha123', 'password', 'prestare123']);

/** true quando a senha é curta demais, está na lista de óbvias ou é igual ao login (sem diferenciar caixa). */
export function senhaFraca(senha: string, login?: string | null): boolean {
  const s = senha.trim();
  if (s.length < 8) return true;
  const baixa = s.toLowerCase();
  if (SENHAS_COMUNS.has(baixa)) return true;
  const l = (login ?? '').trim().toLowerCase();
  return !!l && baixa === l;
}
