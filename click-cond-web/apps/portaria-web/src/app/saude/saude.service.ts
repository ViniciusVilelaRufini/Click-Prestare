import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export interface VarreduraSaude { ligada: boolean; ultimaVarreduraEm: string | null }

export type TipoItemSaude = 'foto_ruim' | 'foto_a_refazer' | 'rosto_erro' | 'rosto_pendente' | 'rosto_duplicado' | 'rosto_trocado' | 'aguardando_aceite' | 'sem_app'
  | 'agente_offline' | 'aparelho_offline' | 'relogio' | 'pin_erro' | 'encomenda_sem_aviso';

export interface AlvoSaude { tipo: string; id: number | null }
export interface ItemSaude {
  chave: string;
  tipo: TipoItemSaude;
  titulo: string;
  texto: string;
  desde?: string | null;
  alvo: AlvoSaude;
  ficha: string;
  acao: 'aplicar' | 'conversar';
}
export interface GrupoSaude { tipo: TipoItemSaude; titulo: string; total: number; itens: ItemSaude[]; naoVerificado?: boolean }
export interface PainelSaude {
  geradoEm: string;
  ultimaVarreduraEm: string | null;
  /** false: o síndico desligou a conferência noturna das fotos (Configurações). */
  varreduraLigada?: boolean;
  grupos: GrupoSaude[];
}
export interface ResumoGrupoSaude { tipo: TipoItemSaude; titulo: string; total: number; naoVerificado?: boolean }
/** Query opcional do painel: `busca` (2 a 60 letras) e/ou `tipo`, com paginação dentro do grupo. */
export interface ConsultaSaude { tipo?: TipoItemSaude; busca?: string; limite?: number; desde?: number }
export type RespostaResolver =
  | { acao: 'aplicada'; ok: boolean; texto: string; idExecucao: string }
  | { acao: 'chat'; idExecucao: string; rotulo: string };

/** API da "Saúde do condomínio" (condominios/:id/saude). */
@Injectable({ providedIn: 'root' })
export class SaudeService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private get condominio(): string {
    return `${API_BASE}/condominios/${this.auth.porteiroInfo()?.id_condominio}`;
  }

  private get base(): string {
    return `${this.condominio}/saude`;
  }

  /** Painel completo (grupos e itens; os 50 primeiros de cada grupo). */
  painel(): Observable<PainelSaude> {
    return this.http.get<PainelSaude>(this.base);
  }

  /** Painel filtrado: só o `tipo` pedido e/ou os itens que casam com a `busca`, paginados por `desde`/`limite`. */
  consultar(q: ConsultaSaude): Observable<PainelSaude> {
    let params = new HttpParams();
    if (q.tipo) params = params.set('tipo', q.tipo);
    if (q.busca) params = params.set('busca', q.busca);
    if (q.limite != null) params = params.set('limite', String(q.limite));
    if (q.desde != null) params = params.set('desde', String(q.desde));
    return this.http.get<PainelSaude>(this.base, { params });
  }

  /** Só os grupos com o total (card do Dashboard). */
  resumo(): Observable<ResumoGrupoSaude[]> {
    return this.http.get<ResumoGrupoSaude[]>(`${this.base}/resumo`);
  }

  /** Botão Resolver: o corpo é só a chave do item (a API relê o item). */
  resolver(item: Pick<ItemSaude, 'tipo' | 'alvo'>): Observable<RespostaResolver> {
    return this.http.post<RespostaResolver>(`${this.base}/resolver`, {
      tipo: item.tipo,
      alvo_tipo: item.alvo.tipo,
      alvo_id: item.alvo.id ?? null,
    });
  }

  /** Resolver que vira conversa: a execução do painel abre (ou entra) no "Pedir ajuda" com o diagnóstico pronto. */
  abrirConversaDiagnostico(idExecucao: string): Observable<{ id_conversa: number }> {
    return this.http.post<{ id_conversa: number }>(`${this.condominio}/suporte/conversas/diagnostico`, { idExecucao });
  }

  /** Interruptor da conferência noturna das fotos (R16) e a última passada. */
  lerVarredura(): Observable<VarreduraSaude> {
    return this.http.get<VarreduraSaude>(`${this.base}/varredura`);
  }

  /** Só o síndico (a API devolve 403 ao porteiro). */
  definirVarredura(ligada: boolean): Observable<{ ligada: boolean }> {
    return this.http.patch<{ ligada: boolean }>(`${this.base}/varredura`, { ligada });
  }
}
