import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export interface Apartamento {
  id: number;
  bloco: string | null;
  apto: string;
  fracao: string | null;
  qtd_vagas?: number;
  id_condominio: number;
  qtdMoradores?: number;
  /** Só numa busca que casou pelo nome: os moradores da unidade cujo nome casou (ex.: "vinicius"). */
  moradoresEncontrados?: string[];
}

export interface CreateApartamento {
  bloco?: string;
  apto: string;
  fracao?: string;
  qtd_vagas?: number;
}

@Injectable({ providedIn: 'root' })
export class ApartamentosApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get base() {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return `${API_BASE}/condominios/${cid}/apartamentos`;
  }

  list(search?: string): Observable<Apartamento[]> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);

    return this.http.get<Apartamento[]>(this.base, { params });
  }

  create(dto: CreateApartamento): Observable<Apartamento> {
    return this.http.post<Apartamento>(this.base, dto);
  }

  update(id: number, dto: Partial<CreateApartamento>): Observable<Apartamento> {
    return this.http.put<Apartamento>(`${this.base}/${id}`, dto);
  }

  remove(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`${this.base}/${id}`);
  }

  /** O que a sessão pode fazer com as unidades (síndico, ou funcionário com a permissão "apartamentos"). */
  acesso(): Observable<{ gerenciar: boolean }> {
    return this.http.get<{ gerenciar: boolean }>(`${this.base}/acesso`);
  }

  importBulk(linhas: any[]): Observable<{ ok: boolean; total: number; criados: any[]; ignorados: Array<{ apto: string; bloco: string; motivo: string }> }> {
    return this.http.post<{ ok: boolean; total: number; criados: any[]; ignorados: Array<{ apto: string; bloco: string; motivo: string }> }>(`${this.base}/import-bulk`, { linhas });
  }
}
