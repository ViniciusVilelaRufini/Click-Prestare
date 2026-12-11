/**
 * Segurança 11/12 (P2): o `timestamp` do evento vem do payload (aparelho ou agente). Quem tem o
 * token do leitor podia mandar um horário no passado para fazer passar visita vencida, vaga
 * vencida ou regra de horário. Evento AO VIVO com horário a mais de DESVIO_MAX_EVENTO_MS da hora
 * do servidor tem o horário ignorado: a decisão (e o registro) usa a hora do servidor.
 *
 * O replay offline legítimo do agente (fila offline e log do aparelho) chega com `backlog: true`
 * e mantém o horário original — e backlog nunca aciona abertura (ponte do leitor).
 */
export const DESVIO_MAX_EVENTO_MS = 10 * 60_000;

export interface HoraDoEvento {
  timestamp: Date;
  /** true = o horário informado foi descartado por estar longe demais da hora do servidor. */
  descartado: boolean;
}

export function horaDoEvento(informado: unknown, backlog: boolean, agora: Date = new Date()): HoraDoEvento {
  const d = informado ? new Date(informado as any) : null;
  if (!d || Number.isNaN(d.getTime())) return { timestamp: agora, descartado: false };
  if (backlog) return { timestamp: d, descartado: false };
  if (Math.abs(d.getTime() - agora.getTime()) > DESVIO_MAX_EVENTO_MS) return { timestamp: agora, descartado: true };
  return { timestamp: d, descartado: false };
}
