import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, from, of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { API_BASE } from './api.config';
import { AuthService } from '../auth/auth.service';
import { compressImage } from './image-compress.util';

export type ParaFotoVeredito = 'morador' | 'visitante' | 'prestador' | 'funcionario' | 'liberacao';

export interface VereditoFoto {
  estado: 'boa' | 'ruim' | 'nao_verificado';
  motivo?: string;
  texto: string;
}

/**
 * Acima disto (bytes decodificados) a foto é reduzida só para a conferência. O servidor aceita até 1,5 MB,
 * mas o corpo em base64 de 1,5 MB encosta no teto de 2 MB do body parser (413): a folga fica aqui.
 */
export const LIMITE_FOTO_CONFERENCIA = Math.round(1.4 * 1024 * 1024);

/** Tamanho decodificado de um dataURL base64, sem decodificar. */
export function bytesDoDataUrl(dataUrl: string): number {
  const i = dataUrl.indexOf(',');
  const b64 = i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

/** Conferência da foto na hora (POST diagnostico/foto/conferir): só o veredito, a imagem não fica guardada. */
@Injectable({ providedIn: 'root' })
export class FotoVereditoService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  conferir(foto: string, para: string): Observable<VereditoFoto> {
    const cid = this.auth.porteiroInfo()?.id_condominio;
    const url = `${API_BASE}/condominios/${cid}/diagnostico/foto/conferir`;
    return this.prepararFoto(foto).pipe(
      switchMap((f) => this.http.post<VereditoFoto>(url, { foto: f, para })),
    );
  }

  /** Foto grande → 1024 px, JPEG 0,85, só para conferir (o cadastro salva a original). Falha ao reduzir → manda a original. */
  private prepararFoto(foto: string): Observable<string> {
    if (bytesDoDataUrl(foto) <= LIMITE_FOTO_CONFERENCIA) return of(foto);
    return from(compressImage(foto, 1024, 1024, 0.85)).pipe(catchError(() => of(foto)));
  }
}
