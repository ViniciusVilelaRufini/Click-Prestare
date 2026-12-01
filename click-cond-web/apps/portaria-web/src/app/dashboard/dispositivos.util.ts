import { diaMesSaoPaulo, diaSaoPaulo, horaSaoPaulo } from '../core/sao-paulo-time';
import { duracaoCurta } from './portaria-agora.util';
import type { EstadoDispositivo, ResumoDispositivos } from './dashboard.service';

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
