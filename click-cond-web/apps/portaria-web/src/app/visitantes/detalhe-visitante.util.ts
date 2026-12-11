import { VisitanteTimelineEntry } from './visitantes.service';

/** O que o operador clicou no detalhe do visitante e quer ver em sub-tela. */
export type DetalheFoco =
  | { tipo: 'entradas' }
  | { tipo: 'saidas' }
  | { tipo: 'recusas' }
  | { tipo: 'permanencia' }
  | { tipo: 'metodo' }
  | { tipo: 'apartamento'; idApartamento: number }
  | { tipo: 'unidade' }
  | { tipo: 'autorizacao' }
  | { tipo: 'janela' };

export interface ParPermanencia {
  entrada: VisitanteTimelineEntry;
  saida: VisitanteTimelineEntry | null;
  duracaoMs: number | null;
}

const ms = (e: VisitanteTimelineEntry): number => new Date(e.timestamp).getTime();

function maisRecentePrimeiro(t: VisitanteTimelineEntry[]): VisitanteTimelineEntry[] {
  return [...t].sort((a, b) => ms(b) - ms(a));
}

export function eventosDoTipo(
  t: VisitanteTimelineEntry[],
  ev: 'entrada' | 'saida' | 'negado',
): VisitanteTimelineEntry[] {
  return maisRecentePrimeiro(t.filter((e) => e.evento === ev));
}

export function eventosDaUnidade(
  t: VisitanteTimelineEntry[],
  idApartamento: number,
): VisitanteTimelineEntry[] {
  return maisRecentePrimeiro(t.filter((e) => e.idApartamento === idApartamento));
}

/** Pareia cada entrada com a saída seguinte; entrada sem saída fica em aberto. */
export function parearPermanencias(t: VisitanteTimelineEntry[]): ParPermanencia[] {
  const ordenados = [...t].sort((a, b) => ms(a) - ms(b));
  const pares: ParPermanencia[] = [];
  let aberto: ParPermanencia | null = null;
  for (const e of ordenados) {
    if (e.evento === 'entrada') {
      aberto = { entrada: e, saida: null, duracaoMs: null };
      pares.push(aberto);
    } else if (e.evento === 'saida' && aberto) {
      aberto.saida = e;
      aberto.duracaoMs = ms(e) - ms(aberto.entrada);
      aberto = null;
    }
  }
  return pares.reverse();
}

/** Entradas e saídas separadas por método (negados ficam de fora). */
export function resumoMetodo(t: VisitanteTimelineEntry[]): {
  facial: VisitanteTimelineEntry[];
  pin: VisitanteTimelineEntry[];
} {
  const passagens = maisRecentePrimeiro(t.filter((e) => e.evento !== 'negado'));
  return {
    facial: passagens.filter((e) => e.metodo === 'facial'),
    pin: passagens.filter((e) => e.metodo === 'pin'),
  };
}

export function tituloFoco(f: DetalheFoco): string {
  switch (f.tipo) {
    case 'entradas': return 'Entradas';
    case 'saidas': return 'Saídas';
    case 'recusas': return 'Recusas';
    case 'permanencia': return 'Permanência';
    case 'metodo': return 'Método de acesso';
    case 'apartamento': return 'Apartamento visitado';
    case 'unidade': return 'Unidade de destino';
    case 'autorizacao': return 'Autorizado por';
    case 'janela': return 'Janela de acesso';
  }
}

/** '—' sem duração; '45 min'; '1 h 30 min'; '2 h'. */
export function formatarDuracao(msTotal: number | null): string {
  if (msTotal === null) return '—';
  const min = Math.round(msTotal / 60_000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
