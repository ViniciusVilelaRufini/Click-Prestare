import { formatarDataHoraBrasilia, horaMinutoBrasilia } from '../common/hora-brasilia.util';
import { HORA_MS, chegadaPorDia, dataBrasilia, diaSemanaPlural, diaSemanaSingular, minutoDoDia } from './calendario';

export type TipoAvisoPorteiro = 'nao_saiu' | 'fora_do_habito' | 'negadas';

export interface AvisoPorteiro {
  /** Muda quando o fato muda (outra entrada, outro dia): o "Visto" de ontem não esconde o de hoje. */
  chave: string;
  tipo: TipoAvisoPorteiro;
  titulo: string;
  texto: string;
  desde: string;
  /** Visita para abrir a ficha, quando há. */
  idVisita: number | null;
  prestador: boolean;
}

export const TOLERANCIA_SAIDA_MS = 30 * 60 * 1000;
export const PRESTADOR_DENTRO_MS = 12 * HORA_MS;
export const JANELA_NEGADAS_MS = 15 * 60 * 1000;
export const MIN_NEGADAS = 5;
const MIN_DIAS_HISTORICO = 5;
const FOLGA_HORARIO_MIN = 3 * 60;

export interface VisitaAberta {
  id: number;
  nome: string;
  unidade: string;
  prestador: boolean;
  /** Última entrada conhecida (a da visita ou a do facial, a que for mais nova). */
  entrada: Date;
  termino: Date | null;
}

export function avisoNaoSaiu(v: VisitaAberta, agora: Date): AvisoPorteiro | null {
  const venceu = !!v.termino && agora.getTime() - v.termino.getTime() > TOLERANCIA_SAIDA_MS;
  const muitoTempo = v.prestador && agora.getTime() - v.entrada.getTime() > PRESTADOR_DENTRO_MS;
  if (!venceu && !muitoTempo) return null;
  const motivo = venceu ? `a autorização terminou em ${formatarDataHoraBrasilia(v.termino)}` : 'está há mais de 12 horas';
  return {
    chave: `nao_saiu:${v.id}:${v.entrada.getTime()}`,
    tipo: 'nao_saiu',
    titulo: `${v.nome} está sem saída registrada`,
    texto: `${v.prestador ? 'Prestador' : 'Visitante'}${v.unidade ? ` de ${v.unidade}` : ''}. Entrou em ${formatarDataHoraBrasilia(v.entrada)} e ${motivo}.`,
    desde: v.entrada.toISOString(),
    idVisita: v.id,
    prestador: v.prestador,
  };
}

/** Prestador que entrou hoje num dia da semana em que nunca veio, ou 3 h fora da faixa de horário. */
export function avisoForaDoHabito(
  p: { chave: string; nome: string; idVisita: number | null; chegadas: Date[] },
  agora: Date,
): AvisoPorteiro | null {
  const dias = chegadaPorDia(p.chegadas.map((quando) => ({ quando }))).map((d) => d.quando);
  const hoje = dataBrasilia(agora);
  const deHoje = dias.find((d) => dataBrasilia(d) === hoje);
  const antes = dias.filter((d) => dataBrasilia(d) !== hoje);
  if (!deHoje || antes.length < MIN_DIAS_HISTORICO) return null;

  const habituais = [...new Set(antes.map(diaSemanaPlural))];
  const minutos = antes.map(minutoDoDia);
  const [de, ate] = [Math.min(...minutos), Math.max(...minutos)];
  const m = minutoDoDia(deHoje);
  const hora = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  let motivo: string;
  if (!habituais.includes(diaSemanaPlural(deHoje))) motivo = `Hoje é ${diaSemanaSingular(deHoje)} e costuma vir ${habituais.join(', ')}.`;
  else if (m < de - FOLGA_HORARIO_MIN || m > ate + FOLGA_HORARIO_MIN) {
    motivo = de === ate ? `Costuma chegar às ${hora(de)}.` : `Costuma chegar entre ${hora(de)} e ${hora(ate)}.`;
  } else return null;
  return {
    chave: `fora_do_habito:${p.chave}:${hoje.replace(/\//g, '-')}`,
    tipo: 'fora_do_habito',
    titulo: `${p.nome} veio fora do habitual`,
    texto: `Entrou às ${horaMinutoBrasilia(deHoje)}. ${motivo}`,
    desde: deHoje.toISOString(),
    idVisita: p.idVisita,
    prestador: true,
  };
}

/** `negadas` já sem as anteriores ao "Visto". */
export function avisoNegadas(idDevice: number, nome: string, negadas: Date[]): AvisoPorteiro | null {
  if (negadas.length < MIN_NEGADAS) return null;
  const t = negadas.map((d) => d.getTime());
  return {
    chave: `negadas:${idDevice}`,
    tipo: 'negadas',
    titulo: `Muitas tentativas negadas em ${nome}`,
    texto: `${negadas.length} acessos negados nos últimos 15 minutos. O último foi às ${horaMinutoBrasilia(new Date(Math.max(...t)))}.`,
    desde: new Date(Math.min(...t)).toISOString(),
    idVisita: null,
    prestador: false,
  };
}
