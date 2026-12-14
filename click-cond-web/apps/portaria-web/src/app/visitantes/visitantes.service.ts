import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { CreateVisitante, Visitante } from './visitante.model';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';

/**
 * Prazo do pedido de autorização ao morador — o mesmo da API
 * (`AUTORIZACAO_EXPIRACAO_MS`) e do card ao vivo. Único ponto no front.
 */
export const AUTORIZACAO_EXPIRACAO_MS = 10 * 60 * 1000;
/** Sem resposta há esse tempo: a portaria já pode agir sem esperar o morador. */
export const AUTORIZACAO_SEM_RESPOSTA_MS = 3 * 60 * 1000;

export interface VisitanteTimelineEntry {
  evento: 'entrada' | 'saida' | 'negado';
  timestamp: string;
  /** 'facial' | 'pin' e, no caminho Pessoas/Visitas, os do interfone e a credencial (common/entrada-interfone.util.ts da API). */
  metodo: 'facial' | 'pin' | 'credencial' | 'delivery' | 'portaria_virtual' | 'portaria_interfone' | 'morador_interfone';
  metodoLabel: string;
  confianca?: number;
  terminalNome?: string;
  idApartamento?: number;
  blocoApto?: string;
  idVisitanteRegistro: number;
  observacao?: string;
}

export interface VisitanteDetalhes {
  visitante: {
    id: number;
    /** Id da Pessoa (caminho Pessoas/Visitas); no legado não vem e a chave é o `id`. */
    id_pessoa?: number | null;
    nome: string;
    doc_identificacao: string | null;
    foto_pessoa: string | null;
    foto_documento: string | null;
    is_visitante: number | null;
    is_prestador: number | null;
    id_apartamento: number;
    blocoAptoAtual: string | null;
    face_id: string | null;
    face_sync_status: string | null;
    condominio: {
      nome: string;
      enderecoRel: {
        cep: string | null;
        rua: string | null;
        numero: string | null;
        complemento: string | null;
        bairro: string | null;
        cidade: string | null;
        uf: string | null;
      } | null;
    } | null;
    criadoPor: string | null;
    data_hora_inicio: string | null;
    data_hora_termino: string | null;
    codigo_acesso: string | null;
    temPinAtivo?: boolean;
    data_entrada: string | null;
    data_saida: string | null;
    tag_rfid: string | null;
    dias_semana?: string | null;
    /** Janela da visita de onde vieram os dias_semana (só para o rótulo "recorrente"). */
    dias_semana_inicio?: string | null;
    dias_semana_termino?: string | null;
    categorias?: string | null;
    bloqueado?: number;
    created_at: string;
    // Vaga vinculada (o morador reservou vaga p/ o carro do visitante).
    vaga?: {
      morador: string | null;
      placa: string | null;
      inicio: string | null;
      fim: string | null;
    } | null;
  };
  stats: {
    totalEntradas: number;
    totalSaidas: number;
    totalNegados: number;
    primeiraVisita: string | null;
    ultimaVisita: string | null;
    acessosFaciais: number;
    acessosPin: number;
    tempoMedioMs: number | null;
    permanenciaCount: number;
    apartamentosVisitados: {
      id: number;
      blocoApto: string;
      apto?: string;
      bloco?: string | null;
      visitas: number;
      autorizadoPor?: string | null;
      ultimaVisita?: string | null;
      primeiraVisita?: string | null;
    }[];
  };
  timeline: VisitanteTimelineEntry[];
}

export interface PessoaEncontrada {
  id: number;
  nome: string;
  doc_identificacao: string | null;
  foto_pessoa: string | null;
  foto_documento: string | null;
  face_id: string | null;
  face_sync_status: string | null;
  face_enrolled_at: string | null;
  totalVisitasAnteriores: number;
  bloqueado?: number;
}

export interface ApartamentoVisitado {
  id: number;
  label: string;
  visitanteId?: number;
  liberado?: boolean;
  /** Autorização do morador vencida numa visita ainda não usada: o check-in seria recusado. */
  autorizacao_expirada?: boolean;
  /** Pedido ao morador sem resposta além do prazo (10 min). */
  pedido_expirado?: boolean;
  auth_status?: 'pendente' | 'autorizado' | 'negado' | null;
  auth_solicitado_em?: string | null;
  auth_respondido_em?: string | null;
  temPinAtivo?: boolean;
  /** Liberado com a janela ainda por começar (a linha mostra "Agendado"). */
  agendado?: boolean;
  noLocal?: boolean;
  data_entrada?: string | null;
  data_saida?: string | null;
}

