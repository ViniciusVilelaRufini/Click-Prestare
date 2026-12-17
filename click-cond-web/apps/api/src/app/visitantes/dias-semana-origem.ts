import { diaSemanaBrasilia, hojeBrasilia } from '../common/hora-brasilia.util';
import { ehJanelaRecorrente } from '../common/visita-passagem.util';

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

/**
 * Dias que a "Nova visita" herda quando o cliente não manda `dias_semana` (painel Liberar do
 * dashboard, entrada com janela nova, cliente antigo): só os de uma visita RECORRENTE (janela > 24 h,
 * `ehJanelaRecorrente`), a mesma regra da gaveta do console (`ehVisitaRecorrente`). O dia gravado
 * numa visita de um dia só (interfone "hoje", visita até 23:59) não é recorrência — herdá-lo
 * prendia a visita do dia seguinte àquele dia (produção 17/12/2026, Pessoa 2000043).
 */
export function diasHerdaveis(origem: RegistroComDias | null | undefined): string | null {
  if (!origem?.dias_semana || !String(origem.dias_semana).trim()) return null;
  return ehJanelaRecorrente(origem) ? String(origem.dias_semana) : null;
}

/**
 * Defesa da "Nova visita": janela de um dia só (até 24 h) que começa HOJE em Brasília com
 * `dias_semana` que não inclui o dia de hoje nunca valeria — o facial não envia o rosto e a visita
 * nasce morta. Devolve `null` (todos os dias) e `descartados` com os dias recebidos, para o log.
 * Sem término (o padrão vira recorrência de 1 ano), janela de vários dias ou início em outro dia:
 * os dias ficam como vieram.
 */
export function diasDaVisitaDeHoje(
  dias: string | null,
  inicio: Date,
  termino: Date | null,
  agora: Date = new Date(),
): { dias: string | null; descartados: string | null } {
  if (!dias || !termino) return { dias, descartados: null };
  if (ehJanelaRecorrente({ data_hora_inicio: inicio, data_hora_termino: termino })) return { dias, descartados: null };
  if (hojeBrasilia(inicio).getTime() !== hojeBrasilia(agora).getTime()) return { dias, descartados: null };
  const lista = dias.split(',').map((d) => d.trim().toLowerCase());
  if (lista.includes(diaSemanaBrasilia(agora))) return { dias, descartados: null };
  return { dias: null, descartados: dias };
}
