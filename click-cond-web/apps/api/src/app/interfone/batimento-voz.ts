import type { EstadoCompartilhado } from '../common/estado-compartilhado';

/**
 * Central de voz monitorada (01/12). O serviço de voz (Asterisk + ARI) manda um batimento por minuto
 * para `POST interno/interfone/voz/batimento`; além da métrica EMF, a última vez fica no
 * EstadoCompartilhado (tabela `estado_compartilhado`, a mesma entre as instâncias da API). O painel
 * "Dispositivos" do console lê daqui.
 *
 * A central é uma só para todos os condomínios (voz.prestarecondominios.com.br): a chave é global.
 */

export const CHAVE_BATIMENTO_VOZ = 'voz:batimento';

/** Sem batimento há mais que isto = "sem sinal" (o voz manda a cada 60 s; folga de um batimento perdido). */
export const SEM_SINAL_VOZ_MS = 2 * 60_000;

/** A linha vive uma semana: depois de muito tempo parado o painel ainda mostra "sem sinal há X". */
const TTL_BATIMENTO_MS = 7 * 24 * 60 * 60_000;

export type EstadoCentralVoz = 'ok' | 'sem_sinal' | 'desconhecido';

export interface CentralVoz {
  estado: EstadoCentralVoz;
  /** Último batimento recebido (ISO); null = nunca chegou (ou o estado não pôde ser lido). */
  ultimoEm: string | null;
}

export function estadoCentralVoz(ultimoMs: number | null | undefined, agora: number): CentralVoz {
  if (ultimoMs == null || !Number.isFinite(ultimoMs)) return { estado: 'desconhecido', ultimoEm: null };
  return {
    estado: agora - ultimoMs > SEM_SINAL_VOZ_MS ? 'sem_sinal' : 'ok',
    ultimoEm: new Date(ultimoMs).toISOString(),
  };
}

export function registrarBatimentoVoz(estado: Pick<EstadoCompartilhado, 'definir'>, agora: number): Promise<void> {
  return estado.definir(CHAVE_BATIMENTO_VOZ, { em: agora }, TTL_BATIMENTO_MS);
}

/** Nunca lança: estado ausente ou fora do ar = desconhecido. */
export async function lerEstadoCentralVoz(
  estado: Pick<EstadoCompartilhado, 'obter'> | undefined | null,
  agora: number,
): Promise<CentralVoz> {
  if (!estado) return estadoCentralVoz(null, agora);
  try {
    const e = await estado.obter<{ em: number }>(CHAVE_BATIMENTO_VOZ);
    return estadoCentralVoz(e ? Number(e.valor?.em) : null, agora);
  } catch {
    return estadoCentralVoz(null, agora);
  }
}
