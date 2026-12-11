import type { EstadoAlarmeResponsavel } from './alarme-plantao.tipos';

export interface AparelhoDoAlarme {
  alarme_versao: number | null;
  alarme_pronto: number | null;
}

/**
 * O que o console mostra do alarme de cada responsável (plano, frente B): algum aparelho com o alarme e as
 * permissões liberadas → pronto; com o alarme mas faltando permissão → falta_permissao; só aparelho de app
 * antigo → app_antigo (recebe o aviso comum); nenhum aparelho → sem_app.
 */
export function estadoDoAlarme(aparelhos: AparelhoDoAlarme[]): EstadoAlarmeResponsavel {
  if (aparelhos.some((a) => (a.alarme_versao ?? 0) >= 1 && a.alarme_pronto === 1)) return 'pronto';
  if (aparelhos.some((a) => (a.alarme_versao ?? 0) >= 1)) return 'falta_permissao';
  if (aparelhos.length > 0) return 'app_antigo';
  return 'sem_app';
}
