import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, timeout } from 'rxjs';
import { API_BASE } from './api.config';
import { AuthService } from '../auth/auth.service';
import type { RespostaLeituraDocumento } from './leitura-documento.util';

/** A API espera a IA por até 20 s; aqui sobra folga para o envio da imagem. */
export const LER_DOCUMENTO_TIMEOUT_MS = 25000;

@Injectable({ providedIn: 'root' })
export class LerDocumentoApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  /** `imagem`: a foto do documento que a tela já tem (data URL ou URL do bucket). */
  ler(imagem: string): Observable<RespostaLeituraDocumento> {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return this.http
      .post<RespostaLeituraDocumento>(`${API_BASE}/condominios/${cid}/documento/ler`, { imagem })
      .pipe(timeout(LER_DOCUMENTO_TIMEOUT_MS));
  }
}
