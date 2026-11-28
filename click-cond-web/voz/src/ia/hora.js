// Hora no horário de Brasília (America/Sao_Paulo), usada pelo prompt da
// portaria virtual e pela ferramenta hora_atual da prova.

export const FUSO = 'America/Sao_Paulo';

/** HH:MM no horário de Brasília. */
export function horaSaoPaulo(ms) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(ms));
}
