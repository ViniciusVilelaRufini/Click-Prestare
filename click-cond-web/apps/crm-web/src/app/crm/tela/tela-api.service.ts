import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { API_BASE } from '../../shared/api.config';
import type { ConsolesTela, SessaoTela } from './tela.models';

/** REST das sessões de tela no CRM (`crm/suporte/tela`, CrmAdminGuard). */
@Injectable({ providedIn: 'root' })
export class TelaApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE}/crm/suporte/tela`;

  consoles(idCondominio: number) {
    return this.http.get<ConsolesTela>(`${this.base}/clientes/${idCondominio}/consoles`);
  }

  /** Pedidas (pedidos dos porteiros) e ativas do condomínio. */
  sessoes(idCondominio: number) {
    return this.http.get<SessaoTela[]>(`${this.base}/clientes/${idCondominio}/sessoes`);
  }

  iniciar(idCondominio: number, socketId: string, idConversa?: number | null) {
    const corpo: { socketId: string; idConversa?: number } = { socketId };
    if (idConversa) corpo.idConversa = idConversa;
    return this.http.post<SessaoTela>(`${this.base}/clientes/${idCondominio}/iniciar`, corpo);
  }

  visor(sid: number) {
    return this.http.post<SessaoTela>(`${this.base}/${sid}/visor`, {});
  }

  sinal(sid: number) {
    return this.http.post<{ ok: boolean; teto_em: string | null }>(`${this.base}/${sid}/sinal`, {});
  }

  controle(sid: number, ligado: boolean) {
    return this.http.post<SessaoTela>(`${this.base}/${sid}/controle`, { ligado });
  }

  continuar(sid: number) {
    return this.http.post<SessaoTela>(`${this.base}/${sid}/continuar`, {});
  }

  encerrar(sid: number) {
    return this.http.post<SessaoTela>(`${this.base}/${sid}/encerrar`, {});
  }
}
