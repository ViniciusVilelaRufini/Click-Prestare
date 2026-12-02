import { diaMesSaoPaulo, diaSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { duracaoCurta } from './portaria-agora.util';
import type { CentralVoz, DispositivoPainel, DispositivosDashboard, EstadoDispositivo, ResumoDispositivos } from './dashboard.service';

/** Cartão "Dispositivos" (01/12): vermelho com algum offline (ou nenhum online), âmbar com algum sem sinal. */
export function tomDoResumo(r: ResumoDispositivos): 'danger' | 'warn' | null {
  if (!r.total) return null;
  if (r.offline > 0 || r.online === 0) return 'danger';
  if (r.semSinal > 0) return 'warn';
  return null;
}

/** Selo de baixo do cartão. */
export function seloDoResumo(r: ResumoDispositivos): { texto: string; tom: 'ok' | 'warn' | 'danger' | null } {
  if (!r.total) return { texto: 'nenhum cadastrado', tom: null };
  if (r.online === r.total) return { texto: 'todos online', tom: 'ok' };
  const partes: string[] = [];
  if (r.offline) partes.push(`${r.offline} offline`);
  if (r.semSinal) partes.push(`${r.semSinal} sem sinal`);
  return { texto: partes.join(' · '), tom: tomDoResumo(r) };
}

const ROTULO_ESTADO: Record<EstadoDispositivo, string> = {
  online: 'Online',
  offline: 'Offline',
  sem_sinal: 'Sem sinal',
  desativado: 'Desativado',
};

export function rotuloEstado(e: EstadoDispositivo): string {
  return ROTULO_ESTADO[e] ?? e;
}

export function rotuloEvento(evento: string): string {
  switch (evento) {
    case 'entrada': return 'Entrada';
    case 'saida': return 'Saída';
    case 'negado': return 'Negado';
    case 'bloqueado': return 'Bloqueado';
    case 'acionado_auto':
    case 'acionado_manual': return 'Portão acionado';
    default: return evento;
  }
}

/** "14:57 · há 3 min" (hoje) ou "30/11 09:00 · há 1 d 6 h", sempre em Brasília. */
export function quandoComHaQuanto(iso: string | null | undefined, agora: Date): string {
  if (!iso) return 'nunca';
  const hora = horaSaoPaulo(iso);
  if (!hora) return 'nunca';
  const quando = diaSaoPaulo(iso) === diaSaoPaulo(agora) ? hora : `${diaMesSaoPaulo(iso)} ${hora}`;
  const dur = duracaoCurta(agora.getTime() - new Date(iso).getTime());
  return `${quando} · ${dur === 'agora' ? 'agora' : 'há ' + dur}`;
}

export type Tom = 'ok' | 'warn' | 'danger';

/** "há 3 min", "agora" ou "nunca" — só o relativo (o painel atualiza com o relógio). */
export function haQuanto(iso: string | null | undefined, agora: Date): string {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (!Number.isFinite(t)) return 'nunca';
  const dur = duracaoCurta(agora.getTime() - t);
  return dur === 'agora' ? 'agora' : `há ${dur}`;
}

/** Tom de um grupo de aparelhos (só os ativos): a mesma regra do cartão. */
export function tomDoGrupo(lista: Pick<DispositivoPainel, 'estado'>[]): Tom | null {
  const ativos = lista.filter((d) => d.estado !== 'desativado');
  if (!ativos.length) return null;
  const online = ativos.filter((d) => d.estado === 'online').length;
  if (online === 0 || ativos.some((d) => d.estado === 'offline')) return 'danger';
  if (ativos.some((d) => d.estado === 'sem_sinal')) return 'warn';
  return 'ok';
}

export interface BlocoResumo {
  chave: 'faciais' | 'antenas' | 'interfone';
  rotulo: string;
  valor: number;
  total: number;
  tom: Tom | null;
}

/** Os 3 indicadores do topo do painel: faciais online, antenas online e interfone conectado. */
export function blocosDoResumo(d: Pick<DispositivosDashboard, 'faciais' | 'antenas' | 'interfone'>): BlocoResumo[] {
  const grupo = (chave: 'faciais' | 'antenas', rotulo: string, lista: DispositivoPainel[]): BlocoResumo => {
    const ativos = lista.filter((x) => x.estado !== 'desativado');
    return { chave, rotulo, valor: ativos.filter((x) => x.estado === 'online').length, total: ativos.length, tom: tomDoGrupo(lista) };
  };
  const sip = d.interfone?.moduloAtivo ? d.interfone.faciais : [];
  const conectados = sip.filter((f) => f.conectado).length;
  return [
    grupo('faciais', 'Faciais online', d.faciais ?? []),
    grupo('antenas', 'Antenas online', d.antenas ?? []),
    {
      chave: 'interfone',
      rotulo: 'Interfone conectado',
      valor: conectados,
      total: sip.length,
      tom: !sip.length ? null : conectados === sip.length ? 'ok' : 'danger',
    },
  ];
}

/** Linha "Central de voz" da seção Serviços. Aceita a resposta antiga da API (`{ monitorada: false }`). */
export function centralDoPainel(c: CentralVoz | null | undefined, agora: Date): { rotulo: string; detalhe: string; tom: Tom | null } {
  if (c?.estado === 'ok') return { rotulo: 'Conectada', detalhe: `Último sinal ${haQuanto(c.ultimoEm, agora)}`, tom: 'ok' };
  if (c?.estado === 'sem_sinal') return { rotulo: 'Sem sinal', detalhe: `Sem sinal ${haQuanto(c.ultimoEm, agora)}`, tom: 'danger' };
  return { rotulo: 'Sem informação', detalhe: 'Nenhum sinal recebido da central', tom: null };
}

/** Iniciais do avatar (primeiro e último nome). */
export function iniciaisDe(nome: string | null | undefined): string {
  const partes = (nome ?? '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return '?';
  const a = partes[0][0];
  const b = partes.length > 1 ? partes[partes.length - 1][0] : '';
  return (a + b).toUpperCase();
}
