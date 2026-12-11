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
/** Mesma chave depois de `esgotado`: só registra (segura só a cascata; o app antigo segue a janela de hoje). */
export const JANELA_POS_ESGOTADO_MS = 10 * 60_000;
/** Aviso comum a quem tem app antigo: a janela de hoje (JANELA_PADRAO_PLANTAO_MS), nem mais nem menos. */
export const JANELA_LEGADO_MS = 10 * 60_000;
/**
 * Por condomínio: no máximo 6 cascatas por hora; acima disso, só o caminho antigo. Emergência, pânico e
 * porta violada são isentos (um pânico nunca fica mudo por anti-flood).
 */
export const MAX_CASCATAS_POR_HORA = 6;
/** Por pessoa: re-toques no máximo 1 a cada 20 s, somando todos os alarmes (o toque de entrada sempre sai). */
export const TOQUE_MIN_INTERVALO_PESSOA_MS = 20_000;
/** Por pessoa: no máximo 20 toques de ENTRADA por hora; acima, a pessoa recebe o push comum + e-mail. */
export const MAX_TOQUES_PESSOA_HORA = 20;
/** Emergência com chamada na IA sem rodada de responsável: espera curta antes do "todos". */
export const ESPERA_CURTA_MS = 10_000;
/** Limite suave da emergência (o mesmo do chamar_responsavel): acima, só quem não desligou o interfone. */
export const LIMITE_EMERGENCIA = { chamadas: 3, janelaMs: 10 * 60_000 } as const;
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

/** Fora do teto de cascatas por hora: emergência, pânico e porta violada. */
export function isentoDoTetoPorHora(motivo: string, chave: string): boolean {
  return motivo === 'emergencia' || chave.startsWith('alarme:panico:') || chave.startsWith('alarme:porta_violada:');
}

/**
 * Chave do fato de um alerta do Guarita (o mesmo tipo no mesmo aparelho): cada repetição grava outro
 * Guarita_Alertas, mas é o mesmo alarme. O visto do console em QUALQUER alerta do fato o resolve.
 */
export function chaveDoAlertaGuarita(tipo: string, idDevice: number): string {
  return `alarme:${tipo}:device:${idDevice}`;
}

/** W1: rodada de emergência começada sem toque saído segura a espera só por este tempo (o push.tocar termina). */
export const ESPERA_TOQUE_RODADA_MS = 5_000;
/** W1: sem rodada de emergência começada até este tempo depois do alerta da IA, o alarme entra no "todos". */
export const SAIR_DA_ESPERA_MS = 1_500;

/**
 * W1: a rodada do responsável de EMERGÊNCIA na chamada (chamar_responsavel):
 *  - `tocando`: começou dentro da janela e já tocou alguém (tocou_ids não vazio);
 *  - `comecando`: começou há menos de 5 s e ainda não tocou ninguém (o push.tocar está saindo);
 *  - `muda`: começou há 5 s ou mais e não tocou ninguém (Firebase/APNs recusaram);
 *  - `nenhuma`: sem rodada de emergência, ou a rodada já passou da janela.
 */
export type RodadaEmergencia = 'tocando' | 'comecando' | 'muda' | 'nenhuma';
export function rodadaDaEmergencia(
  c: { ia_responsavel_motivo?: string | null; ia_chamando_em?: Date | string | null; tocou_ids?: string | null } | null | undefined,
  agoraMs: number,
  janelaMs: number,
): RodadaEmergencia {
  if (!c || c.ia_responsavel_motivo !== 'emergencia' || !c.ia_chamando_em) return 'nenhuma';
  const desde = agoraMs - new Date(c.ia_chamando_em).getTime();
  if (desde >= janelaMs) return 'nenhuma';
  if (lerFila(c.tocou_ids).length > 0) return 'tocando';
  return desde < ESPERA_TOQUE_RODADA_MS ? 'comecando' : 'muda';
}
