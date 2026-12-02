export interface Visitante {
  id: number;
  nome: string;
  doc_identificacao: string | null;
  data_hora_inicio: string | null;
  data_hora_termino: string | null;
  data_entrada: string | null;
  data_saida: string | null;
  is_visitante: number;
  is_prestador: number;
  id_apartamento: number;
  id_condominio: number;
  apto?: string;
  apto_bloco?: string;
  codigo_acesso?: string | null;
  foto_pessoa?: string | null;
  foto_documento?: string | null;
  face_id?: string | null;
  face_sync_status?: string | null;
  tag_rfid?: string | null;
  dias_semana?: string | null;
  /** Janela da visita de onde vieram os dias_semana (só para o rótulo "recorrente"). */
  dias_semana_inicio?: string | null;
  dias_semana_termino?: string | null;
  categorias?: string | null;
  bloqueado?: number;
  created_at: string;
}

export interface CreateVisitante {
  nome: string;
  doc_identificacao?: string;
  data_hora_inicio?: string;
  data_hora_termino?: string;
  is_visitante?: number;
  is_prestador?: number;
  id_apartamento: number;
  foto_pessoa?: string | null;
  foto_documento?: string | null;
  tag_rfid?: string;
  dias_semana?: string;
  categorias?: string;
  bloqueado?: number;
  /** "Cadastrar e pedir autorização": nasce sem liberação e o pedido vai ao morador. */
  pedir_autorizacao?: boolean;
  /** Declaração de biometria do titular (gravada pela API com o id da Pessoa, antes do sync). */
  consentimento_biometria?: boolean;
}
