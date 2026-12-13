import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from '../shared/api.config';
import { AuthService } from '../auth/auth.service';
import { papelDoToken } from '../auth/papel';
import type { EstadoFaciaisInterfone } from '../interfone/interfone.api';

export interface TerminalFacial {
  id: number;
  id_condominio: number;
  nome: string;
  tipo: string;
  /** auto | entrada | saida */
  sentido: string;
  /** Confiança mínima (%) do reconhecimento; 0 = desligado. */
  confianca_minima: number;
  fabricante: string;
  modelo: string | null;
  ip: string;
  porta: number;
  api_user: string | null;
  api_password: string | null;
  /** Só vem para o síndico: a API omite o token para os demais operadores. */
  webhook_token?: string;
  ativo: number;
  ultima_sincr: string | null;
  /** Área de lazer monitorada por este terminal (opcional); conta a ocupação. */
  id_area_social: number | null;
  /** Controle de acesso por reserva da área vinculada (1 = só entra quem reservou). */
  controle_acesso_facial?: number;
  /**
   * Token do QR de entregas (autoatendimento do entregador no portão).
   * Preenchido = o aparelho aceita o autoatendimento. É público por natureza
   * (fica impresso no portão), por isso vem também para quem não é síndico.
   */
  token_entrega?: string | null;
  created_at: string;
  updated_at: string;
  /** Só no Guarita: há palavra de autorização gravada (a palavra em si nunca vem). */
  tem_palavra?: boolean;
  /** True se há um Agente Local fazendo polling deste device agora. */
  agent_online?: boolean;
  /**
   * Status do APARELHO na LAN, do heartbeat do agente:
   * true=online, false=offline, null/undefined=desconhecido (sem reporte recente).
   */
  device_online?: boolean | null;
}

/** PIN/QR no facial: o que o terminal aceita e os PINs recusados por conflito (IDs mascarados). */
export interface CredencialDoTerminal {
  pin_no_facial: 'id_e_senha' | 'so_pin' | 'nao_suportado';
  qr_no_facial: 'le' | 'nao_le';
  qr_forcado: 'le' | 'nao_le' | null;
  conflitos: { total: number; ids: string[] };
  /** O Agente Local do condomínio declarou `credencial_facial`? null = não se sabe (sem poll recente). */
  agente_credencial?: boolean | null;
  /** Texto para o síndico quando o agente é antigo (sem PIN/QR no facial). */
  aviso_agente?: string | null;
}

/** Resposta do agente a `modo_verificacao`. */
export interface ModoVerificacao {
  ok: boolean;
  error?: string;
  porUsuario?: boolean;
  aceitaSenhaCartao?: boolean;
}

export interface CreateTerminalFacial {
  nome: string;
  tipo?: string;
  sentido?: string;
  confianca_minima?: number;
  fabricante: string;
  modelo?: string;
  ip: string;
  porta?: number;
  api_user?: string;
  api_password?: string;
  id_area_social?: number | null;
  controle_acesso_facial?: number | boolean;
  mac?: string | null;
  numero_serie?: string | null;
}

/** Por que o "Testar Conexão" falhou (null = não falhou). */
export type MotivoTesteConexao =
  | 'agente_offline'
  | 'credencial_invalida'
  | 'sem_resposta'
  | 'recusado'
  | 'protocolo_inesperado'
  | 'marca_sem_http';

/** Resposta de `POST /facial/devices/:id/test`. A API antiga devolvia só
 *  `{ online }` — por isso o diagnóstico é todo opcional. */
export interface TesteConexao {
  online: boolean;
  motivo?: MotivoTesteConexao | null;
  /** Detalhe técnico (ex.: o erro de rede), quando houver. */
  detalhe?: string;
  /** Texto pronto para o operador. */
  mensagem?: string;
}

/** Um aparelho achado pela varredura da LAN do Agente Local (etapa 3). */
export interface AparelhoEncontrado {
  mac: string | null;
  ip: string;
  porta: number;
  fabricante: 'intelbras' | 'hikvision' | 'control_id';
  modelo: string | null;
  numero_serie: string | null;
  dhcp: boolean | null;
  validado_em_campo: boolean;
  /** DeviceClass do DHIP ('BSC'/'ASC…' = controle de acesso; outro = câmera/gravador); null = protocolo não informa. */
  classe: string | null;
  id_dispositivo: number | null;
}

