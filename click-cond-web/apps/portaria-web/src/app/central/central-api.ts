import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Router } from '@angular/router';
import { MonoTypeOperatorFunction, Observable, catchError, throwError } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import type { DadosEntrada } from '../interfone/interfone.api';
import { CentralAuthService } from './central-auth.service';

export type { DadosEntrada } from '../interfone/interfone.api';

/**
 * Rotas da Central (operadores da Prestare que atendem vários condomínios). Contrato das Tasks 6–8 da
 * portaria autônoma (`/api/central/...`). Toda chamada leva o `central_token` — nunca o do porteiro.
 */

export type TipoChamadaCentral = 'facial_unidade' | 'facial_portaria' | 'unidade_portaria' | 'portaria_unidade';

/** Evento `interfone:chamada` na sala da central e item de `GET central/fila`. */
export interface ChamadaCentral {
  id: number;
  tipo: TipoChamadaCentral | string;
  unidade: string;
  motivo: string | null;
  morador_nome: string | null;
  foto_url: string | null;
  id_condominio: number;
  condominio: string;
  portao: string | null;
  /** ISO 8601. */
  criada_em: string;
}

/**
 * Evento `interfone:ia` na sala da central: a chamada entrou na portaria virtual (a `/central` só acompanha;
 * nesta entrega o operador não assume). O fim chega como `interfone:ia { id, fim: true, resumo }` (ia/fim) ou
 * como `interfone:fim { id }` (encerrada), o que vier primeiro.
 */
export interface ChamadaIa extends ChamadaCentral {
  /** ISO 8601: quando a IA assumiu a conversa. */
  ia_iniciada_em: string;
}

export type ClassificacaoIa = 'normal' | 'suspeita' | 'urgente';

/** Fala da conversa da portaria virtual (`t_s`: segundos desde o início da conversa). */
export interface FalaIa {
  papel: 'visitante' | 'ia' | 'sistema' | string;
  texto: string;
  t_s: number;
}

/** Métricas da conversa (cada valor pode faltar: null). */
export interface MetricasIa {
  duracao_s: number | null;
  latencia_ms?: { p50: number | null; p90: number | null; max: number | null } | null;
  custo_usd: number | null;
}

/** `GET central/chamadas/:id/transcricao` (acesso auditado na API). */
export interface TranscricaoIa {
  transcricao: FalaIa[];
  metricas: MetricasIa | null;
}

export type EstadoPedido = 'pendente' | 'autorizado' | 'negado' | 'expirado';
export type TipoPedido = 'visita' | 'entrega' | 'servico' | 'outro';

/** Pedido de autorização ao morador (Interfone_Pedidos). */
export interface PedidoResumo {
  id: number;
  estado: EstadoPedido;
  nome_falado: string;
  motivo: string | null;
  tipo: TipoPedido | string;
  mensagem: string | null;
  respondido_por_nome: string | null;
  respondido_em: string | null;
  portao_aberto: boolean;
  /**
   * Aparelhos que o push alcançou: `apps` com a tela do pedido, `antigos` só com o aviso "Atualize o app".
   * Null até o push sair.
   */
  alcance?: { apps: number; antigos: number } | null;
  /**
   * Portaria virtual (C16, 12/12): o documento dito confere com um convite de hoje — o servidor conferiu. O
   * selo é desenhado por este campo, nunca lido do texto do motivo (que o visitante dita).
   */
  esperado_hoje?: boolean;
}

/** Evento `interfone:pedido`: o pedido + a chamada e o condomínio. */
export interface EventoPedido extends PedidoResumo {
  id_chamada: number;
  id_condominio: number;
}

export interface EsperadoHoje {
  nome: string;
  horario: string | null;
  tipo: 'convite' | 'entrega' | string;
}

/** O que o operador vê ao atender (LGPD: o mínimo; nunca telefone, e-mail ou documento). */
export interface ContextoChamada {
  condominio: string;
  portao: string | null;
  unidade: string;
  moradores: string[];
  esperados_hoje: EsperadoHoje[];
  instrucao_entregas: string | null;
  pedido: PedidoResumo | null;
}

export interface CondominioCentral {
  id: number;
  nome: string;
  /** Para onde vai a portaria agora (agenda + salvaguarda). */
  destino: 'local' | 'central';
}

export interface UnidadeCentral {
  id: number;
  rotulo: string;
}

export interface ItemHistoricoCentral {
  id: number;
  tipo: string;
  inicio: string;
  estado: string;
  resultado: string | null;
  atendida_por_nome: string | null;
  foto_url: string | null;
  porta_aberta: boolean;
  porta_aberta_por_nome: string | null;
  unidade: string;
  id_apartamento: number | null;
  id_condominio: number;
  condominio: string;
  portao: string | null;
  /** A chamada passou pela portaria virtual (IA), com ou sem relatório. Ausente só na API antiga. */
  passou_pela_ia?: boolean;
  /** Portaria virtual: resumo da conversa (apagado depois de 90 dias). */
  ia_resumo?: string | null;
  ia_classificacao?: ClassificacaoIa | string | null;
  /** Há transcrição guardada (o texto vem só pelo `GET .../transcricao`, auditado). */
  tem_transcricao?: boolean;
}

