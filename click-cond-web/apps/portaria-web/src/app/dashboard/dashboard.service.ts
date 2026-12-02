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

export type CategoriaMovimento = 'visitante' | 'prestador' | 'entregador' | 'morador';
export type MetodoMovimento = 'facial' | 'pin' | 'qr' | 'interfone' | 'manual' | 'tag' | 'placa' | 'entrega';
export type PorCategoria = Record<CategoriaMovimento, number[]>;

/** Uma passagem de hoje (GET dashboard/movimento-hoje). */
export interface EventoMovimento {
  chave: string;
  quando: string;
  direcao: 'entrada' | 'saida';
  categoria: CategoriaMovimento;
  metodo: MetodoMovimento;
  metodoLabel: string;
  nome: string;
  /** Chave em `MovimentoHoje.fotos`. */
  foto?: string;
  unidade?: string;
  idApartamento?: number;
  idVisita?: number;
  terminal?: string;
  confianca?: number;
  status?: string;
  subtitulo?: string;
  autorizadoPor?: string;
}

/** Painel expandido "Movimento de hoje": tudo em horário de Brasília. */
export interface MovimentoHoje {
  dia: string;
  horaAtual: number;
  entradas: PorCategoria;
  saidas: PorCategoria;
  /** Entradas de ontem por hora. */
  ontem: PorCategoria;
  /** Média das entradas dos 7 dias anteriores por hora. */
  media7d: PorCategoria;
  eventos: EventoMovimento[];
  truncado: boolean;
  fotos: Record<string, string>;
  topUnidades: { idApartamento: number | null; unidade: string; total: number }[];
}

export type EstadoDispositivo = 'online' | 'offline' | 'sem_sinal' | 'desativado';

export interface ResumoDispositivos {
  /** Aparelhos ativos (denominador do "4/5 online"). */
  total: number;
  online: number;
  offline: number;
  semSinal: number;
}

export type EstadoCentralVoz = 'ok' | 'sem_sinal' | 'desconhecido';

export interface CentralVoz {
  estado: EstadoCentralVoz;
  /** Último batimento recebido (ISO); null = nunca chegou. */
  ultimoEm: string | null;
}

/** Um aparelho no painel "Dispositivos" (GET dashboard/dispositivos). */
export interface DispositivoPainel {
  id: number;
  nome: string;
  tipo: string;
  tipoRotulo: string;
  fabricante: string | null;
  modelo: string | null;
  estado: EstadoDispositivo;
  /** Última vez que o aparelho respondeu (ISO); null = nunca reportado. */
  ultimoSinal: string | null;
  offlineDesde: string | null;
  agenteConectado: boolean;
  /** `foto`: miniatura do último acesso (rosto aprovado da chamada ou foto da pessoa); null = sem foto. */
  ultimoEvento: { quando: string; evento: string; nome: string | null; foto?: string | null } | null;
}

/** Cartão e painel "Dispositivos" do dashboard (01/12). */
export interface DispositivosDashboard {
  geradoEm: string;
  resumo: ResumoDispositivos;
  agente: { conectado: boolean; ultimoSinal: string | null };
  faciais: DispositivoPainel[];
  antenas: DispositivoPainel[];
  interfone: {
    moduloAtivo: boolean;
    faciais: { id: number; nome: string; conectado: boolean; conectadoEm: string | null }[];
    /** Último batimento do serviço de voz: ok, sem sinal (> 2 min) ou desconhecido (nunca chegou). */
    central: CentralVoz;
    portariaVirtual: { ativa: boolean };
  };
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

  movimentoHoje(): Observable<MovimentoHoje> {
    return this.http.get<MovimentoHoje>(`${this.base}/movimento-hoje`);
  }

  dispositivos(): Observable<DispositivosDashboard> {
    return this.http.get<DispositivosDashboard>(`${this.base}/dispositivos`);
  }
}
