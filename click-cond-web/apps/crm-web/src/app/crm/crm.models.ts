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
  /** 'portaria' | 'crm' | 'sistema' (chamado automático, ex.: facial offline). Ausente em API antiga. */
  origem?: string | null;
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

// ── Suporte remoto (aba Suporte do condomínio) ──
export type NaturezaSuporte = 'le' | 'age';
export type ConfirmacaoSuporte = 'nenhuma' | 'simples' | 'digitar_nome';

export interface AcaoCatalogoSuporte {
  id: string;
  titulo: string;
  descricao: string;
  alvo: 'agente' | 'aparelho' | 'condominio';
  natureza: NaturezaSuporte;
  quemPode: string[];
  confirmacao: ConfirmacaoSuporte;
  args?: Record<string, unknown>;
}

export interface DisponibilidadeAcaoSuporte {
  id: string;
  disponivel: boolean;
  motivo?: string;
}

export interface AparelhoSuporte {
  id: number;
  nome: string;
  fabricante: string;
  modelo: string | null;
  ip: string;
  tipo: string;
  ativo: boolean;
  online: boolean | null;
  agenteConectado: boolean;
  ouvinteAtivo: boolean | null;
  ultimoErro: string | null;
  relogioDesvioS: number | null;
  acoes: DisponibilidadeAcaoSuporte[];
}

export interface EstadoSuporte {
  condominioAtivo: boolean;
  agente: {
    online: boolean;
    ultimoPollEm: string | null;
    versao: string | null;
    so: string | null;
    iniciadoEm: string | null;
    eventosPendentes: number | null;
    atualizacao: unknown;
    falaSuporte: boolean | null;
  };
  aparelhos: AparelhoSuporte[];
  acoesAgente: DisponibilidadeAcaoSuporte[];
}

export type StatusPedidoSuporte = 'pendente' | 'entregue' | 'concluido' | 'falhou' | 'expirado';

export interface PedidoSuporte {
  id: string;
  id_condominio: number;
  id_device: number | null;
  acao: string;
  args: any;
  status: StatusPedidoSuporte;
  resultado: any;
  erro: string | null;
  solicitante_nome: string;
  criado_em: string;
  concluido_em: string | null;
}

export interface CorpoPedidoSuporte {
  acao: string;
  id_device?: number;
  args?: object;
  confirmado?: boolean;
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
  ia_ativa?: boolean;
  pediu_atendente_em?: string | null;
  /** Quando a portaria arquivou a conversa (Nova conversa/Arquivar no console). */
  arquivada_em?: string | null;
}

export interface AtendimentoConversa extends Omit<AtendimentoResumo, 'condominio_nome' | 'rota' | 'esperando_desde' | 'nao_lidas'> {
  aberta_por_id: number | null;
  atendente_id: number | null;
  contexto: { rota?: string; versao_console?: string; navegador?: string; erros?: string[]; agente_online?: boolean | null } | null;
  causa: string | null;
  como_resolveu: string | null;
  resolvida_em: string | null;
}

/** Espelho de diagnostico.tipos.ts da API (o CRM não importa código da API). `resolveu` só existe se alguém respondeu. */
export interface VerificacaoDiag {
  codigo: string;
  titulo: string;
  estado: 'ok' | 'problema' | 'alerta' | 'nao_se_aplica' | 'nao_verificado';
  texto: string;
  detalhe?: string;
}
export interface CorrecaoDiag {
  id: string;
  codigo: string;
  titulo: string;
  autonomia: 'sozinha' | 'confirmar' | 'guia' | 'escalar';
  soSindico: boolean;
  roteiroId?: string;
  /** Texto da confirmação antes de aplicar (ação que não se desfaz, ex.: tirar a foto). A API exige `confirmado`. */
  confirmacao?: string;
  estado: 'oferecida' | 'aplicada' | 'falhou';
  texto?: string;
}
export interface ExecucaoDiag {
  id: string;
  ficha: string;
  rotulo: string;
  verificacoes: VerificacaoDiag[];
  achados: string[];
  correcoes: CorrecaoDiag[];
  duracaoMs: number;
  resolveu?: boolean | null;
}

export interface AtendimentoMensagem {
  id: number;
  id_conversa: number;
  autor_tipo: 'porteiro' | 'sindico' | 'operadora' | 'sistema' | 'ia' | string;
  autor_nome: string;
  tipo?: 'texto' | 'sistema' | 'guia' | string;
  texto: string;
  dados?: { roteiro_id?: string; execucao?: ExecucaoDiag } | string | null;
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

// ── Placar da IA de diagnóstico (GET crm/diagnostico/placar; espelho de diagnostico/placar.service.ts da API) ──

export type ParadaVarredura = 'fim' | 'teto' | 'tempo' | 'teto_dia' | 'desligada' | 'erro';

export interface PlacarFicha {
  ficha: string;
  execucoes: number;
  comProblema: number;
  sucesso: number;
  falha: number;
  semRetorno: number;
  voltaram: number;
  taxa: number | null;
  achadoMaisComum: { codigo: string; titulo: string; vezes: number } | null;
  nuncaEncontra: Array<{ codigo: string; titulo: string; rodou: number }>;
  maisFalhaAoRodar: Array<{ codigo: string; titulo: string; naoVerificadoPct: number }>;
}

export interface PlacarCorrecao {
  ficha: string;
  codigo: string;
  titulo: string;
  oferecida: number;
  aplicada: number;
  falhou: number;
  sucesso: number;
  falha: number;
  voltou: number;
  taxa: number | null;
}

export interface PlacarDiagnostico {
  periodo: { dias: number; de: string; ate: string; cortado: boolean };
  definicoes: string[];
  origens: { chat: number; painel: number; chamado: number; outra: number };
  fichas: PlacarFicha[];
  correcoes: PlacarCorrecao[];
  condominios: Array<{ id: number; nome: string; execucoes: number; comProblema: number; chamadosAutomaticos: number; achadoMaisComum: string | null }>;
  aparelhos: Array<{ id: number; nome: string; idCondominio: number; condominio: string; offline: number; chamadosAutomaticos: number }>;
  custo: {
    /** Com filtro por condomínio: 'condominio', e `rekognition`/`estimativaUsd` não vêm (os contadores são globais). */
    escopo: 'global' | 'condominio';
    rekognition?: Array<{ dia: string; origem: string; imagens: number }>;
    estimativaUsd?: number;
    varreduras: number;
    varredurasPorParada: Partial<Record<ParadaVarredura, number>>;
  };
}

/** Execução ligada a um chamado (GET crm/diagnostico/ocorrencias/:id). */
export interface ExecucaoDoChamado extends ExecucaoDiag {
  criadaEm: string;
  origem: string | null;
  voltouEm: string | null;
}
