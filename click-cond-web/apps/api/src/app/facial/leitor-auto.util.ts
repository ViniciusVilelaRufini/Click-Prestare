/**
 * N3 — leitor `auto` (um facial só, entrada e saída no mesmo aparelho).
 *
 * Depois da entrada sobra 1 uso para sair. Antes, esse uso valia até entrada + 24 h:
 * a visita de um dia que saía sem passar pelo leitor (botoeira, atrás de um carro)
 * voltava pelo facial no dia seguinte, e a nuvem registrava isso como SAÍDA.
 */
import { intervaloHojeBrasilia } from '../common/hora-brasilia.util';

const VINTE_QUATRO_HORAS_MS = 24 * 60 * 60 * 1000;

/**
 * Até quando o aparelho `auto` aceita a saída de quem entrou. Visita de um dia:
 * o menor entre o fim do dia da entrada (Brasília) e entrada + 24 h. Visita que
 * vale além de hoje: entrada + 24 h (como antes).
 */
export function limitePosEntradaAuto(entrada: Date, visitaDeUmDia: boolean): Date {
  const mais24 = new Date(entrada.getTime() + VINTE_QUATRO_HORAS_MS);
  if (!visitaDeUmDia) return mais24;
  const fimDoDia = intervaloHojeBrasilia(entrada).fim;
  return fimDoDia.getTime() < mais24.getTime() ? fimDoDia : mais24;
}

/**
 * Intervalo plausível entre a entrada e a saída de uma visita no leitor `auto`.
 * Uma "saída" inferida pela alternância depois disso provavelmente é a pessoa
 * VOLTANDO (saiu sem passar pelo leitor) — vira alerta de "possível reentrada".
 */
export const INTERVALO_PLAUSIVEL_SAIDA_MS = 6 * 60 * 60 * 1000;

export function possivelReentrada(
  entrada: Date | null | undefined,
  instante: Date,
  limiteMs = INTERVALO_PLAUSIVEL_SAIDA_MS,
): boolean {
  if (!entrada) return true; // saída sem entrada conhecida
  const decorrido = instante.getTime() - entrada.getTime();
  return decorrido > limiteMs;
}

/** Quando o evento de um leitor `auto` deve virar alerta de "possível reentrada". */
export function deveAlertarReentrada(e: {
  direcaoInferida: boolean;
  evento: string;
  tipoPessoa: string | null | undefined;
  entrada: Date | null | undefined;
  instante: Date;
}): boolean {
  if (!e.direcaoInferida || e.evento !== 'saida') return false;
  if (e.tipoPessoa !== 'visitante' && e.tipoPessoa !== 'prestador') return false;
  return possivelReentrada(e.entrada, e.instante);
}
