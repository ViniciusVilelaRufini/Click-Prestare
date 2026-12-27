import { diaSemanaBrasilia, formatarDataHoraBrasilia, horaMinutoBrasilia } from '../common/hora-brasilia.util';

export const HORA_MS = 60 * 60 * 1000;
export const DIA_MS = 24 * HORA_MS;
/** A guarda das passagens de visitante é de 90 dias (LGPD): nada aqui olha mais longe. */
export const DIAS_DE_HISTORICO = 90;

const PLURAL: Record<string, string> = {
  dom: 'aos domingos', seg: 'às segundas', ter: 'às terças', qua: 'às quartas', qui: 'às quintas', sex: 'às sextas', sab: 'aos sábados',
};
const SINGULAR: Record<string, string> = {
  dom: 'domingo', seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado',
};

export const diaSemanaPlural = (d: Date) => PLURAL[diaSemanaBrasilia(d)];
export const diaSemanaSingular = (d: Date) => SINGULAR[diaSemanaBrasilia(d)];
/** "dd/MM/aaaa" em Brasília. */
export const dataBrasilia = (d: Date) => formatarDataHoraBrasilia(d).slice(0, 10);
/** Minutos desde a meia-noite em Brasília. */
export function minutoDoDia(d: Date): number {
  const [h, m] = horaMinutoBrasilia(d).split(':').map(Number);
  return h * 60 + m;
}

/** Primeira chegada de cada dia (Brasília), da mais antiga para a mais nova. */
export function chegadaPorDia<T extends { quando: Date }>(chegadas: T[]): T[] {
  const dias = new Map<string, T>();
  for (const c of [...chegadas].sort((a, b) => a.quando.getTime() - b.quando.getTime())) {
    const dia = dataBrasilia(c.quando);
    if (!dias.has(dia)) dias.set(dia, c);
  }
  return [...dias.values()];
}
