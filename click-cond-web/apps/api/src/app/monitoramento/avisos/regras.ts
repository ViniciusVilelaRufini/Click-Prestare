import { diaSemanaBrasilia, horaMinutoBrasilia } from '../../common/hora-brasilia.util';

export type TipoAviso = 'area_fechada' | 'parado' | 'sem_imagem' | 'carona';

/** Quem está saindo quando a área fecha não é aviso. */
export const TOLERANCIA_FECHAMENTO_MIN = 15;
const DIA_MIN = 24 * 60;
/** A grade das áreas começa na segunda. */
const INDICE_DIA = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

const minutos = (h: string): number => {
  const [a, b] = h.split(':').map(Number);
  return a * 60 + b;
};
const HORA = /^\d{1,2}:\d{2}$/;

/** Blocos de cada dia em minutos; o que vira a noite passa de 1440. */
function lerGrade(horarios: string | null): [number, number][][] {
  try {
    const dias = JSON.parse(horarios || '[]');
    if (!Array.isArray(dias)) return [];
    return Array.from({ length: 7 }, (_, i) =>
      (Array.isArray(dias[i]?.horarios) ? dias[i].horarios : [])
        .filter((b: any) => HORA.test(b?.horarioDe) && HORA.test(b?.horarioAte))
        .map((b: any): [number, number] => {
          const [de, ate] = [minutos(b.horarioDe), minutos(b.horarioAte)];
          return [de, ate <= de ? ate + DIA_MIN : ate];
        }),
    );
  } catch {
    return [];
  }
}

/**
 * A área está fechada agora, e desde que horas (null = fechou há mais de um dia). Aberta, na tolerância ou sem
 * horário cadastrado (não dá para saber): null.
 */
export function areaFechada(horarios: string | null, agora: Date): { desde: string | null } | null {
  const grade = lerGrade(horarios);
  if (!grade.some((d) => d.length)) return null;
  const hoje = INDICE_DIA.indexOf(diaSemanaBrasilia(agora));
  const m = minutos(horaMinutoBrasilia(agora));
  const blocos = [...grade[hoje], ...grade[(hoje + 6) % 7].map(([de, ate]) => [de - DIA_MIN, ate - DIA_MIN])];
  if (blocos.some(([de, ate]) => m >= de && m < ate + TOLERANCIA_FECHAMENTO_MIN)) return null;
  const fechou = Math.max(...blocos.map(([, ate]) => ate).filter((ate) => ate <= m));
  if (!Number.isFinite(fechou)) return { desde: null };
  const f = (fechou + DIA_MIN) % DIA_MIN;
  return { desde: `${String(Math.floor(f / 60)).padStart(2, '0')}:${String(f % 60).padStart(2, '0')}` };
}

/** Horário de Brasília dentro da faixa. Início igual ao fim = o dia todo; fim menor que o início atravessa a noite. */
export function dentroDaFaixa(de: string, ate: string, agora: Date): boolean {
  const [a, b, m] = [minutos(de), minutos(ate), minutos(horaMinutoBrasilia(agora))];
  return a === b || (a < b ? m >= a && m < b : m >= a || m < b);
}

export interface DadosDoTexto {
  area?: string;
  desde?: string | null;
  segundos?: number;
  pessoas?: number;
  liberados?: number;
}

export function textoDoAviso(tipo: TipoAviso, d: DadosDoTexto): string {
  if (tipo === 'area_fechada') return `Pessoa em ${d.area} (${d.desde ? `fechada desde ${d.desde}` : 'fechada agora'})`;
  if (tipo === 'parado') {
    const s = d.segundos ?? 0;
    return `Alguém parado há ${s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`}`;
  }
  if (tipo === 'carona') {
    return `Possível carona: ${d.pessoas} pessoas passaram, ${d.liberados === 1 ? '1 acesso liberado' : `${d.liberados} acessos liberados`}`;
  }
  return 'Câmera sem imagem';
}
