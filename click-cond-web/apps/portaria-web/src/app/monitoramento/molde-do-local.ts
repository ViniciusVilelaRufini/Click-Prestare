import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Cena } from './cena';
import { Desenho } from './planta/desenho';

export interface Situacao3d {
  contratado: boolean;
  versao: string | null;
  cena: Omit<Cena, 'molde'> | null;
  desenho?: Desenho | null;
}

export type Vista = 'cameras' | '3d';
const CHAVE = 'prestare.monitoramento.vista';

export function lerVista(): Vista {
  try {
    return localStorage.getItem(CHAVE) === '3d' ? '3d' : 'cameras';
  } catch {
    return 'cameras';
  }
}
export function salvarVista(v: Vista): void {
  try {
    localStorage.setItem(CHAVE, v);
  } catch {
    /* sem armazenamento: só não lembra */
  }
}

/**
 * Baixa o molde com a sessão de quem está logado. O 3D lê os arquivos por endereço, e um endereço não leva a sessão: por isso
 * viram endereços temporários, que só existem nesta aba. `liberar` tira os dois da memória.
 */
export async function baixarMolde(http: HttpClient, rota: string, s: Situacao3d): Promise<{ cena: Cena; liberar: () => void }> {
  if (!s.cena || !s.versao) throw new Error('sem molde');
  const baixar = (qual: string) => firstValueFrom(http.get(`${rota}/${s.versao}/${qual}`, { responseType: 'blob' }));
  const arquivos = await Promise.all([baixar('malha'), baixar('textura')]);
  const [malha, textura] = arquivos.map((a) => URL.createObjectURL(a));
  return {
    cena: { ...s.cena, molde: { malha, textura } },
    liberar: () => [malha, textura].forEach((u) => URL.revokeObjectURL(u)),
  };
}
