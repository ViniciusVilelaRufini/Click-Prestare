/** Senhas óbvias que o servidor também recusa (espelha `senha-fraca.util.ts` da API; a igualdade com o login só ele confere). */
const SENHAS_COMUNS = ['admin123', '12345678', 'senha123', 'password', 'prestare123'];

export function senhaComum(senha: string): boolean {
  return SENHAS_COMUNS.includes(senha.trim().toLowerCase());
}
