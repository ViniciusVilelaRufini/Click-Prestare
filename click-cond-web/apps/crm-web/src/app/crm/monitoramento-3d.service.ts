import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';

export interface Cliente3d {
  id: number;
  nome: string;
  contratado: boolean;
  /** Nome do local no molde guardado; null = sem molde. */
  molde: string | null;
}

export interface MoldeParaEnviar {
  cena: unknown;
  malha: unknown;
  /** JPEG em data URL. */
  textura: string;
}

function lerComo(arquivo: File, como: 'texto' | 'url'): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => erro(new Error(`Não consegui ler ${arquivo.name}.`));
    if (como === 'texto') r.readAsText(arquivo);
    else r.readAsDataURL(arquivo);
  });
}

/** Reconhece os três arquivos do molde pelo conteúdo: a pessoa escolhe todos de uma vez, com o nome que tiverem. */
export async function montarMolde(arquivos: File[]): Promise<MoldeParaEnviar> {
  const m: Partial<MoldeParaEnviar> = {};
  const por = (qual: keyof MoldeParaEnviar, valor: unknown) => {
    if (m[qual]) throw new Error('Há dois arquivos do mesmo tipo. Escolha um molde só.');
    (m as Record<string, unknown>)[qual] = valor;
  };
  for (const a of arquivos) {
    if (a.type === 'image/jpeg') {
      por('textura', await lerComo(a, 'url'));
      continue;
    }
    let j: any;
    try {
      j = JSON.parse(await lerComo(a, 'texto'));
    } catch {
      throw new Error(`O arquivo ${a.name} não faz parte de um molde.`);
    }
    if (j?.cameras && j?.sala) por('cena', j);
    else if (j?.pos && j?.idx) por('malha', j);
    else throw new Error(`O arquivo ${a.name} não faz parte de um molde.`);
  }
  if (!m.cena || !m.malha || !m.textura) throw new Error('Escolha os 3 arquivos do molde: a cena, a malha e a imagem JPEG.');
  return m as MoldeParaEnviar;
}

/** Módulo Monitoramento 3D (`Condominios.monitoramento_3d`) e o molde de cada condomínio. */
@Injectable({ providedIn: 'root' })
export class Monitoramento3dCrmApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE}/crm/monitoramento-3d/clientes`;

  clientes(): Observable<Cliente3d[]> {
    return this.http.get<Cliente3d[]>(this.base);
  }
  contratar(id: number, ligado: boolean): Observable<{ contratado: boolean }> {
    return this.http.post<{ contratado: boolean }>(`${this.base}/${id}/contratado`, { ligado });
  }
  enviar(id: number, molde: MoldeParaEnviar): Observable<{ molde: string }> {
    return this.http.put<{ molde: string }>(`${this.base}/${id}/molde`, molde);
  }
  remover(id: number): Observable<{ molde: null }> {
    return this.http.delete<{ molde: null }>(`${this.base}/${id}/molde`);
  }
}