/** 1 pessoa = 1 linha. Substitui Visitante[] na página /visitantes. */
export interface Pessoa {
  // id da VISITA principal (compatível com endpoints antigos). `null` quando a
  // pessoa não tem visita — use `id_pessoa` (chavePessoa) para identificá-la.
  id: number | null;
  // Id da Pessoa (tabela `pessoas`), quando o backend já está na migração
  // Pessoas/Visitas. `id` acima é o id da VISITA principal — ambíguo para
  // endpoints que operam sobre a pessoa inteira (removerPessoa/
  // atualizarPessoa). Ausente quando o backend ainda serve a lista pelo
  // caminho legado (Visitantes) — nesse caso `id` já é o identificador certo
  // para esses mesmos endpoints, então o fallback `id_pessoa ?? id` cobre os
  // dois modos.
  id_pessoa?: number;
  /** Algum apartamento com autorização do morador vencida (ver ApartamentoVisitado). */
  autorizacao_expirada?: boolean;
  /** Pedido ao morador sem resposta além do prazo, sem nada valendo na pessoa. */
  pedido_expirado?: boolean;
  nome: string;
  doc_identificacao: string | null;
  /** 'ia' = CPF dito à portaria virtual, não conferido (selo "informado à IA"); null = digitado por gente. */
  doc_origem?: string | null;
  foto_pessoa: string | null;
  foto_documento: string | null;
  is_visitante: number | null;
  is_prestador: number | null;
  face_id: string | null;
  face_sync_status: string | null;

  noLocal: boolean;
  temPinAtivo: boolean;
  statusLabel: 'No condomínio' | 'Liberado' | 'Agendado' | 'Histórico';
  liberado?: number;

  totalVisitas: number;
  visitasAnteriores: number;
  apartamentosVisitados: ApartamentoVisitado[];

  id_apartamento: number;
  apartamentoAtual: string | null;

  // tag_rfid herdada do registro principal (não é alias — é dado real)
  tag_rfid?: string | null;
  dias_semana?: string | null;
  /** Janela da visita de onde vieram os dias_semana (só para o rótulo "recorrente"). */
  dias_semana_inicio?: string | null;
  dias_semana_termino?: string | null;
  categorias?: string | null;

  ultEntrada: string | null;
  ultSaida: string | null;
  data_entrada: string | null;
  data_saida: string | null;
  data_hora_inicio: string | null;
  data_hora_termino: string | null;
  codigo_acesso: string | null;

  created_at: string;
  bloqueado?: number;

  // Portaria remota: estado da autorização em tempo real.
  auth_status?: 'pendente' | 'autorizado' | 'negado' | null;
  auth_solicitado_em?: string | null;
  auth_respondido_em?: string | null;

  // Vaga vinculada (morador reservou vaga p/ o carro do visitante).
  temVaga?: boolean;
  vagaMorador?: string | null;
}

