import { EstagioCrm } from './crm.service';
import type { ModoAnexo } from './impostos/simples-nacional';

/** Fatura no formato de exibição do CRM (derivada de CrmFatura do backend). */
export interface Fatura {
  id: string;          // identificador de exibição (FT-MM-YYYY-cliente)
  dbId: number;        // id real em Crm_Faturas — usado na baixa/cobrança
  clienteId: number;
  condominio: string;
  referencia: string;
  valor: number;
  vencimento: string;
  metodoPagamento: string;
  status: 'paga' | 'pendente' | 'vencida';
  dataPagamento: string | null;
  baixaPor: string | null;
  baixaMotivo: string | null;
  estimada: boolean;
}

export type StatusFatura = 'todos' | 'paga' | 'pendente' | 'vencida';
export type EstagioFiltro = 'todos' | EstagioCrm;
export type Ordenacao = 'mrr' | 'health' | 'nome' | 'vencimento';

/** Campos editáveis do condomínio no drawer (enviados ao PUT /crm/clientes/:id). */
export interface ClienteEdicao {
  nome: string;
  identificacao: string;
  plano: string;
  totalApartamentos: number;
  mrr: number;
  vencimento: string;
  sindicoNome: string;
  sindicoEmail: string;
  sindicoTelefone: string;
}

export interface Morador {
  id: number;
  nome: string;
  documento: string | null;
  email: string | null;
  telefone: string | null;
  tipo: string;
  bloco: string | null;
  apartamento: string | null;
  id_apartamento: number | null;
  id_condominio: number;
  photo: string | null;
  face_id: string | null;
  face_sync_status: string | null;
}

export interface Apartamento {
  id: number;
  apto: string;
  bloco: string | null;
  id_condominio: number;
}

export interface OcorrenciaCategoria {
  nome: string;
}

export interface Ocorrencia {
  id: number;
  descricao: string;
  resposta: string | null;
  resposta_at: string | null;
  status: string;
  created_at: string;
  categoria: OcorrenciaCategoria | null;
  condominio: { nome: string } | null;
  criadoPor: { name: string } | null;
}

export interface ChatMensagem {
  id: number;
  mensagem: string;
  created_at: string;
  usuario: { name: string; is_sindico: number } | null;
}

export interface ConfigAutomacoes {
  triggerPreVencimento: boolean;
  diasPreVencimento: number;
  templatePreVencimento: string;
  triggerVencimento: boolean;
  templateVencimento: string;
  triggerPosVencimento: boolean;
  diasPosVencimento: number;
  templatePosVencimento: string;
}

export interface ConfigPlano {
  plano: string;
  sistema: string;
  valorBase: number;
  valorPorUH: number;
}

export interface GatewaysStatus {
  zapi: boolean;
}

export interface DisparoView {
  data: string;
  condominio: string;
  tipo: string;
  status: string;
  telefone: string | null;
  erroMsg: string | null;
}

export interface LogWebhook {
  data: string;
  origem: string;
  evento: string;
  status: string;
  payload: string;
}

export interface BaixaManualMetadata {
  metodo: string;
  dataPagamento: string;
  valorPago: number;
  obs: string;
}

/** Configuração do cálculo de impostos (Simples Nacional), guardada em /crm/config. */
export interface ConfigImposto {
  modoAnexo: ModoAnexo;
  folhaMensal: number;
  inicioAtividade: string | null; // 'MM/AAAA'
}

// ── Atendimento (chat de suporte "Pedir ajuda") ──

export interface AtendimentoResumo {
  id: number;
  id_condominio: number;
  condominio_nome: string | null;
  aberta_por_tipo: string;
  aberta_por_nome: string;
  status: 'aberta' | 'em_atendimento' | 'resolvida' | string;
  atendente_nome: string | null;
  rota: string | null;
  criada_em: string;
  atualizada_em: string;
  esperando_desde: string | null;
  nao_lidas: number;
  causa: string | null;
}

export interface AtendimentoConversa extends Omit<AtendimentoResumo, 'condominio_nome' | 'rota' | 'esperando_desde' | 'nao_lidas'> {
  aberta_por_id: number | null;
  atendente_id: number | null;
  contexto: { rota?: string; versao_console?: string; navegador?: string; erros?: string[]; agente_online?: boolean | null } | null;
  causa: string | null;
  como_resolveu: string | null;
  resolvida_em: string | null;
}

export interface AtendimentoMensagem {
  id: number;
  id_conversa: number;
  autor_tipo: 'porteiro' | 'sindico' | 'operadora' | 'sistema' | string;
  autor_nome: string;
  texto: string;
  criada_em: string;
  lida_em: string | null;
}

export interface AtendimentoDetalhe {
  conversa: AtendimentoConversa;
  mensagens: AtendimentoMensagem[];
}

export interface AtendimentoContagem {
  abertas: number;
  nao_lidas: number;
}
