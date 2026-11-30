import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export interface DashboardSummary {
  visitantesAtivos: number;
  prestadoresAtivos: number;
  /** Ocorrências abertas (status diferente de Solucionado, como no app). */
  ocorrenciasPendentes: number;
  /** Das abertas, as com prazo vencido ou de categoria crítica (prioridade 1) — acende o selo "urgente". */
  ocorrenciasUrgentes?: number;
  /** Das abertas, as com prazo (SLA) vencido. */
  ocorrenciasAtrasadas?: number;
  /** Das abertas, as de categoria crítica (prioridade 1). */
  ocorrenciasCriticas?: number;
  encomendasAguardando: number;
  comunicadosRecentes: number;
  totalApartamentos: number;
  totalMoradores: number;
  /** Entradas de visitantes de hoje por hora (0–23), no horário de Brasília. */
  movimentoHoje?: number[];
  /** Totais por dia dos últimos 7 dias (o último é hoje), no horário de Brasília. */
  tendencia7d?: { visitantes: number[]; encomendas: number[]; ocorrencias: number[] };
  ultimosEventos: {
    tipo: string;
    descricao: string;
    quando: string;
    direcao?: 'entrada' | 'saida' | 'negado' | 'bloqueado' | 'offline' | 'online';
    detalhes: {
      id: number;
      nome?: string;
      documento?: string;
      blocoApto?: string;
      tipoPessoa?: 'morador' | 'visitante' | 'prestador' | 'funcionario';
      dataEntrada?: string | null;
      dataSaida?: string;
      autorizadoPor?: string;
      status?: string;
      recebidoDe?: string;
      retiradoPor?: string;
      recebidoPor?: string;
      descricao?: string;
      resposta?: string;
      fotoPessoa?: string;
      fotoDocumento?: string;
      metodoLiberacao?: 'facial' | 'pin' | 'manual';
      metodoLabel?: string;
      confianca?: number;
      terminalNome?: string;
      historicoAcessos?: {
        evento: 'entrada' | 'saida' | 'negado';
        timestamp: string;
        metodo: 'facial' | 'pin' | 'manual';
        metodoLabel: string;
        confianca?: number;
        terminalNome?: string;
      }[];
    };
  }[];
}

@Injectable({ providedIn: 'root' })
export class DashboardApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get base() {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return `${API_BASE}/condominios/${cid}/dashboard`;
  }

  get(): Observable<DashboardSummary> {
    return this.http.get<DashboardSummary>(this.base);
  }
}
