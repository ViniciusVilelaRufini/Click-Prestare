import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from '../shared/api.config';
import {
  AtualizarEntregadorDelivery,
  ConfigAutoatendimento,
  CriarEntregadorDelivery,
  DeliveryAtendimento,
  DeliveryEntregador,
  DeliveryResumo,
  DeliveryStatus,
  RegistrarEntregaDelivery,
  UnidadeDelivery,
} from './delivery.model';

export type {
  AtualizarEntregadorDelivery,
  ConfigAutoatendimento,
  CriarEntregadorDelivery,
  DeliveryAtendimento,
  DeliveryEntregador,
  DeliveryResumo,
  DeliveryStatus,
} from './delivery.model';

@Injectable({ providedIn: 'root' })
export class DeliveryApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private get idCondominio(): number {
    return this.auth.porteiroInfo()?.id_condominio ?? 1;
  }

  listAtivos(): Observable<DeliveryAtendimento[]> {
    const params = new HttpParams().set('id_condominio', this.idCondominio).set('escopo', 'ativos');
    return this.http.get<DeliveryAtendimento[]>(`${API_BASE}/delivery`, { params });
  }

  /** Encerradas de hoje (aba Hoje). */
  listHoje(): Observable<DeliveryAtendimento[]> {
    const params = new HttpParams().set('id_condominio', this.idCondominio).set('escopo', 'hoje');
    return this.http.get<DeliveryAtendimento[]>(`${API_BASE}/delivery`, { params });
  }

  listHistorico(de: string, ate: string): Observable<DeliveryAtendimento[]> {
    const params = new HttpParams()
      .set('id_condominio', this.idCondominio).set('escopo', 'historico').set('de', de).set('ate', ate);
    return this.http.get<DeliveryAtendimento[]>(`${API_BASE}/delivery`, { params });
  }

  resumo(de: string, ate: string): Observable<DeliveryResumo> {
    const params = new HttpParams().set('id_condominio', this.idCondominio).set('de', de).set('ate', ate);
    return this.http.get<DeliveryResumo>(`${API_BASE}/delivery/resumo`, { params });
  }

  atualizarStatus(
    id: number,
    status: DeliveryStatus,
    options: { motivo?: string; observacao?: string; id_entregador?: number; retirado_por?: string; relacao_retirada?: string } = {},
  ): Observable<DeliveryAtendimento> {
    return this.http.patch<DeliveryAtendimento>(`${API_BASE}/delivery/${id}`, { status, ...options });
  }

  listEntregadores(busca?: string): Observable<DeliveryEntregador[]> {
    let params = new HttpParams().set('id_condominio', this.idCondominio);
    if (busca?.trim()) params = params.set('busca', busca.trim());
    return this.http.get<DeliveryEntregador[]>(`${API_BASE}/delivery/entregadores`, { params });
  }

  criarEntregador(dto: CriarEntregadorDelivery): Observable<DeliveryEntregador> {
    return this.http.post<DeliveryEntregador>(`${API_BASE}/delivery/entregadores`, {
      ...dto,
      id_condominio: this.idCondominio,
    });
  }

  /** Entrega que chegou sem aviso do morador: a portaria registra (nasce "Chegou"). */
  registrarNaPortaria(dto: RegistrarEntregaDelivery): Observable<DeliveryAtendimento> {
    return this.http.post<DeliveryAtendimento>(`${API_BASE}/delivery/portaria`, { ...dto, id_condominio: this.idCondominio });
  }

  /** Unidades do condomínio (mesma rota do seletor de Encomendas). */
  listUnidades(): Observable<UnidadeDelivery[]> {
    return this.http.get<UnidadeDelivery[]>(`${API_BASE}/condominios/${this.idCondominio}/apartamentos`);
  }

  /** Opção "Autoatendimento no portão" do condomínio (leitura para quem opera a portaria). */
  lerConfigEntrega(): Observable<ConfigAutoatendimento> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<ConfigAutoatendimento>(`${API_BASE}/entrega/config`, { params });
  }

  /** Liga/desliga e define o horário. Só síndico (a API confere). */
  salvarConfigEntrega(c: ConfigAutoatendimento): Observable<ConfigAutoatendimento> {
    return this.http.put<ConfigAutoatendimento>(`${API_BASE}/entrega/config`, {
      id_condominio: this.idCondominio,
      habilitado: c.habilitado,
      inicio: c.inicio,
      fim: c.fim,
    });
  }

  atualizarEntregador(
    id: number,
    dto: AtualizarEntregadorDelivery,
  ): Observable<DeliveryEntregador> {
    return this.http.patch<DeliveryEntregador>(`${API_BASE}/delivery/entregadores/${id}`, dto);
  }
}
