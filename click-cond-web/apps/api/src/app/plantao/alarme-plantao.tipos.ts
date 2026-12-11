/**
 * Contrato do alarme de plantão entre o núcleo (`AlarmePlantaoService`, frente A) e quem só o consome
 * (rotas do app e do console, frente B). As assinaturas são as do plano
 * `docs/superpowers/plans/2026-12-11-alarme-plantao-ciente.md`.
 *
 * As rotas recebem o núcleo pelo token `ALARMES_DO_PLANTAO`; o módulo liga o token à classe com
 * `useExisting: AlarmePlantaoService`.
 */

export type MotivoAlarme = 'alarme' | 'voz_fora' | 'emergencia' | 'teste';
export type EstadoAlarme = 'tocando' | 'ciente' | 'encerrado';

export interface AlarmeDetalhe {
  id: number;
  motivo: MotivoAlarme;
  titulo: string;
  corpo: string;
  condominio: string;
  /** ISO */
  criado_em: string;
  estado: EstadoAlarme;
  ciente_nome: string | null;
  encerrado_motivo: string | null;
  sou_alvo_agora: boolean;
  repeticoes: number;
}

export interface ToqueDoAlarme {
  id_user: number;
  nome: string | null;
  passo: number;
  canal: string;
  resultado: string;
  criado_em: string;
}

export interface AlarmeDoDia extends AlarmeDetalhe {
  toques: ToqueDoAlarme[];
}

export type MotivoNegado =
  | 'nao_existe'
  | 'proibido'
  | 'encerrado'
  | 'ja_ciente'
  | 'nao_e_a_vez'
  | 'teto'
  | 'nao_responsavel';

export type Negado = { ok: false; motivo: MotivoNegado; ciente_nome?: string | null };

/** O que as rotas usam do núcleo (subconjunto de `AlarmePlantaoService`). */
export interface AlarmesDoPlantao {
  detalhe(id: number, idUser: number): Promise<AlarmeDetalhe | Negado>;
  ciente(id: number, idUser: number): Promise<{ ok: true } | Negado>;
  naoPosso(id: number, idUser: number): Promise<{ ok: true } | Negado>;
  abertosDoUsuario(idUser: number, agora?: Date): Promise<AlarmeDetalhe[]>;
  teste(idUser: number, agora?: Date): Promise<{ ok: true; id: number } | Negado>;
  meuPlantao(idUser: number): Promise<{ responsavel: boolean; alarmes: boolean }>;
  doDia(idCondominio: number, agora?: Date): Promise<AlarmeDoDia[]>;
}

export const ALARMES_DO_PLANTAO = Symbol('ALARMES_DO_PLANTAO');

export function ehNegado(r: unknown): r is Negado {
  return !!r && typeof r === 'object' && (r as { ok?: unknown }).ok === false && 'motivo' in (r as object);
}

/** Estado do alarme de um responsável, visto pelo console (de `Users_Devices`). */
export type EstadoAlarmeResponsavel = 'pronto' | 'falta_permissao' | 'app_antigo' | 'sem_app';
