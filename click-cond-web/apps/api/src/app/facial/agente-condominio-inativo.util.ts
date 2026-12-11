/**
 * A4 — condomínio desativado: o agente continua sendo atendido, mas SÓ para
 * tirar gente dos aparelhos. Novas inclusões, aberturas de porta, fotos etc.
 * ficam suspensas. Sem isso, morador excluído ou funcionário demitido depois da
 * desativação nunca saía do aparelho (o facial decide sozinho e segue abrindo).
 */
export const COMANDOS_PERMITIDOS_CONDOMINIO_INATIVO: ReadonlySet<string> = new Set([
  'remove', // remoção de uma pessoa
  'remove_users', // varredura de fantasmas/revogados
  'list_users', // a varredura precisa listar antes de remover
  'ping', // status do aparelho
]);

export const ERRO_CONDOMINIO_INATIVO = 'condominio_inativo: só remoções são aceitas';

/** Separa o que o agente de um condomínio inativo pode executar do que é recusado na hora. */
export function separarComandosCondominioInativo<T extends { type?: string }>(
  comandos: T[],
): { permitidos: T[]; recusados: T[] } {
  const permitidos: T[] = [];
  const recusados: T[] = [];
  for (const c of comandos) {
    (COMANDOS_PERMITIDOS_CONDOMINIO_INATIVO.has(String(c?.type ?? '')) ? permitidos : recusados).push(c);
  }
  return { permitidos, recusados };
}