/** Correção automática de IP: o aparelho já cadastrado mudou de IP na LAN
 *  (ex.: reserva DHCP nova) e o agente reconheceu pelo MAC. */
export interface AvisoIpCorrigido {
  id_dispositivo: number;
  nome: string;
  /** 'porta' quando só a porta HTTP mudou (de/para são portas). Ausente em avisos antigos = IP. */
  tipo?: 'ip' | 'porta';
  de: string;
  para: string;
  em: string;
}

export interface AcessoFacial {
  id: number;
  id_condominio: number;
  id_device: number;
  tipo_dispositivo: string;
  face_id: string;
  tipo_pessoa: string;
  id_pessoa: number | null;
  nome_pessoa: string;
  evento: string;
  confianca: number | null;
  timestamp: string;
  created_at: string;
}

export interface FacialSyncStatus {
  synced: number;
  pending: number;
  error: number;
  /** Moradores com foto que esperam o aceite da biometria no app (sem distinguir recusa). */
  aguardando_aceite?: number;
  semFoto: number;
  comFoto: number;
  total: number;
  running: boolean;
}

export interface FacialHealth {
  terminais: {
    total: number;
    offline: { id: number; nome: string }[];
    semReporteRecente: { id: number; nome: string }[];
  };
  agente: {
    online: boolean;
    lastSeenAt: string | null;
  };
  fantasmas: {
    ultimaVarreduraEm: string | null;
    terminaisVarridos: number;
    terminaisComFalha: { id: number; nome: string; erro: string }[];
    removidosHoje: number;
    eventosHoje: { em: string; descricao: string }[];
  };
}

/** Saúde de UM device, no formato que a telemetria do agente monta:
 *  `online` = último heartbeat (ping) do aparelho; `ouvinte_ativo` = a
 *  assinatura de eventos faciais está aberta (false para LPR/catraca). */
export interface AgentTelemetriaDispositivo {
  id: number;
  driver: string | null;
  online: boolean;
  ouvinte_ativo: boolean;
  ultimo_evento_em: string | null;
  ultimo_erro: string | null;
}

/**
 * Última telemetria do Agente Local (tarefa 7): versão, SO, saúde por
 * device e fila offline pendente. `versao_disponivel` vem `null` até a
 * tarefa 8 (checagem de versão nova) preenchê-la.
 */
export interface AgentTelemetria {
  recebido_em: string | null;
  versao: string | null;
  so: string | null;
  iniciado_em: string | null;
  dispositivos: AgentTelemetriaDispositivo[];
  eventos_pendentes: number | null;
  versao_disponivel: string | null;
  /** Em que pé está a auto-atualização; ausente/null em agente anterior à 2026.11.11.1 (ou API antiga). */
  atualizacao?: AgentAtualizacao | null;
}

export type EstadoAtualizacaoAgente =
  | 'ocioso'
  | 'verificando'
  | 'em_dia'
  | 'baixando'
  | 'instalando'
  | 'falhou'
  | 'indisponivel';

export interface AgentAtualizacao {
  estado: EstadoAtualizacaoAgente;
  versao_alvo: string | null;
  erro: string | null;
  /** Quando o agente entrou neste estado (ISO). */
  em: string;
}

export interface SyncPessoa {
  tipo: 'morador' | 'visitante';
  categoria: string; // morador | funcionario | visitante | prestador
  id: number;
  nome: string;
  tem_foto: boolean;
  status: 'synced' | 'error' | 'pending' | 'aguardando_aceite' | 'no_photo';
  motivo: string;
  /** Detalhe registrado pelo terminal/agente quando o envio falhou. */
  motivo_detalhado: string | null;
}

