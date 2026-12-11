'use strict';

/**
 * agent/src/lib/relogio-sp.js — N2: hora de parede SEMPRE em America/Sao_Paulo,
 * qualquer que seja o fuso do Windows da portaria.
 *
 * A nuvem grava validades (ValidFrom/ValidTo, fim do dia, dias da semana) como
 * hora de Brasília. Se o agente acertasse o relógio do aparelho no fuso do PC
 * (Cuiabá, Acre, UTC, Windows com fuso errado), todo prazo gravado valia horas
 * a mais ou a menos. Aqui a formatação usa `Intl` com o fuso fixo.
 *
 * Também mede o desvio "relógio do aparelho − hora da nuvem" (telemetria): acima
 * de 2 min é alerta — aparelho com fuso/NTP próprio brigando com o acerto, ou
 * acerto que não pegou.
 */
const FUSO = 'America/Sao_Paulo';
const LIMITE_DESVIO_MS = 2 * 60 * 1000;

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function partesSP(date) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(date)) p[type] = value;
  // Alguns ICU devolvem "24" à meia-noite mesmo com h23.
  if (p.hour === '24') p.hour = '00';
  return p;
}

/** "YYYY-MM-DD HH:mm:ss" em Brasília (formato do CGI Dahua/Intelbras). */
function formatarHoraSP(date) {
  const p = partesSP(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** Offset de Brasília (minutos, ex.: -180) no instante dado. */
function offsetSPMin(date) {
  const p = partesSP(date);
  const comoUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((comoUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** ISO com offset de Brasília ("2026-08-17T11:30:00-03:00"), formato do ISAPI. */
function isoComOffsetSP(date) {
  const p = partesSP(date);
  const off = offsetSPMin(date);
  const sinal = off >= 0 ? '+' : '-';
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${sinal}${pad(off / 60)}:${pad(off % 60)}`;
}

/** "YYYY-MM-DD HH:mm:ss" lido como hora de Brasília → Date (null se ilegível). */
function lerHoraSP(texto) {
  const m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(texto || ''));
  if (!m) return null;
  const comoUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  // Duas voltas acertam o offset mesmo perto de troca de horário.
  let instante = comoUtc - offsetSPMin(new Date(comoUtc)) * 60000;
  instante = comoUtc - offsetSPMin(new Date(instante)) * 60000;
  return new Date(instante);
}

/** Desvio do aparelho em relação à nuvem: `{ desvio_s, alerta }` (alerta > 2 min). */
function avaliarDesvio(horaAparelho, horaNuvem, limiteMs = LIMITE_DESVIO_MS) {
  const ms = horaAparelho.getTime() - horaNuvem.getTime();
  return { desvio_s: Math.round(ms / 1000), alerta: Math.abs(ms) > limiteMs };
}

// Último desvio medido por aparelho (lido pela telemetria via supervisor.saude()).
const desvios = new Map();
function registrarDesvio(deviceId, info) {
  desvios.set(deviceId, { ...info, medido_em: new Date().toISOString() });
}
function desvioDo(deviceId) {
  return desvios.get(deviceId) || null;
}

/** Texto do alerta para o console (via `ultimo_erro` da telemetria). */
function textoAlertaDesvio(info) {
  const min = Math.round(Math.abs(info.desvio_s) / 60);
  return `Relógio do aparelho ${min} min ${info.desvio_s > 0 ? 'adiantado' : 'atrasado'} em relação à nuvem (Brasília) — confira fuso/NTP do aparelho.`;
}

module.exports = {
  FUSO,
  LIMITE_DESVIO_MS,
  formatarHoraSP,
  isoComOffsetSP,
  lerHoraSP,
  avaliarDesvio,
  registrarDesvio,
  desvioDo,
  textoAlertaDesvio,
};
