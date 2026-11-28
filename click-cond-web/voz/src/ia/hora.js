// Hora no horário de Brasília (America/Sao_Paulo), usada pelo prompt da
// portaria virtual e pela ferramenta hora_atual da prova.

export const FUSO = 'America/Sao_Paulo';

/** HH:MM no horário de Brasília. */
export function horaSaoPaulo(ms) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(ms));
}

const UNIDADES = ['zero', 'uma', 'duas', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez',
  'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta'];

function numero(n, feminino) {
  const u = feminino ? UNIDADES : ['zero', 'um', 'dois', ...UNIDADES.slice(3)];
  if (n < 20) return u[n];
  const d = DEZENAS[Math.floor(n / 10)];
  return n % 10 ? `${d} e ${u[n % 10]}` : d;
}

/**
 * Hora de Brasília por extenso ("dezenove horas e quarenta e cinco minutos"). O modelo de voz convertia
 * "19:45" para outro fuso por conta própria (dizia "dezessete horas"); por extenso ele só lê.
 */
export function horaPorExtenso(ms) {
  const [h, m] = horaSaoPaulo(ms).split(':').map(Number);
  const horas = h === 0 ? 'meia-noite' : h === 12 && m === 0 ? 'meio-dia' : `${numero(h, true)} ${h === 1 ? 'hora' : 'horas'}`;
  if (m === 0) return horas;
  return `${horas} e ${numero(m, false)} ${m === 1 ? 'minuto' : 'minutos'}`;
}
