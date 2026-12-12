/**
 * Frase padrão de cada alerta da portaria virtual (sem conteúdo da conversa). Fica num arquivo próprio
 * porque a retenção (interfone-foto.service) também a usa e importar interfone-ia-alerta.service de lá
 * fecharia um ciclo de imports (alerta → interfone.service → foto).
 */
export const MOTIVO_PADRAO_ALERTA_IA = {
  ia_urgente: 'emergência relatada no portão',
  ia_suspeita: 'atendimento suspeito no portão',
  ia_indisponivel: 'a portaria virtual ficou indisponível',
} as const;

/** Prefixo da descrição dos alertas da portaria virtual em Guarita_Alertas. */
export const PREFIXO_ALERTA_IA = 'Portaria virtual: ';

/**
 * C07 (12/12): a descrição do alerta que copiava o resumo da IA (nomes, motivo) depois do prazo da
 * conversa — a mesma frase padrão, com a marca de que os detalhes saíram.
 */
export function descricaoAlertaIaExpurgada(tipo: 'ia_urgente' | 'ia_suspeita'): string {
  return `${PREFIXO_ALERTA_IA}${MOTIVO_PADRAO_ALERTA_IA[tipo]} (detalhes apagados após 90 dias)`;
}
