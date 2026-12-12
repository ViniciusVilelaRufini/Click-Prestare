import { diaMesSaoPaulo, diaSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { ehJanelaRecorrente } from '../core/status-visitante.util';

/**
 * Campos que dizem se os `dias_semana` de uma pessoa são recorrência de verdade. `dias_semana_inicio`
 * e `dias_semana_termino` são a janela da visita de onde os dias vieram (a API os manda desde 01/12);
 * sem eles (API antiga) vale a janela da visita principal.
 */
export interface ComDiasSemana {
  dias_semana?: string | null;
  dias_semana_inicio?: string | null;
  dias_semana_termino?: string | null;
  data_hora_inicio?: string | null;
  data_hora_termino?: string | null;
}

function janelaDosDias(p: ComDiasSemana): { inicio: string | null; termino: string | null } {
  if (p.dias_semana_inicio !== undefined || p.dias_semana_termino !== undefined) {
    return { inicio: p.dias_semana_inicio ?? null, termino: p.dias_semana_termino ?? null };
  }
  return { inicio: p.data_hora_inicio ?? null, termino: p.data_hora_termino ?? null };
}

const temDias = (p: ComDiasSemana) => !!String(p.dias_semana ?? '').trim();

/**
 * Visitante recorrente = dias da semana marcados E a janela da visita passa de 24 horas
 * (`ehJanelaRecorrente`, mesma regra da API — decisão do dono 11/12/2026). Janela de até 24 h é de
 * um dia, mesmo atravessando a meia-noite. Sem término ou sem início NÃO é recorrente: a API trata
 * término nulo como vencido (não há acesso contínuo). O cadastro pelo
 * interfone com validade "hoje" grava o dia de hoje em `dias_semana` só para a liberação sobreviver
 * à saída até 23:59 (API: interfone-cadastro.service.ts, janelaDaValidade) — isso não é recorrência.
 * Só o RÓTULO; a regra de acesso (mantemLiberadoNaSaida) usa a mesma janela.
 */
export function ehVisitaRecorrente(p: ComDiasSemana): boolean {
  if (!temDias(p)) return false;
  const { inicio, termino } = janelaDosDias(p);
  return ehJanelaRecorrente({ data_hora_inicio: inicio, data_hora_termino: termino });
}

/**
 * Aviso do seletor de dias para a visita de um dia só que tem `dias_semana` gravado:
 * "Visita de hoje (até 23:59) — sem recorrência". null quando não se aplica.
 */
export function avisoVisitaDeUmDia(p: ComDiasSemana, agoraMs: number = Date.now()): string | null {
  if (!temDias(p) || ehVisitaRecorrente(p)) return null;
  const { inicio, termino } = janelaDosDias(p);
  if (!termino) return null;
  // Janela que atravessa a meia-noite: diz o dia do término (22:01 → "até 12/12 02:01").
  const ate = diaSaoPaulo(termino) === diaSaoPaulo(inicio) ? horaSaoPaulo(termino) : `${diaMesSaoPaulo(termino)} ${horaSaoPaulo(termino)}`;
  if (diaSaoPaulo(inicio) === diaSaoPaulo(agoraMs)) return `Visita de hoje (até ${ate}) — sem recorrência`;
  return `Visita de um dia só (${diaMesSaoPaulo(inicio)}, até ${ate}) — sem recorrência`;
}
