/**
 * F1 (11/12) — filtro de dispositivo para REMOÇÃO de pessoa. O CRM desativa o condomínio
 * gravando `ativo = 0` no condomínio e em todos os dispositivos; sem este filtro as remoções
 * (unsyncX) pulavam esses aparelhos e o rosto ficava gravado, abrindo o portão sem prazo.
 * Dispositivo desligado num condomínio ATIVO continua fora (foi decisão do síndico).
 * Só para remoção: inclusão segue exigindo `ativo: 1` (e o poll do inativo recusa inclusão).
 */
export const DISPOSITIVO_ALCANCAVEL_PARA_REMOCAO: { OR: Array<{ ativo: number } | { condominio: { ativo: number } }> } = {
  OR: [{ ativo: 1 }, { condominio: { ativo: 0 } }],
};
