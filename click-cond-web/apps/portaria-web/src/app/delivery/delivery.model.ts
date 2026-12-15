export type DeliveryStatus =
  | 'AGENDADA'
  | 'CHEGOU'
  | 'AGUARDANDO_AUTORIZACAO'
  | 'AUTORIZADA'
  | 'RETIRADA_NA_PORTARIA'
  | 'CONCLUIDA'
  | 'CANCELADA'
  | 'RECUSADA';

export type EntregadorStatus = 'ATIVO' | 'BLOQUEADO';

export interface DeliveryVeiculo {
  id?: number;
  tipo?: string | null;
  placa?: string | null;
  modelo?: string | null;
  cor?: string | null;
}

export interface DeliveryEntregador {
  id: number;
  nome: string;
  telefone?: string | null;
  documento?: string | null;
  plataforma?: string | null;
  status: EntregadorStatus;
  motivo_bloqueio?: string | null;
  veiculos: DeliveryVeiculo[];
}

export interface DeliveryEvento {
  id: number;
  status_anterior?: DeliveryStatus | null;
  status_novo: DeliveryStatus;
  autor_nome?: string | null;
  /** Calculado pela API; opcional (eventos antigos/respostas sem o campo). */
  autor_papel?: 'morador' | 'portaria' | 'sistema' | 'autoatendimento' | null;
  mensagem?: string | null;
  created_at: string;
}

/**
 * Pedido de portão mais recente do atendimento (autoatendimento do
 * entregador pelo QR). `foto` é link assinado e temporário do bucket privado.
 */
export interface DeliveryPedidoPortao {
  nome: string;
  plataforma?: string | null;
  foto?: string | null;
  /** pendente | liberado | vou_buscar | recusado | expirado */
  status: string;
  /** Nome do aparelho do QR lido. */
  portao: string;
  aberto_em?: string | null;
  saida_aberta_em?: string | null;
}

/** Chamada do interfone em que a entrega foi liberada (bancada 01/12). */
export interface DeliveryEntradaInterfone {
  foto?: string | null;
  /** Nome do facial da chamada. */
  portao?: string | null;
  /**
   * Onda final (M3): o atendimento foi liberado pelo interfone (evento de liberação da chamada). false: só a chamada
   * ligada (registrado pela portaria com a ligação ao facial). Ausente (API antiga): decide a origem.
   */
  liberada?: boolean;
}

/** Configuração do autoatendimento de entregas do condomínio. */
export interface ConfigAutoatendimento {
  habilitado: boolean;
  /** HH:MM; os dois nulos = dia inteiro. */
  inicio: string | null;
  fim: string | null;
}

export interface DeliveryAtendimento {
  id: number;
  status: DeliveryStatus;
  /** Só na resposta do registro pela portaria: a chegada entrou no aviso aberto do morador. */
  juntado_ao_aviso?: boolean;
  estabelecimento?: string | null;
  nome_entregador?: string | null;
  telefone_entregador?: string | null;
  modo_entrega: 'UNIDADE' | 'PORTARIA';
  observacao_morador?: string | null;
  /** Horário previsto informado pelo morador no aviso. */
  previsao_em?: string | null;
  motivo?: string | null;
  apartamento: { id: number; bloco?: string | null; apto: string };
  entregador?: DeliveryEntregador | null;
  eventos: DeliveryEvento[];
  created_at: string;
  chegou_em?: string | null;
  autorizado_em?: string | null;
  concluido_em?: string | null;
  cancelado_em?: string | null;
  recusado_em?: string | null;
  updated_at?: string | null;
  /** Só na resposta do "Pedir autorização": quantos da unidade podem receber o pedido. */
  avisados?: number;
  /** De onde veio o atendimento: a portaria/o aviso do morador, o QR do portão ou uma chamada do interfone. */
  origem?: 'portaria' | 'autoatendimento' | 'interfone';
  pedido_portao?: DeliveryPedidoPortao | null;
  /**
   * Entrega liberada numa chamada do interfone (portaria virtual, morador ou porteiro na chamada):
   * a foto da chamada (link assinado; some com a retenção) e o portão. null nos demais.
   */
  entrada_interfone?: DeliveryEntradaInterfone | null;
  /** Só em AGUARDANDO_AUTORIZACAO na lista do operador: true = ninguém da unidade tem o app. Ausente = não se sabe. */
  sem_app?: boolean;
}

export interface CriarEntregadorDelivery {
  nome: string;
  telefone?: string;
  documento?: string;
  plataforma?: string;
  veiculo?: Omit<DeliveryVeiculo, 'id'>;
}

/** Entrega sem aviso do morador, registrada pela portaria (POST /delivery/portaria). */
export interface RegistrarEntregaDelivery {
  id_apartamento: number;
  id_entregador: number;
  plataforma?: string;
  observacao?: string;
  modo_entrega: 'UNIDADE' | 'PORTARIA';
  /** Ligação ao facial feita pelo "Entregador chegou": a entrega fica ligada à chamada (foto e portão no detalhe). */
  id_chamada_interfone?: number;
}

/** Unidade do condomínio para o seletor (o mesmo cadastro usado em Encomendas). */
export interface UnidadeDelivery {
  id: number;
  bloco: string | null;
  apto: string;
}

export interface AtualizarEntregadorDelivery extends Partial<Omit<CriarEntregadorDelivery, 'veiculo'>> {
  status?: EntregadorStatus;
  motivo_bloqueio?: string;
  veiculo?: Omit<DeliveryVeiculo, 'id'> | null;
}

export interface DeliveryResumo {
  ativos: Partial<Record<DeliveryStatus, number>>;
  periodo: { de: string; ate: string; CONCLUIDA: number; CANCELADA: number; RECUSADA: number; total: number };
  tempo_medio_atendimento_min: number | null;
}
