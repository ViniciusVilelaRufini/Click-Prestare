type Instante = Date | string | null | undefined;

interface RegistroComDias {
  dias_semana?: string | null;
  data_hora_inicio?: Instante;
  data_hora_termino?: Instante;
  created_at?: Instante;
}

const iso = (v: Instante): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

/**
 * `dias_semana` da pessoa (primeiro registro, na ordem dada, que tem dias) e a JANELA da visita de
 * onde ele veio. O console só chama de "recorrente" quando essa janela passa de 24 horas (dono 11/12):
 * o cadastro pelo interfone com validade "hoje" grava o dia de hoje em `dias_semana` só para a
 * liberação sobreviver à saída até 23:59 (interfone-cadastro.service.ts, janelaDaValidade).
 * Campos extras, aditivos: quem não os lê não muda nada.
 */
export function origemDiasSemana(regs: readonly RegistroComDias[]): {
  dias_semana: string | null;
  dias_semana_inicio: string | null;
  dias_semana_termino: string | null;
} {
  const r = regs.find((x) => x?.dias_semana && String(x.dias_semana).trim());
  if (!r) return { dias_semana: null, dias_semana_inicio: null, dias_semana_termino: null };
  return {
    dias_semana: r.dias_semana as string,
    // Sem início, a janela conta do cadastro (ehJanelaRecorrente, dono 11/12: recorrente = > 24 h).
    dias_semana_inicio: iso(r.data_hora_inicio ?? r.created_at),
    dias_semana_termino: iso(r.data_hora_termino),
  };
}
