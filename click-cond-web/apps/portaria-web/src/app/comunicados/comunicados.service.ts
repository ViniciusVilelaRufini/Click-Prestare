import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export type AlvoComunicado = 'todos' | 'blocos' | 'unidades';

/** Contagem por unidade destinatária (só vem para a equipe). */
export interface LeituraResumo {
  unidades_total: number;
  unidades_leram: number;
  unidades_cientes: number;
}

/** Campos do recorte/anexos/leitura são opcionais: API antiga não os manda. */
export interface Comunicado {
  id: number;
  titulo: string;
  descricao: string | null;
  created_at: string;
  alvo?: AlvoComunicado;
  exige_ciencia?: number | boolean;
  /** URLs assinadas separadas por ';'. */
  anexos?: string | null;
  destinos_resumo?: string;
  leitura?: LeituraResumo;
  /** Só no GET por id da equipe (tela de edição). */
  blocos?: string[];
  unidades?: number[];
}

export interface CreateComunicado {
  titulo: string;
  descricao?: string;
  alvo?: AlvoComunicado;
  blocos?: string[];
  unidades?: number[];
  exige_ciencia?: boolean;
  /** Data URL para novo; URL já gravada para manter; [] limpa; ausente mantém. */
  anexos?: string[];
}

export interface DestinosComunicado {
  blocos: string[];
  unidades: Array<{ id_apto: number; rotulo: string; bloco: string | null }>;
}

export interface PainelLeituras extends LeituraResumo {
  leram: Array<{ id_apto: number | null; unidade: string; leitor: string | null; lido_em: string; ciente_em: string | null }>;
  faltam: Array<{ id_apto: number; unidade: string }>;
}

@Injectable({ providedIn: 'root' })
export class ComunicadosApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get base() {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return `${API_BASE}/condominios/${cid}/comunicados`;
  }

  /** Mesma regra das rotas de escrita: o funcionário do app sem a flag `comunicados` não gerencia. */
  acesso(): Observable<{ gerenciar: boolean }> {
    return this.http.get<{ gerenciar: boolean }>(`${this.base}/acesso`);
  }

  /** Blocos e unidades que podem receber o comunicado. */
  destinos(): Observable<DestinosComunicado> {
    return this.http.get<DestinosComunicado>(`${this.base}/destinos`);
  }

  get(id: number): Observable<Comunicado> {
    return this.http.get<Comunicado>(`${this.base}/${id}`);
  }

  leituras(id: number): Observable<PainelLeituras> {
    return this.http.get<PainelLeituras>(`${this.base}/${id}/leituras`);
  }

  /** Responde na hora; o push sai em segundo plano. */
  lembrete(id: number): Observable<{ enviados: number }> {
    return this.http.post<{ enviados: number }>(`${this.base}/${id}/lembrete`, {});
  }

  list(): Observable<Comunicado[]> {
    return this.http.get<Comunicado[]>(this.base);
  }

  create(dto: CreateComunicado): Observable<Comunicado> {
    return this.http.post<Comunicado>(this.base, dto);
  }

  update(id: number, dto: CreateComunicado): Observable<Comunicado> {
    return this.http.put<Comunicado>(`${this.base}/${id}`, dto);
  }

  remove(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`${this.base}/${id}`);
  }
}
