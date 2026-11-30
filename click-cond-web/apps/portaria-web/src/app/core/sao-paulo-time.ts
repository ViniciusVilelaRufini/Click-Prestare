/**
 * Datas do console em America/Sao_Paulo, como o resto do sistema (a API le textos sem fuso como horario de
 * Brasilia). Sem isto, `getHours()` e `new Date(texto)` usavam o fuso do navegador e a janela saia deslocada
 * em PC fora de UTC-3.
 */
const FORMATO = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** "AAAA-MM-DDTHH:mm" no horario de Brasilia (formato do input datetime-local). */
export function formatarSaoPauloLocal(ms: number): string {
  const p: Record<string, string> = {};
  for (const x of FORMATO.formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}`;
}

/** Instante (ms) de um "AAAA-MM-DDTHH:mm" lido como horario de Brasilia (UTC-3, sem horario de verao). NaN se invalido. */
export function instanteSaoPaulo(local: string): number {
  if (!local) return NaN;
  const t = local.length === 16 ? `${local}:00` : local;
  return Date.parse(`${t}-03:00`);
}

// ---- Exibicao: o relogio do PC da portaria costuma estar em outro fuso; tudo aparece em Brasilia. ----
type Entrada = Date | number | string | null | undefined;

const PARTES = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function partes(v: Entrada): Record<string, string> | null {
  if (v === null || v === undefined || v === '') return null;
  const ms = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  const p: Record<string, string> = {};
  for (const x of PARTES.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p;
}

/** "AAAA-MM-DD" do dia em Brasilia ('' se invalido). */
export function diaSaoPaulo(v: Entrada = Date.now()): string {
  const p = partes(v);
  return p ? `${p['year']}-${p['month']}-${p['day']}` : '';
}

/** "HH:mm" em Brasilia ('' se invalido). */
export function horaSaoPaulo(v: Entrada = Date.now()): string {
  const p = partes(v);
  return p ? `${p['hour']}:${p['minute']}` : '';
}

/** "dd/mm" em Brasilia. */
export function diaMesSaoPaulo(v: Entrada = Date.now()): string {
  const p = partes(v);
  return p ? `${p['day']}/${p['month']}` : '';
}

/** "dd/mm/aaaa HH:mm" em Brasilia ("dd/mm/aa HH:mm" com `anoCurto`). */
export function dataHoraSaoPaulo(v: Entrada, anoCurto = false): string {
  const p = partes(v);
  if (!p) return '';
  return `${p['day']}/${p['month']}/${anoCurto ? p['year'].slice(-2) : p['year']} ${p['hour']}:${p['minute']}`;
}

/** Minutos desde a meia-noite de Brasilia. */
export function minutosDoDiaSaoPaulo(v: Entrada = Date.now()): number {
  const p = partes(v);
  return p ? Number(p['hour']) * 60 + Number(p['minute']) : NaN;
}

/** Dia de Brasilia de `v` deslocado em `dias` (calendario, sem hora de verao). */
export function somarDiasSaoPaulo(v: Entrada, dias: number): string {
  const d = diaSaoPaulo(v);
  if (!d) return '';
  const base = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) + dias);
  return new Date(base).toISOString().slice(0, 10);
}

/** Dia da semana em Brasilia (0 = domingo). */
export function diaDaSemanaSaoPaulo(v: Entrada = Date.now()): number {
  const d = diaSaoPaulo(v);
  return d ? new Date(`${d}T12:00:00Z`).getUTCDay() : NaN;
}
