import { DeliveryStatus } from '../delivery.model';

export const STATUS_CARDS: readonly DeliveryStatus[] = ['AGENDADA', 'CHEGOU', 'AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA'];
export const STATUS_FILTRO: readonly DeliveryStatus[] = STATUS_CARDS;
export const STATUS_TERMINAIS: readonly DeliveryStatus[] = ['CONCLUIDA', 'CANCELADA', 'RECUSADA'];
export const ehTerminal = (s: DeliveryStatus): boolean => STATUS_TERMINAIS.includes(s);

export const PROXIMOS_STATUS: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  AGENDADA: ['CHEGOU', 'CANCELADA'],
  CHEGOU: ['AGUARDANDO_AUTORIZACAO', 'AUTORIZADA', 'RETIRADA_NA_PORTARIA', 'RECUSADA'],
  AGUARDANDO_AUTORIZACAO: ['AUTORIZADA', 'RETIRADA_NA_PORTARIA', 'RECUSADA'],
  AUTORIZADA: ['CONCLUIDA', 'CANCELADA'],
  RETIRADA_NA_PORTARIA: ['CONCLUIDA', 'CANCELADA'],
  CONCLUIDA: [],
  CANCELADA: [],
  RECUSADA: [],
};

export type TomStatus = 'neutro' | 'warn' | 'ink' | 'ok' | 'ok-anel' | 'danger';

const INFO: Record<DeliveryStatus, { rotulo: string; tom: TomStatus; verbo: string }> = {
  AGENDADA: { rotulo: 'Agendada', tom: 'neutro', verbo: 'Agendar' },
  CHEGOU: { rotulo: 'Chegou', tom: 'warn', verbo: 'Registrar chegada' },
  AGUARDANDO_AUTORIZACAO: { rotulo: 'Aguardando morador', tom: 'ink', verbo: 'Pedir autorização ao morador' },
  AUTORIZADA: { rotulo: 'Liberada', tom: 'ok', verbo: 'Liberar subida' },
  RETIRADA_NA_PORTARIA: { rotulo: 'Na portaria', tom: 'ok-anel', verbo: 'Deixar na portaria' },
  CONCLUIDA: { rotulo: 'Concluída', tom: 'ok', verbo: 'Concluir' },
  CANCELADA: { rotulo: 'Cancelada', tom: 'neutro', verbo: 'Cancelar aviso' },
  RECUSADA: { rotulo: 'Recusada', tom: 'danger', verbo: 'Recusar' },
};

// Strings completas para o Tailwind enxergar as classes no build. Só cores do
// tema (o tema pinta sky/violet de cinza, então ficam proibidos).
export const CLASSES_TOM: Record<TomStatus, { texto: string; fundo: string; borda: string; ponto: string; anel: string }> = {
  neutro: { texto: 'text-slate-600 dark:text-slate-300', fundo: 'bg-slate-500/10', borda: 'border-slate-500/30', ponto: 'bg-slate-400', anel: 'ring-slate-400/60' },
  warn: { texto: 'text-amber-700 dark:text-amber-300', fundo: 'bg-amber-500/10', borda: 'border-amber-500/30', ponto: 'bg-amber-500', anel: 'ring-amber-500/60' },
  ink: { texto: 'text-slate-900 dark:text-slate-100', fundo: 'bg-slate-500/10', borda: 'border-slate-500/30', ponto: 'bg-[var(--ink)] animate-pulse', anel: 'ring-slate-500/60' },
  ok: { texto: 'text-emerald-700 dark:text-emerald-300', fundo: 'bg-emerald-500/10', borda: 'border-emerald-500/30', ponto: 'bg-emerald-500', anel: 'ring-emerald-500/60' },
  'ok-anel': { texto: 'text-emerald-700 dark:text-emerald-300', fundo: 'bg-emerald-500/10', borda: 'border-emerald-500/30', ponto: 'bg-transparent ring-2 ring-inset ring-emerald-500', anel: 'ring-emerald-500/60' },
  danger: { texto: 'text-red-700 dark:text-red-300', fundo: 'bg-red-500/10', borda: 'border-red-500/30', ponto: 'bg-red-500', anel: 'ring-red-500/60' },
};

/** Rótulo curto, único para faixa, badge, timeline e histórico. */
export const rotuloCurto = (s: DeliveryStatus): string => INFO[s]?.rotulo ?? s;
export const rotuloStatus = rotuloCurto;
export const tomStatus = (s: DeliveryStatus): TomStatus => INFO[s]?.tom ?? 'neutro';
export const verboAcao = (s: DeliveryStatus): string => INFO[s]?.verbo ?? rotuloStatus(s);
export const classesStatus = (s: DeliveryStatus) => CLASSES_TOM[tomStatus(s)];

/**
 * Recusar e cancelar pedem motivo e ficam fora dos botões comuns. Entrega na
 * portaria (o morador desce para buscar): a ação principal é deixar na
 * portaria. Em unidade recém-chegada, a principal é pedir a autorização ao
 * morador; liberar sem o app continua disponível, só que secundário.
 */
export function organizarAcoes(
  proximos: readonly DeliveryStatus[],
  modo?: 'UNIDADE' | 'PORTARIA',
  status?: DeliveryStatus,
): {
  primaria: DeliveryStatus | null;
  secundarias: DeliveryStatus[];
  recusar: boolean;
  cancelar: boolean;
} {
  const recusar = proximos.includes('RECUSADA');
  const cancelar = proximos.includes('CANCELADA');
  const restantes = proximos.filter((s) => s !== 'RECUSADA' && s !== 'CANCELADA');
  let preferida: DeliveryStatus = modo === 'PORTARIA' ? 'RETIRADA_NA_PORTARIA' : 'AUTORIZADA';
  if (modo !== 'PORTARIA' && status === 'CHEGOU' && restantes.includes('AGUARDANDO_AUTORIZACAO')) preferida = 'AGUARDANDO_AUTORIZACAO';
  const primaria: DeliveryStatus | null = restantes.includes(preferida) ? preferida : restantes[0] ?? null;
  return { primaria, secundarias: restantes.filter((s) => s !== primaria), recusar, cancelar };
}

/**
 * Retirada na portaria: o evento CONCLUIDA traz "Retirado por Fulano (Morador)" e o desfecho lê
 * "Retirada por Fulano (Morador)". Null quando não é uma retirada (segue "<rótulo> por <autor>").
 */
export function desfechoRetirada(a: { status: DeliveryStatus; eventos?: { status_novo: string; mensagem?: string | null }[] | null }): string | null {
  if (a.status !== 'CONCLUIDA') return null;
  const evento = [...(a.eventos ?? [])].reverse().find((e) => e.status_novo === a.status);
  const m = /^Retirado por (.+)$/.exec(evento?.mensagem?.trim() ?? '');
  return m ? `Retirada por ${m[1]}` : null;
}
