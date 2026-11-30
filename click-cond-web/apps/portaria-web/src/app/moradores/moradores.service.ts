import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

export interface Morador {
  id: number;
  nome: string;
  documento: string | null;
  email: string | null;
  telefone: string | null;
  data_nascimento: string | null;
  tipo: string | null;
  bloco: string | null;
  apartamento: string | null;
  id_apartamento: number;
  id_condominio: number;
  photo: string | null;
  foto_pessoa: string | null;
  foto_documento: string | null;
  face_id?: string | null;
  face_sync_status?: string | null;
  face_sync_error?: string | null;
  /** Só na ficha (GET :id): a lista não traz a tag nem o QR. */
  tag_rfid?: string | null;
  qrcode_acesso?: string | null;
  /** O titular aceitou a biometria no app (null: não deu para saber). Sem o aceite, o rosto não vai aos terminais. */
  biometria_autorizada?: boolean | null;
  /** Tem foto do rosto no cadastro, mas ela espera o aceite do morador no app para ir aos terminais. */
  aguardando_aceite_biometria?: boolean;
  /** O morador tem conta que entra no app (Users com login). */
  tem_conta_app?: boolean;
  /** Tem foto do rosto, mas sem conta no app não há como aceitar a biometria: falta enviar o acesso. */
  biometria_sem_conta_app?: boolean;
  /** "Enviar Acesso" manda o link para nova senha (já usou o app ou é de outro condomínio); falso: senha inicial. */
  envio_acesso_por_link?: boolean;
}

export interface CreateMorador {
  nome: string;
  documento?: string;
  email?: string;
  telefone?: string;
  data_nascimento?: string;
  tipo?: string;
  id_apartamento: number;
  sendCredentials?: boolean;
  foto_pessoa?: string;
  foto_documento?: string;
  tag_rfid?: string;
  qrcode_acesso?: string;
  /** Só na edição: a unidade que saiu, quando o operador troca a unidade. */
  id_apartamento_anterior?: number;
}

@Injectable({ providedIn: 'root' })
export class MoradoresApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get base() {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return `${API_BASE}/condominios/${cid}/moradores`;
  }

  list(search?: string): Observable<Morador[]> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);

    return this.http.get<Morador[]>(this.base, { params });
  }

  /** Captura uma foto da câmera do terminal facial (data URL JPEG). */
  capturarFotoFacial(): Observable<{ foto: string }> {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    const params = new HttpParams().set('id_condominio', cid);
    return this.http.post<{ foto: string }>(
      `${API_BASE}/facial/snapshot`,
      {},
      { params },
    );
  }

  /** Ficha do morador (GET :id). Tag RFID e QR Code só vêm por aqui, não pela lista. */
  get(id: number): Observable<Morador> {
    return this.http.get<Morador>(`${this.base}/${id}`);
  }

  /** CPF cheio do morador: a lista vem mascarada e esta rota registra a consulta na auditoria. */
  revelarDocumento(id: number): Observable<{ documento: string | null }> {
    return this.http.get<{ documento: string | null }>(`${this.base}/${id}/documento`);
  }

  create(dto: CreateMorador): Observable<Morador & RespostaEnvioAcesso> {
    return this.http.post<Morador & RespostaEnvioAcesso>(this.base, dto);
  }

  update(id: number, dto: Partial<CreateMorador>): Observable<Morador> {
    return this.http.put<Morador>(`${this.base}/${id}`, dto);
  }

  remove(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`${this.base}/${id}`);
  }

  /** `modo`: 'link' (conta que já tem senha recebe o link para definir outra) ou 'senha' (senha inicial). */
  sendCredentials(id: number): Observable<{ ok: boolean; modo?: 'link' | 'senha'; message?: string }> {
    return this.http.post<{ ok: boolean; modo?: 'link' | 'senha'; message?: string }>(`${this.base}/${id}/send-credentials`, {});
  }

  // A rota mora em consentimentos (consentimentos.controller.ts), não em moradores.
  revogarBiometria(id: number): Observable<{ ok: boolean; status?: string; message?: string }> {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return this.http.post<{ ok: boolean; status?: string; message?: string }>(
      `${API_BASE}/condominios/${cid}/consentimentos/moradores/${id}/revogar-biometria`,
      {},
    );
  }

  /**
   * Celular perdido: cancela o passe da carteira do morador neste condomínio
   * (Apple e Google) e o QR do app. A rota mora em credenciais/wallet, não em
   * moradores. `cancelados` (passes) é 0 quando o morador não tinha passe ativo.
   */
  cancelarPasseCarteira(idMorador: number): Observable<{ ok: true; cancelados: number; qr_app_cancelados?: number }> {
    return this.http.post<{ ok: true; cancelados: number; qr_app_cancelados?: number }>(
      `${API_BASE}/credenciais/wallet/morador/${idMorador}/cancelar`,
      {},
    );
  }

  atividade(id: number): Observable<MoradorAtividade> {
    return this.http.get<MoradorAtividade>(`${this.base}/${id}/atividade`);
  }

  exportExcel(options?: { mascarar?: boolean; finalidade?: string }): Observable<{ base64: string; filename: string }> {
    let params: any = {};
    if (options?.mascarar !== undefined) params.mascarar = String(options.mascarar);
    if (options?.finalidade) params.finalidade = options.finalidade;
    return this.http.get<{ base64: string; filename: string }>(`${this.base}/export-excel`, { params });
  }

  /** `sem_acesso`: linhas importadas sem acesso ao app (com e-mail e sem data de nascimento). */
  importBulk(linhas: any[]): Observable<ResultadoImportacao> {
    return this.http.post<ResultadoImportacao>(`${this.base}/import-bulk`, { linhas });
  }

  // Síndicos do condomínio (para vincular um deles como morador).
  listSindicos(): Observable<SindicoOption[]> {
    return this.http.get<SindicoOption[]>(`${this.base}/sindicos`);
  }

  // Vincula um usuário existente (síndico) a um apartamento como morador.
  linkUser(dto: { id_user: number; id_apartamento: number; tipo?: string }): Observable<any> {
    return this.http.post(`${this.base}/link-user`, dto);
  }
}