@Injectable({ providedIn: 'root' })
export class TerminaisFaciaisApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private get base() {
    return `${API_BASE}/facial`;
  }

  private get idCondominio(): number {
    return this.auth.porteiroInfo()?.id_condominio ?? 1;
  }

  list(): Observable<TerminalFacial[]> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<TerminalFacial[]>(`${this.base}/devices`, { params });
  }

  /** Resumo de saúde: terminais offline, status do agente, última varredura de rostos órfãos. */
  health(): Observable<FacialHealth> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<FacialHealth>(`${this.base}/health`, { params });
  }

  create(dto: CreateTerminalFacial): Observable<TerminalFacial> {
    return this.http.post<TerminalFacial>(`${this.base}/devices`, {
      ...dto,
      id_condominio: this.idCondominio,
    });
  }

  update(
    id: number,
    dto: Partial<CreateTerminalFacial> & { ativo?: number },
  ): Observable<TerminalFacial> {
    return this.http.put<TerminalFacial>(`${this.base}/devices/${id}`, dto);
  }

  remove(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(`${this.base}/devices/${id}`);
  }

  test(id: number): Observable<TesteConexao> {
    return this.http.post<TesteConexao>(
      `${this.base}/devices/${id}/test`,
      {},
    );
  }

  trigger(id: number): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(
      `${this.base}/devices/${id}/trigger`,
      {},
    );
  }

  /** Gera um webhook_token novo (o anterior é invalidado na hora). */
  rotateToken(id: number): Observable<{ ok: boolean; webhook_token: string }> {
    return this.http.post<{ ok: boolean; webhook_token: string }>(
      `${this.base}/devices/${id}/rotate-token`,
      {},
    );
  }

  syncMorador(id: number): Observable<any> {
    return this.http.post<any>(`${this.base}/sync/morador/${id}`, {});
  }

  syncVisitante(id: number): Observable<any> {
    return this.http.post<any>(`${this.base}/sync/visitante/${id}`, {});
  }

  /**
   * Envia rostos para os terminais faciais. Opcional: filtrar por categoria
   * (morador/visitante/prestador/funcionario) e/ou por terminais (deviceIds).
   * Sem filtros = todos para todos os terminais.
   */
  syncAll(
    categorias?: string[],
    deviceIds?: number[],
  ): Observable<{
    total?: number;
    started?: boolean;
    skipped?: boolean;
    reason?: string;
    alreadyRunning?: boolean;
  }> {
    let params = new HttpParams().set('id_condominio', this.idCondominio);
    if (categorias?.length) params = params.set('categorias', categorias.join(','));
    if (deviceIds?.length) params = params.set('deviceIds', deviceIds.join(','));
    return this.http.post<any>(`${this.base}/sync/all`, {}, { params });
  }

  /**
   * Remove rostos dos terminais faciais. Opcional: filtrar por categoria
   * e/ou por terminais (deviceIds).
   */
  unsyncAll(
    categorias?: string[],
    deviceIds?: number[],
    keepFaceId = true,
  ): Observable<{
    total?: number;
    started?: boolean;
    skipped?: boolean;
    reason?: string;
    alreadyRunning?: boolean;
  }> {
    let params = new HttpParams().set('id_condominio', this.idCondominio);
    if (categorias?.length) params = params.set('categorias', categorias.join(','));
    if (deviceIds?.length) params = params.set('deviceIds', deviceIds.join(','));
    if (keepFaceId) params = params.set('keepFaceId', 'true');
    return this.http.post<any>(`${this.base}/sync/clean`, {}, { params });
  }

  /** Contadores do progresso de sincronização facial dos moradores. */
  syncStatus(): Observable<FacialSyncStatus> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<FacialSyncStatus>(`${this.base}/sync/status`, {
      params,
    });
  }

  /** Lista por pessoa: quem está pendente/erro e por quê (com motivo legível). */
  syncPessoas(): Observable<SyncPessoa[]> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<SyncPessoa[]>(`${this.base}/sync/pessoas`, { params });
  }

  acessos(limit = 50): Observable<AcessoFacial[]> {
    const params = new HttpParams()
      .set('id_condominio', this.idCondominio)
      .set('limit', limit);
    return this.http.get<AcessoFacial[]>(`${this.base}/acessos`, { params });
  }

  /** Chave do agente do condomínio + URL de download do executável. */
  agentInfo(): Observable<{
    agent_token: string;
    download_url: string | null;
  }> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<{ agent_token: string; download_url: string | null }>(
      `${this.base}/agent/info`,
      { params },
    );
  }

  /** Última telemetria do agente (versão, SO, saúde por device, fila offline). */
  agentSaude(): Observable<AgentTelemetria> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<AgentTelemetria>(`${this.base}/agent/saude`, { params });
  }

  /** Pede ao agente que confira a versão já, sem esperar o ciclo de 6 h (o andamento chega via `agentSaude()`). */
  atualizarAgenteAgora(): Observable<{ ok: true; agente_online: boolean; suportado: boolean }> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.post<{ ok: true; agente_online: boolean; suportado: boolean }>(
      `${this.base}/agent/atualizar-agora`,
      {},
      { params },
    );
  }

  /** Últimos aparelhos achados pela varredura da LAN do agente + avisos de IP corrigido. */
  descobertos(): Observable<{
    recebido_em: string | null;
    achados: AparelhoEncontrado[];
    avisos: AvisoIpCorrigido[];
  }> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.get<{
      recebido_em: string | null;
      achados: AparelhoEncontrado[];
      avisos: AvisoIpCorrigido[];
    }>(`${this.base}/descobertos`, { params });
  }

  /** Pede ao agente uma nova varredura da LAN (assíncrono: resultado chega via `descobertos()`). */
  procurarDescobertos(): Observable<{ ok: true }> {
    const params = new HttpParams().set('id_condominio', this.idCondominio);
    return this.http.post<{ ok: true }>(`${this.base}/descobertos/procurar`, {}, { params });
  }

  /** Baixa o arquivo de config do agente já personalizado (.env ou instalar.bat). */
  downloadAgentConfig(format: 'env' | 'bat'): Observable<Blob> {
    const params = new HttpParams()
      .set('id_condominio', this.idCondominio)
      .set('format', format);
    return this.http.get(`${this.base}/agent/config`, {
      params,
      responseType: 'blob',
    });
  }

  /**
   * Cria ou troca o token do QR de entregas do aparelho (trocar invalida a
   * folha impressa). Só síndico; a API recusa aparelho que não abre.
   */
  gerarTokenEntrega(idDevice: number): Observable<{ token: string; url: string }> {
    return this.http.post<{ token: string; url: string }>(`${API_BASE}/entrega/portao/${idDevice}/token`, {});
  }

  /** Desliga o QR de entregas do aparelho. */
  removerTokenEntrega(idDevice: number): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${API_BASE}/entrega/portao/${idDevice}/token`);
  }

  /**
   * A sessão é de síndico (typeAccess do token)? É o critério da API
   * (assertSindicoEstrito) para o QR de entregas; a tela só evita mostrar um
   * botão que devolveria 403.
   */
  souSindico(): boolean {
    return papelDoToken(this.auth.token) === 'sindico';
  }

  /** "Usar como interfone": estado de cada facial (só síndico; a senha SIP nunca vem aqui). */
  estadoInterfone(): Observable<EstadoFaciaisInterfone> {
    return this.http.get<EstadoFaciaisInterfone>(`${API_BASE}/interfone/faciais/estado`);
  }

  credencialDoTerminal(idDevice: number): Observable<CredencialDoTerminal> {
    return this.http.get<CredencialDoTerminal>(`${API_BASE}/facial/devices/${idDevice}/credencial`);
  }

  definirQrNoFacial(idDevice: number, valor: 'le' | 'nao_le' | null): Observable<{ ok: boolean; qr_no_facial: string | null }> {
    return this.http.patch<{ ok: boolean; qr_no_facial: string | null }>(`${API_BASE}/facial/devices/${idDevice}/qr-no-facial`, { qr_no_facial: valor });
  }

  modoVerificacao(idDevice: number, acao: 'ler' | 'ajustar'): Observable<ModoVerificacao> {
    return this.http.post<ModoVerificacao>(`${API_BASE}/facial/devices/${idDevice}/modo-verificacao`, { acao });
  }

  /** Nome do condomínio da sessão, para a folha impressa. */
  nomeCondominio(): string {
    const nome = this.auth.porteiroInfo()?.condominio_nome || this.auth.condominioNome() || '';
    return nome === 'Carregando...' ? '' : nome;
  }

  snapshot(deviceId: number): Observable<{ foto: string }> {
    return this.http.post<{ foto: string }>(
      `${this.base}/devices/${deviceId}/snapshot`,
      {},
    );
  }
}
