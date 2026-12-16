import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export interface VarreduraSaude { ligada: boolean; ultimaVarreduraEm: string | null }

/** API da "Saúde do condomínio" (condominios/:id/saude). */
@Injectable({ providedIn: 'root' })
export class SaudeService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private get base(): string {
    return `${API_BASE}/condominios/${this.auth.porteiroInfo()?.id_condominio}/saude`;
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