@Injectable({ providedIn: 'root' })
export class VisitantesService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get base() {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    return `${API_BASE}/condominios/${cid}/visitantes`;
  }

  /**
   * Lista bruta de TODOS os registros de visita (não agrega por pessoa).
   * Usado por componentes externos que precisam de pickers — ex:
   * /prestadores/relacionar-visita, /simulador-dispositivos. NÃO usar na
   * página principal /visitantes (use listarPessoas, agregado por pessoa).
   */
  list(search?: string): Observable<Visitante[]> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);
    return this.http.get<Visitante[]>(this.base, { params });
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

  /**
   * Cria um cadastro novo (pessoa + 1ª visita ao mesmo tempo). Mapeia para
   * POST /condominios/:id/visitantes — quando o operador cadastra uma
   * pessoa que NÃO existe no condomínio.
   *
   * Para reutilizar identidade de pessoa já cadastrada, prefira
   * novaVisitaPessoa() — endpoint dedicado que herda foto/face_id.
   */
  create(dto: CreateVisitante): Observable<Visitante> {
    return this.http.post<Visitante>(this.base, dto);
  }

  detalhes(id: number): Observable<VisitanteDetalhes> {
    return this.http.get<VisitanteDetalhes>(`${this.base}/${id}/detalhes`);
  }

  buscarPessoa(doc?: string, nome?: string): Observable<PessoaEncontrada | null> {
    let params = new HttpParams();
    if (doc) params = params.set('doc', doc);
    if (nome) params = params.set('nome', nome);
    return this.http.get<PessoaEncontrada | null>(`${this.base}/buscar/pessoa`, { params });
  }

  listarPessoas(search?: string): Observable<Pessoa[]> {
    let params = new HttpParams();
    if (search) params = params.set('search', search);
    return this.http.get<Pessoa[]>(`${this.base}/pessoas`, { params });
  }

  /**
   * Documento cheio da pessoa (`chavePessoa`: id da Pessoa, ou da visita no legado). A lista
   * vem mascarada e esta rota registra a consulta na auditoria.
   */
  revelarDocumento(idPessoa: number): Observable<{ documento: string | null }> {
    return this.http.get<{ documento: string | null }>(`${this.base}/pessoas/${idPessoa}/documento`);
  }

  novaVisitaPessoa(
    idRef: number,
    /** `dias_semana`: 'seg,qua' (vazio = todos os dias; ausente = a API herda os da última visita). */
    dto: { id_apartamento: number; data_hora_inicio?: string; data_hora_termino?: string; dias_semana?: string },
  ): Observable<Visitante> {
    return this.http.post<Visitante>(`${this.base}/pessoa/${idRef}/nova-visita`, dto);
  }

  atualizarPessoa(
    idRef: number,
    dto: Partial<{
      nome: string;
      doc_identificacao: string;
      foto_pessoa: string;
      foto_documento: string;
      is_visitante: number;
      is_prestador: number;
      tag_rfid: string | null;
      dias_semana?: string | null;
      categorias?: string | null;
      bloqueado?: number;
      consentimento_biometria?: boolean;
    }>,
  ): Observable<{ ok: boolean; atualizados: number }> {
    return this.http.put<{ ok: boolean; atualizados: number }>(`${this.base}/pessoa/${idRef}`, dto);
  }

  removerPessoa(idRef: number): Observable<{ ok: boolean; removidos: number }> {
    return this.http.delete<{ ok: boolean; removidos: number }>(`${this.base}/pessoa/${idRef}`);
  }

  validarCodigo(codigo: string): Observable<any> {
    const cid = this.auth.porteiroInfo()?.id_condominio ?? 1;
    // O PIN é mostrado como "123-456": tira hífen, espaço e ponto (Dashboard e Visitantes).
    const pin = (codigo ?? '').replace(/[\s.\-]/g, '');
    return this.http.get<any>(`${API_BASE}/visitantes/validar/${encodeURIComponent(pin)}`, {
      params: new HttpParams().set('id_condominio', cid.toString())
    });
  }

  /**
   * `esperado`: o auth_status da unidade que a tela viu ao abrir o modal. Se o
   * morador negou depois disso, a API responde 409 em vez de passar por cima.
   */
  checkIn(id: number, idApartamento?: number, esperado?: string | null): Observable<any> {
    return this.http.post<any>(`${API_BASE}/visitantes/check-in`, {
      id,
      id_apartamento: idApartamento,
      ...(esperado !== undefined && { esperado }),
    });
  }

  /** `esperado`: como no checkIn — negativa que a tela não viu dá 409. */
  liberar(id: number, idApartamento?: number, esperado?: string | null): Observable<any> {
    return this.http.post<any>(`${API_BASE}/visitantes/liberar`, {
      id,
      id_apartamento: idApartamento,
      ...(esperado !== undefined && { esperado }),
    });
  }

  checkOut(id: number): Observable<any> {
    return this.http.post<any>(`${API_BASE}/visitantes/check-out`, { id });
  }

  /**
   * Portaria remota: pede autorização ao morador (deixa o visitante pendente).
   * idApartamento (opcional) redireciona o pedido para outro apto/bloco.
   */
  /** Resposta: `{ ok, avisados }` — `avisados: 0` = ninguém da unidade recebeu o pedido. */
  solicitarAutorizacao(id: number, idApartamento?: number): Observable<{ ok: boolean; avisados?: number }> {
    return this.http.post<any>(
      `${API_BASE}/visitantes/${id}/solicitar-autorizacao`,
      idApartamento ? { id_apartamento: idApartamento } : {},
    );
  }
}
