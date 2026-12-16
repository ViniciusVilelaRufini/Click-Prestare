import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import type { ExecucaoDoChamado, PlacarDiagnostico } from './crm.models';

/** Placar da IA de diagnóstico e diagnóstico do chamado automático (só leitura, CrmAdminGuard na API). */
@Injectable({ providedIn: 'root' })
export class DiagnosticoCrmApi {
  private readonly http = inject(HttpClient);

  placar(dias: number, idCondominio?: number | null): Observable<PlacarDiagnostico> {
    const params: Record<string, string> = { dias: String(dias) };
    if (idCondominio) params['id_condominio'] = String(idCondominio);
    return this.http.get<PlacarDiagnostico>(`${API_BASE}/crm/diagnostico/placar`, { params });
  }

  daOcorrencia(id: number): Observable<ExecucaoDoChamado[]> {
    return this.http.get<ExecucaoDoChamado[]>(`${API_BASE}/crm/diagnostico/ocorrencias/${id}`);
  }
}