export interface AlertaCentral {
  id: number;
  id_condominio: number;
  condominio: string;
  tipo: string;
  descricao: string;
  created_at: string;
  visto_em?: string | null;
  visto_por?: string | null;
}

export type MotivoAbertura =
  | 'visitante_identificado'
  | 'entrega'
  | 'prestador'
  | 'morador_sem_acesso'
  | 'emergencia'
  | 'outro';

/** Lista curta de motivos para abrir o portão (vai para a auditoria). `outro` exige o detalhe. */
export const MOTIVOS_ABERTURA: readonly { codigo: MotivoAbertura; rotulo: string }[] = [
  { codigo: 'visitante_identificado', rotulo: 'Visitante identificado' },
  { codigo: 'entrega', rotulo: 'Entrega' },
  { codigo: 'prestador', rotulo: 'Prestador de serviço' },
  { codigo: 'morador_sem_acesso', rotulo: 'Morador sem acesso' },
  { codigo: 'emergencia', rotulo: 'Emergência' },
  { codigo: 'outro', rotulo: 'Outro (descrever)' },
];

export const TIPOS_PEDIDO: readonly { codigo: TipoPedido; rotulo: string }[] = [
  { codigo: 'visita', rotulo: 'Visita' },
  { codigo: 'entrega', rotulo: 'Entrega' },
  { codigo: 'servico', rotulo: 'Serviço' },
  { codigo: 'outro', rotulo: 'Outro' },
];

export interface NovoPedido {
  nome: string;
  motivo?: string;
  tipo: TipoPedido;
  id_apartamento?: number;
}

@Injectable({ providedIn: 'root' })
export class CentralApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(CentralAuthService);
  private readonly router = inject(Router);
  private readonly base = `${API_BASE}/central`;

  condominios(): Observable<CondominioCentral[]> {
    return this.get<CondominioCentral[]>('condominios');
  }

  fila(): Observable<ChamadaCentral[]> {
    return this.get<ChamadaCentral[]>('fila');
  }

  atender(id: number): Observable<DadosEntrada> {
    return this.post<DadosEntrada>(`chamadas/${id}/atender`, {});
  }

  abrir(id: number, codigo: MotivoAbertura, detalhe?: string): Observable<{ ok: boolean; motivo?: string }> {
    return this.post(`chamadas/${id}/abrir`, detalhe ? { codigo, detalhe } : { codigo });
  }

  encerrar(id: number): Observable<{ ok: boolean }> {
    return this.post(`chamadas/${id}/encerrar`, {});
  }

  contexto(id: number): Observable<ContextoChamada> {
    return this.get<ContextoChamada>(`chamadas/${id}/contexto`);
  }

  pedido(id: number, dto: NovoPedido): Observable<PedidoResumo> {
    return this.post<PedidoResumo>(`chamadas/${id}/pedido`, dto);
  }

  ligar(idApartamento: number): Observable<DadosEntrada> {
    return this.post<DadosEntrada>('ligar', { id_apartamento: idApartamento });
  }

  unidades(idCondominio: number, busca: string): Observable<UnidadeCentral[]> {
    return this.get<UnidadeCentral[]>(`condominios/${idCondominio}/unidades`, { busca });
  }

  historico(data: string): Observable<ItemHistoricoCentral[]> {
    return this.get<ItemHistoricoCentral[]>('historico', { data });
  }

  /** Falas e métricas da conversa da portaria virtual. A API audita cada leitura com o operador. */
  transcricao(id: number): Observable<TranscricaoIa> {
    return this.get<TranscricaoIa>(`chamadas/${id}/transcricao`);
  }

  alertas(pendentes = true): Observable<AlertaCentral[]> {
    return this.get<AlertaCentral[]>('alertas', pendentes ? { pendentes: '1' } : {});
  }

  alertaVisto(id: number): Observable<{ ok: boolean }> {
    return this.post(`alertas/${id}/visto`, {});
  }

  // ===================== internos =====================

  private cabecalhos(): HttpHeaders {
    const t = this.auth.token;
    return t ? new HttpHeaders({ Authorization: `Bearer ${t}` }) : new HttpHeaders();
  }

  private get<T>(rota: string, params: Record<string, string> = {}): Observable<T> {
    return this.http.get<T>(`${this.base}/${rota}`, { headers: this.cabecalhos(), params }).pipe(this.tratar<T>());
  }

  private post<T>(rota: string, corpo: unknown): Observable<T> {
    return this.http.post<T>(`${this.base}/${rota}`, corpo, { headers: this.cabecalhos() }).pipe(this.tratar<T>());
  }

  /**
   * 401 = a sessão da central acabou (vencida ou operador desativado): sai e volta ao login.
   * 403 `trocar_senha` = senha temporária ainda não trocada: a página mostra a troca de senha.
   */
  private tratar<T>(): MonoTypeOperatorFunction<T> {
    return catchError((e: HttpErrorResponse) => {
      if (e?.status === 401) {
        this.auth.logout();
        void this.router.navigateByUrl('/central/login');
      } else if (e?.status === 403 && e?.error?.motivo === 'trocar_senha') {
        this.auth.marcarTrocarSenha();
      }
      return throwError(() => e);
    });
  }
}
