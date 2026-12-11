/**
 * Regras do alarme de plantão que acorda (com "Ciente"): tempos da cascata, tetos do anti-flood e
 * tipos que a rota do app (frente B) consome. Desenho: docs/superpowers/specs/2026-12-11-alarme-plantao-ciente-design.md.
 */

export type MotivoAlarme = 'alarme' | 'voz_fora' | 'emergencia' | 'teste';
export type EstadoAlarme = 'tocando' | 'ciente' | 'encerrado';

export interface AlarmeDetalhe {
  id: number;
  motivo: MotivoAlarme;
  titulo: string;
  corpo: string;
  condominio: string;
  criado_em: string; // ISO
  estado: EstadoAlarme;
  ciente_nome: string | null;
  encerrado_motivo: string | null;
  sou_alvo_agora: boolean;
  repeticoes: number;
}

export interface AlarmeDoDia extends AlarmeDetalhe {
  toques: Array<{ id_user: number; nome: string | null; passo: number; canal: string; resultado: string; criado_em: string }>;
}

export type Negado = {
  ok: false;
  motivo: 'nao_existe' | 'proibido' | 'encerrado' | 'ja_ciente' | 'nao_e_a_vez' | 'teto' | 'nao_responsavel';
  ciente_nome?: string | null;
};

/** Por pessoa, no passo individual: dois toques de 30 s no iPhone (o som de push vai até 30 s). */
export const PASSO_INDIVIDUAL_MS = 60_000;
/** Só iPhone: o som não se repete sozinho com o app fechado (o Android toca com FLAG_INSISTENT). */
export const RETOQUE_MS = 30_000;
/** Até 3 degraus individuais (desenho 24h, seção 9.5); depois, todos. */
export const MAX_PASSOS_INDIVIDUAIS = 3;
/** Todos tocam por 3 min; depois, `esgotado`. */
export const FASE_TODOS_MS = 3 * 60_000;
/** Laço com lock entre as réplicas. */
export const TICK_MS = 5_000;
export const PASSO_TODOS = 100;
/** Emergência esperando a chamada do responsável (a IA já está tocando como interfone). */
export const PASSO_ESPERA = -1;
/** Folga da espera da emergência além da janela de toque do condomínio. */
export const ESPERA_FOLGA_MS = 5_000;
/** Janela de toque padrão e limites (os mesmos de TOQUE_APTO_S do interfone: 15..60, padrão 30). */
export const TOQUE_APTO_S = { min: 15, max: 60, padrao: 30 } as const;

/** Mesma chave depois do Ciente: só registra, sem tocar (a mesma janela de hoje). */
export const JANELA_POS_CIENTE_MS = 10 * 60_000;
/** Mesma chave depois de `esgotado` (com toque de alarme): só registra. */
export const JANELA_POS_ESGOTADO_MS = 30 * 60_000;
/** Mesma chave depois de um aviso só pelo caminho antigo (todos com app antigo): a janela de hoje. */
export const JANELA_LEGADO_MS = 10 * 60_000;
/** Por condomínio: no máximo 2 alarmes tocando; do 3º em diante o fato é anexado ao mais antigo. */
export const MAX_TOCANDO_POR_CONDOMINIO = 2;
/** Por condomínio: no máximo 6 cascatas por hora; acima disso, só o caminho antigo. */
export const MAX_CASCATAS_POR_HORA = 6;
/** Por pessoa: no máximo 1 toque a cada 20 s, somando todos os alarmes. */
export const TOQUE_MIN_INTERVALO_PESSOA_MS = 20_000;
/** Por pessoa: no máximo 20 toques por hora. */
export const MAX_TOQUES_PESSOA_HORA = 20;
/** "Testar alarme": no máximo 3 por hora por pessoa. */
export const MAX_TESTES_POR_HORA = 3;
/** Critical Alerts no iPhone: só depois do aval da Apple (entitlement). */
export const ALARME_CRITICO_LIBERADO = false;
/** Itens por rodada do laço. */
export const LIMITE_POR_RODADA = 50;

/** Quanto a emergência espera a chamada do responsável: a janela de toque do condomínio + 5 s. */
export function esperaEmergenciaMs(toqueAptoS: number | null | undefined): number {
  const n = Number(toqueAptoS);
  const s = Number.isFinite(n) && n > 0 ? Math.min(TOQUE_APTO_S.max, Math.max(TOQUE_APTO_S.min, Math.round(n))) : TOQUE_APTO_S.padrao;
  return s * 1000 + ESPERA_FOLGA_MS;
}

/** Depois do passo individual `k`: o próximo da fila (até o 3º) ou todos. */
export function proximoPasso(k: number, tamanhoFila: number): number {
  const prox = k + 1;
  return prox < tamanhoFila && prox < MAX_PASSOS_INDIVIDUAIS ? prox : PASSO_TODOS;
}

export function ehPassoIndividual(passo: number): boolean {
  return passo >= 0 && passo < PASSO_TODOS;
}

/** Quanto dura o passo (a partir de `passo_iniciado_em`). */
export function duracaoDoPasso(passo: number, esperaMs: number): number {
  if (passo === PASSO_TODOS) return FASE_TODOS_MS;
  if (passo === PASSO_ESPERA) return esperaMs;
  return PASSO_INDIVIDUAL_MS;
}

/** Quando o laço age de novo: o re-toque (30 s) ou o fim do passo, o que vier antes. */
export function proximoEm(passo: number, passoIniciadoMs: number, agoraMs: number, esperaMs: number): Date {
  const fim = passoIniciadoMs + duracaoDoPasso(passo, esperaMs);
  // Na espera da emergência o laço confere a chamada a cada tick.
  const intervalo = passo === PASSO_ESPERA ? TICK_MS : RETOQUE_MS;
  return new Date(Math.min(fim, agoraMs + intervalo));
}

export function lerFila(texto: string | null | undefined): number[] {
  try {
    const v = JSON.parse(String(texto ?? '[]'));
    return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}
