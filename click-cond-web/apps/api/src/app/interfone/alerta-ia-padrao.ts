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

/**
 * Início de `Guarita_Alertas.dados` dos alertas de uma chamada da portaria virtual; a vírgula separa a
 * 50 da 500. Aqui (e não no interfone-ia-alerta.service) para a remoção da Pessoa achar os alertas
 * sem importar o serviço inteiro.
 */
export const prefixoDadosAlertaIa = (idChamada: number) => `{"id_chamada":${idChamada},`;

/** Id da chamada gravado no início de `Guarita_Alertas.dados` (ver prefixoDadosAlertaIa); null se não for. */
export function chamadaDoAlertaIa(dados: string | null | undefined): number | null {
  const m = /^\{"id_chamada":(\d+),/.exec(dados ?? '');
  return m ? Number(m[1]) : null;
}

/** Prefixo da descrição dos alertas da portaria virtual em Guarita_Alertas. */
export const PREFIXO_ALERTA_IA = 'Portaria virtual: ';

/**
 * C07 (12/12): a descrição do alerta que copiava o resumo da IA (nomes, motivo) depois do prazo da
 * conversa — a mesma frase padrão, com a marca de que os detalhes saíram.
 */
export function descricaoAlertaIaExpurgada(tipo: 'ia_urgente' | 'ia_suspeita'): string {
  return `${PREFIXO_ALERTA_IA}${MOTIVO_PADRAO_ALERTA_IA[tipo]} (detalhes apagados após 90 dias)`;
}
