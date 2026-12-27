import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from '../shared/api.config';

export type SituacaoPlaca = 'morador' | 'visitante' | 'conhecido' | 'desconhecido';

export interface QuemDaPlaca {
  situacao: SituacaoPlaca;
  nome: string | null;
  bloco: string | null;
  apto: string | null;
  veiculo: string | null;
  cor_cadastrada: string | null;
  id_pessoa: number | null;
}

export interface LeituraPlaca extends QuemDaPlaca {
  id: number;
  camera: string;
  placa: string;
  placa_lida: string;
  cor: string | null;
  marca: string | null;
  tipo: string | null;
  criado_em: string;
  ultima_em: string;
  /** A câmera trocou uma letra parecida (0/O, 1/I): conferir a placa no carro. */
  parecida: boolean;
  cor_diverge: boolean;
}

export interface ConsultaPlaca extends QuemDaPlaca {
  placa: string;
  passagens: number;
  ultima_em: string | null;
}

@Injectable({ providedIn: 'root' })
export class PlacasService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private get base(): string {
    return `${API_BASE}/condominios/${this.auth.porteiroInfo()?.id_condominio}/placas`;
  }

  recentes(): Observable<{ tem_camera: boolean; leituras: LeituraPlaca[] }> {
    return this.http.get<{ tem_camera: boolean; leituras: LeituraPlaca[] }>(`${this.base}/recentes`);
  }

  consultar(placa: string): Observable<ConsultaPlaca> {
    return this.http.get<ConsultaPlaca>(`${this.base}/consulta`, { params: new HttpParams().set('placa', placa) });
  }

  ligar(placa: string, idPessoa: number): Observable<QuemDaPlaca> {
    return this.http.post<QuemDaPlaca>(`${this.base}/ligar`, { placa, id_pessoa: idPessoa });
  }

  desligar(placa: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${this.base}/ligacao/${encodeURIComponent(placa)}`);
  }
}