/** O cadastro responde se o e-mail de acesso saiu; quando não saiu, `aviso_email` diz o que fazer. */
export interface RespostaEnvioAcesso {
  credenciais_enviadas?: boolean;
  aviso_email?: string;
}

export interface ResultadoImportacao {
  ok: boolean;
  total: number;
  criados: any[];
  erros?: { nome: string; erro: string }[];
  sem_acesso?: { nome: string; motivo: string }[];
  /** Cadastradas, mas o e-mail de acesso não saiu: `linha` é a posição na planilha enviada (1 = primeira). */
  sem_email?: { linha: number; nome: string }[];
  /** Cadastradas; o e-mail de acesso ainda estava sendo enviado quando a resposta saiu. */
  email_pendente?: { linha: number; nome: string }[];
}

export interface SindicoOption {
  id_user: number;
  nome: string;
  email: string | null;
}

// === Tipos da resposta de GET /:id/atividade =====================
// Itens são "shallow" — só os campos que a UI precisa, sem joins pesados.

export interface MoradorVisita {
  id: number;
  nome: string;
  doc_identificacao: string | null;
  foto_pessoa: string | null;
  is_visitante: number | null;
  is_prestador: number | null;
  data_hora_inicio: string | null;
  data_hora_termino: string | null;
  data_entrada: string | null;
  data_saida: string | null;
  codigo_acesso: string | null;
  created_at: string;
  apto: string | null;
  apto_bloco: string | null;
}

export interface MoradorEncomenda {
  id: number;
  descricao: string;
  destinatario_apto: string;
  destinatario_bloco: string | null;
  recebido_de: string | null;
  recebido_em: string;
  retirado_em: string | null;
  retirado_por: string | null;
  status: string;
  foto_volume: string | null;
  recebidoPor?: { name: string | null } | null;
  entreguePor?: { name: string | null } | null;
}

export interface MoradorOcorrencia {
  id: number;
  descricao: string | null;
  status: string;
  resposta: string | null;
  resposta_at: string | null;
  created_at: string;
  categoria?: { nome: string } | null;
}

export interface MoradorAcesso {
  id: number;
  id_device: number;
  tipo_dispositivo: string;
  evento: string;
  confianca: number | null;
  timestamp: string;
  terminalNome: string;
  terminalTipo: string;
}

export interface MoradorAtividadeStats {
  visitasNoLocal: number;
  visitasAgendadas: number;
  visitasHistorico: number;
  encomendasAguardando: number;
  encomendasEntregues: number;
  ocorrenciasPendentes: number;
  ocorrenciasResolvidas: number;
  totalAcessos: number;
}

export interface MoradorAtividade {
  visitas: MoradorVisita[];
  encomendas: MoradorEncomenda[];
  ocorrencias: MoradorOcorrencia[];
  acessos: MoradorAcesso[];
  stats: MoradorAtividadeStats;
}
