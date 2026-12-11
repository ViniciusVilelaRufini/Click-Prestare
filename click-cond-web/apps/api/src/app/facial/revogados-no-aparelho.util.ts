/**
 * Varredura horária (A6): além do rosto que sumiu do banco (fantasma), o aparelho
 * pode guardar o rosto de quem AINDA existe no banco mas não deveria estar lá —
 * revogado, vencido, bloqueado, sem consentimento. Isso acontece quando o status
 * ficou "synced" indevidamente (falso sucesso, processo caído no meio): nada mais
 * o removia. Aqui só se DECIDE quem está nessa situação; a remoção em si passa
 * pelo sync da pessoa (que revoga em todos os terminais e acerta o status).
 */
export type FonteRosto = 'morador' | 'visitante' | 'prestador' | 'pessoa';

export interface LinhaComRosto {
  fonte: FonteRosto;
  id: number;
  face_id: string;
}

/** Teto por terminal e por passada — limita a carga da varredura horária. */
export const LIMITE_REVOGADOS_POR_PASSADA = 50;

/**
 * Devolve as linhas cujo rosto está no aparelho mas que não podem mais ter rosto.
 * Erro ao avaliar uma linha conta como "pode ter" (não apaga por falha de leitura:
 * uma queda do banco não pode virar remoção em massa); a próxima passada reavalia.
 */
export async function rostosQueNaoDeviamEstar(
  linhas: LinhaComRosto[],
  podeTerRosto: (fonte: FonteRosto, id: number) => Promise<boolean>,
  limite = LIMITE_REVOGADOS_POR_PASSADA,
): Promise<LinhaComRosto[]> {
  const saida: LinhaComRosto[] = [];
  for (const l of linhas) {
    if (saida.length >= limite) break;
    if (!Number.isInteger(l.id) || l.id <= 0 || !l.face_id) continue;
    let pode = true;
    try {
      pode = await podeTerRosto(l.fonte, l.id);
    } catch {
      pode = true;
    }
    if (!pode) saida.push(l);
  }
  return saida;
}
