import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from '../shared/api.config';

export interface ResumoVisitante { vezes: number; ultimaEm: string | null; texto: string }
export interface AvisoPorteiro {
  chave: string;
  tipo: 'nao_saiu' | 'fora_do_habito' | 'negadas';
  titulo: string;
  texto: string;
  desde: string;
  idVisita: number | null;
  prestador: boolean;
}
export interface NumerosTurno {
  visitantesDentro: number; prestadoresDentro: number; semSaida: number; esperados: number;
  encomendas: number; encomendasParadas: number; ocorrencias: number; ocorrenciasVencidas: number;
  aparelhos: number; aparelhosFora: number;
}
export interface PessoaDoTurno { nome: string; unidade: string; quando: string }
export interface Passagem { id: number; nome: string; recado: string | null; resumo: string; criado_em: string }
export interface PainelTurno {
  geradoEm: string;
  numeros: NumerosTurno;
  texto: string;
  semSaida: PessoaDoTurno[];
  esperados: PessoaDoTurno[];
  aparelhosFora: string[];
  passagens: Passagem[];
}

/** API da ajuda ao porteiro (condominios/:id/ajuda-porteiro). */
@Injectable({ providedIn: 'root' })
export class AjudaPorteiroService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private get base(): string {
    return `${API_BASE}/condominios/${this.auth.porteiroInfo()?.id_condominio}/ajuda-porteiro`;
  }

  resumoVisitante(idPessoa: number): Observable<{ resumo: ResumoVisitante | null }> {
    return this.http.get<{ resumo: ResumoVisitante | null }>(`${this.base}/pessoas/${idPessoa}/resumo`);
  }
  avisos(): Observable<AvisoPorteiro[]> {
    return this.http.get<AvisoPorteiro[]>(`${this.base}/avisos`);
  }
  visto(chave: string): Observable<unknown> {
    return this.http.post(`${this.base}/avisos/visto`, { chave });
  }
  turno(): Observable<PainelTurno> {
    return this.http.get<PainelTurno>(`${this.base}/turno`);
  }
  ultimaPassagem(): Observable<{ passagem: Passagem | null }> {
    return this.http.get<{ passagem: Passagem | null }>(`${this.base}/turno/ultima`);
  }
  resumoTurno(): Observable<{ texto: string; ia: boolean }> {
    return this.http.post<{ texto: string; ia: boolean }>(`${this.base}/turno/resumo`, {});
  }
  passarTurno(recado: string): Observable<Passagem> {
    return this.http.post<Passagem>(`${this.base}/turno/passagens`, { recado });
  }
}
