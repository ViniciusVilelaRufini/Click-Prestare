import type { Pessoa } from '../visitantes/visitantes.service';
import { normalizar } from './movimento-expandido.util';

/** Painel expandido "Na portaria agora": quem está dentro, há quanto tempo e quem passou do horário. */

export type TipoNaPortaria = 'visitante' | 'prestador';

export interface LinhaNaPortaria {
  pessoa: Pessoa;
  tipo: TipoNaPortaria;
  unidade: string;
  idApartamento: number | null;
  entrouEm: string | null;
  dentroMs: number;
  /** Fim do horário liberado (null: sem horário). */
  validadeAte: string | null;
  atrasado: boolean;
  atrasoMs: number;
}

/** "agora", "25 min", "1 h 20 min", "3 h", "1 d 2 h". */
export function duracaoCurta(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const horas = Math.floor(min / 60);
  if (horas >= 24) {
    const d = Math.floor(horas / 24);
    const hr = horas % 24;
    return hr ? `${d} d ${hr} h` : `${d} d`;
  }
  const resto = min % 60;
  return resto ? `${horas} h ${resto} min` : `${horas} h`;
}

/**
 * Quem está dentro (noLocal), com a unidade de destino (a da visita em andamento), o tempo dentro e a
 * validade. Atrasado = passou do fim do horário liberado. Atrasados primeiro (o mais atrasado no topo);
 * depois quem entrou primeiro (`antigos`, o painel) ou quem entrou por último (`recentes`, a gaveta "Dar baixa").
 */
export function linhasNaPortaria(
  pessoas: Pessoa[],
  agoraMs: number,
  ordem: 'antigos' | 'recentes' = 'antigos',
): LinhaNaPortaria[] {
  const linhas = pessoas
    .filter((p) => p.noLocal)
    .map((p): LinhaNaPortaria => {
      const apto = (p.apartamentosVisitados ?? []).find((a) => a.noLocal);
      const entrouEm = apto?.data_entrada ?? p.data_entrada ?? p.ultEntrada ?? null;
      const entrouMs = entrouEm ? Date.parse(entrouEm) : NaN;
      const fimMs = p.data_hora_termino ? Date.parse(p.data_hora_termino) : NaN;
      const atrasado = Number.isFinite(fimMs) && fimMs < agoraMs;
      return {
        pessoa: p,
        tipo: p.is_prestador === 1 ? 'prestador' : 'visitante',
        unidade: apto?.label ?? p.apartamentoAtual ?? '',
        idApartamento: apto?.id ?? p.id_apartamento ?? null,
        entrouEm,
        dentroMs: Number.isFinite(entrouMs) ? Math.max(0, agoraMs - entrouMs) : 0,
        validadeAte: p.data_hora_termino ?? null,
        atrasado,
        atrasoMs: atrasado ? agoraMs - fimMs : 0,
      };
    });
  return linhas.sort((a, b) => {
    if (a.atrasado !== b.atrasado) return a.atrasado ? -1 : 1;
    if (a.atrasado) return b.atrasoMs - a.atrasoMs;
    return ordem === 'recentes' ? a.dentroMs - b.dentroMs : b.dentroMs - a.dentroMs;
  });
}

export interface FiltroNaPortaria {
  busca: string;
  tipo: 'todos' | TipoNaPortaria;
  unidade: string;
  soAtrasados: boolean;
  /** Visitas que o servidor achou para a busca (documento completo; a lista traz o CPF mascarado). */
  idsDoServidor?: ReadonlySet<number>;
}

export function filtrarNaPortaria(linhas: LinhaNaPortaria[], f: FiltroNaPortaria): LinhaNaPortaria[] {
  const busca = normalizar(f.busca);
  const digitos = f.busca.replace(/\D/g, '');
  return linhas.filter((l) => {
    if (f.tipo !== 'todos' && l.tipo !== f.tipo) return false;
    if (f.unidade && l.unidade !== f.unidade) return false;
    if (f.soAtrasados && !l.atrasado) return false;
    if (!busca) return true;
    const doc = (l.pessoa.doc_identificacao ?? '').replace(/\D/g, '');
    return (
      (l.pessoa.id != null && !!f.idsDoServidor?.has(l.pessoa.id)) ||
      normalizar(l.pessoa.nome).includes(busca) ||
      normalizar(l.unidade).includes(busca) ||
      (digitos.length >= 3 && doc.includes(digitos))
    );
  });
}

/** A pessoa dentro no formato de evento "Visitante"/"Prestador": abre a mesma ficha do dashboard. */
export function pessoaParaFicha(l: LinhaNaPortaria): any {
  const p = l.pessoa;
  const tipo = l.tipo === 'prestador' ? 'Prestador' : 'Visitante';
  return {
    tipo,
    descricao: l.unidade ? `${p.nome} está no local — ${l.unidade}` : `${p.nome} está no local`,
    quando: l.entrouEm ?? new Date().toISOString(),
    direcao: 'entrada',
    detalhes: {
      id: p.id,
      ...(p.id != null ? { idVisita: p.id } : {}),
      nome: p.nome,
      documento: p.doc_identificacao || 'Não informado',
      blocoApto: l.unidade || 'Não informado',
      tipoPessoa: l.tipo,
      categoria: l.tipo,
      dataEntrada: l.entrouEm ?? undefined,
      status: 'No local',
      fotoPessoa: p.foto_pessoa || undefined,
    },
  };
}
