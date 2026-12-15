import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export interface AreaSocial {
  id: number;
  nome: string;
  imagem: string;
  precisa_agendar?: number;
  precisa_autorizacao?: number;
  precisa_pagamento?: number;
  capacidade?: number;
  // Teto de reservas pendente/aprovado por apartamento no mês. Null/0 = sem
  // limite (comportamento de sempre, até o síndico configurar).
  limite_mensal_apto?: number | null;
  horarios?: any[];
  tem_monitoramento?: boolean;
  ocupacao?: number;
  regras?: string | null;
  /** 1 = a reserva aprovada é cancelada se o morador não confirmar presença até o início. */
  exige_confirmacao?: number;
}

export interface AgendamentoArea {
  id: number;
  nomeArea: string;
  status: string;
  bloco: string;
  apto: string;
  data_criacao: string;
  data: string;
  horaDe: string;
  horaAte: string;
  convidados?: number | null;
  /** Quando o morador (ou a portaria) confirmou a presença; null = não confirmada. */
  confirmada_em?: string | null;
  /** A área cancela a reserva aprovada que não for confirmada até o início. */
  exige_confirmacao?: boolean;
  motivo_recusa?: string | null;
  /** Quem aprovou, com o "Síndico" genérico da API (o app publicado lê este). */
  aprovado_por?: string | null;
  /** Quem agendou: morador, "Portaria · <nome>" ou o síndico. Null = reserva antiga. */
  criado_por?: string | null;
  /** Só quem de fato decidiu (null = nasceu aprovada). Ausente = API anterior a este campo. */
  aprovado_por_nome?: string | null;
}

/** Titular da reserva (Users.id dela), lido do cadastro de Moradores deste condomínio. Sem CPF. */
export interface TitularReserva {
  /** Moradores.id deste condomínio; null = titular sem cadastro de morador aqui (ex.: o próprio operador). */
  id_morador: number | null;
  nome: string;
  /** Vínculo com a unidade (proprietario, inquilino, dependente…). */
  tipo: string | null;
  telefone: string | null;
  email: string | null;
  foto_pessoa: string | null;
  /** O titular está vinculado à unidade da reserva. */
  vinculado_a_unidade: boolean;
}

/** GET areasSociais/agendamento/detalhe — painel de detalhe da reserva no console. */
export interface ReservaDetalhe extends AgendamentoArea {
  aprovado_em?: string | null;
  atualizado_em: string | null;
  confirmada_em_texto: string | null;
  lembrete_enviado_em: string | null;
  area: {
    id: number;
    nome: string;
    capacidade: number | null;
    precisa_autorizacao: boolean;
    precisa_pagamento: boolean;
    exige_confirmacao: boolean;
    /** O terminal do espaço só deixa entrar os moradores da unidade na janela da reserva aprovada. */
    facial_por_reserva: boolean;
    limite_mensal_apto: number | null;
    regras: string | null;
  };
  /** Null = o dono da reserva excluiu a conta. */
  titular: TitularReserva | null;
  outros_moradores: { nome: string; tipo: string | null }[];
  /** Agendada por outra pessoa (portaria, síndico) em nome da unidade. */
  em_nome_da_unidade: boolean;
}

@Injectable({ providedIn: 'root' })
export class AreasSociaisApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get cid() {
    return this.auth.porteiroInfo()?.id_condominio ?? 1;
  }

  // Listar áreas sociais
  listAreas(): Observable<AreaSocial[]> {
    const url = `${API_BASE}/areasSociais/get-all?id_condominio=${this.cid}`;
    return this.http.get<AreaSocial[]>(url);
  }

  // Detalhes da área
  getArea(id: number): Observable<any> {
    const url = `${API_BASE}/areasSociais/get?id_condominio=${this.cid}&id=${id}`;
    return this.http.get<any>(url);
  }

  // Criar nova área
  insertArea(area: any): Observable<any> {
    const url = `${API_BASE}/areasSociais/insert`;
    return this.http.post(url, { id_condominio: this.cid, areaSocial: area });
  }

  // Atualizar área
  updateArea(area: any): Observable<any> {
    const url = `${API_BASE}/areasSociais/update`;
    return this.http.post(url, { id_condominio: this.cid, areaSocial: area });
  }

  // Remover área
  removeArea(id: number): Observable<any> {
    const url = `${API_BASE}/areasSociais/remove`;
    return this.http.post(url, { id });
  }

  // Listar todos os agendamentos do condomínio
  listAgendamentos(): Observable<AgendamentoArea[]> {
    const url = `${API_BASE}/areasSociais/agendamentos/get-all?id_condominio=${this.cid}`;
    return this.http.get<AgendamentoArea[]>(url);
  }

  /** Detalhe de uma reserva (titular, unidade, regras do espaço) para o painel do card. */
  getAgendamentoDetalhe(id: number): Observable<ReservaDetalhe> {
    return this.http.get<ReservaDetalhe>(`${API_BASE}/areasSociais/agendamento/detalhe?id=${id}`);
  }

  // Criar agendamento em nome de um morador (síndico/porteiro via web)
  insertAgendamento(agendamento: any): Observable<any> {
    const url = `${API_BASE}/areasSociais/agendamento/insert`;
    return this.http.post(url, {
      agendamento: { ...agendamento, agendarPeloSindico: true },
    });
  }

  // Atualizar status de um agendamento (Aprovar/Recusar)
  updateStatus(id: number, isAccept: boolean, motivo: string = ''): Observable<any> {
    const url = `${API_BASE}/areasSociais/agendamento/update-status`;
    return this.http.post(url, {
      id,
      isAccept,
      status: isAccept ? 'aprovado' : 'recusado',
      motivo_recusa: motivo,
      id_condominio: this.cid
    });
  }

  /** Confirma a presença na reserva em nome do morador (áreas com confirmação obrigatória). */
  confirmar(id: number): Observable<any> {
    return this.http.post(`${API_BASE}/areasSociais/agendamento/confirmar`, { id });
  }

  /** Cancela uma reserva (pendente ou aprovada) em nome da administração. */
  cancelar(id: number, motivo: string = ''): Observable<any> {
    return this.http.post(`${API_BASE}/areasSociais/agendamento/update-status`, {
      id,
      status: 'cancelado',
      motivo_recusa: motivo,
      id_condominio: this.cid,
    });
  }
}
