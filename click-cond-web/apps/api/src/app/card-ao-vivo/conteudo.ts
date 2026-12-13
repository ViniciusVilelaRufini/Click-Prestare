import { AUTORIZACAO_EXPIRACAO_MS } from '../common/autorizacao-expiracao';
/**
 * Conteúdo do card ao vivo da portaria remota.
 *
 * As chaves de `ConteudoCard` são as do `CardPortariaAttributes.ContentState`
 * em Swift (ios/CardPortaria/CardPortariaAttributes.swift) e as que o app
 * Android lê do push de dados. Mudar um nome aqui exige mudar lá também: o
 * iOS descarta em silêncio um content-state que não decodifica.
 *
 * Datas viajam como epoch em SEGUNDOS (número): o JSONDecoder do ActivityKit
 * decodifica `Date` como segundos desde 2001, não 1970.
 */

export type FaseCard =
  // portaria remota
  | 'aguardando'
  | 'liberado'
  | 'entrou'
  | 'negado'
  | 'expirado'
  // delivery (`aguardando` é compartilhada: pedido de autorização)
  | 'chegou'
  | 'autorizado'
  | 'retirar'
  | 'entregue'
  | 'recusado';

/** Vida máxima do card de delivery (a Apple aceita até 8 h; a entrega dura minutos). */
export const DELIVERY_MAX_SEG = 7200;

export interface AlertaCard {
  titulo: string;
  corpo: string;
}

/** Janela de resposta do morador: o mesmo prazo da API (o morador não autoriza depois dele). */
export const JANELA_RESPOSTA_SEG = AUTORIZACAO_EXPIRACAO_MS / 1000;

export interface BaseCard {
  nome: string;
  isPrestador: boolean;
  bloco: string | null;
  apto: string | null;
  /** Quando o porteiro pediu (auth_solicitado_em). */
  solicitadoEm: Date;
  /** Condomínio do pedido: vai no push comum (o toque abre os pendentes dele). */
  idCondominio?: number | null;
  /** Texto do tipo quando não é Visitante/Prestador (pedido do portão: "Entrega"). */
  tipoTexto?: string;
  /** Prazo de resposta próprio (pedido do portão: 5 min); ausente = JANELA_RESPOSTA_SEG. */
  janelaSeg?: number;
}

export interface ConteudoCard {
  fase: FaseCard;
  nome: string;
  /** Portaria: "Visitante" | "Prestador". Delivery: o entregador ("Carlos · iFood" ou "Entregador"). */
  tipo: string;
  unidade: string;
  chegouEm: number;
  expiraEm: number;
  respondidoPor: string | null;
  voceRespondeu: boolean;
  pelaPortaria: boolean;
  horaResposta: number | null;
  horaEntrada: number | null;
  /** Delivery: miniatura da foto do entregador (base64); ausente = iniciais. */
  foto?: string;
  /** Delivery recusado: motivo informado. */
  motivo?: string | null;
  /**
   * Delivery pedido pelo entregador no QR do portão, ainda pendente: o app
   * novo troca os botões por VOU BUSCAR / LIBERAR ENTRADA. Ausente nos outros
   * casos (o push dos deliveries comuns sai idêntico ao de antes); app antigo
   * ignora a chave e mostra RECUSAR / AUTORIZAR.
   */
  portao?: boolean;
}

export interface AtributosCard {
  idCartao: string;
  idPedido: string;
  origem: string;
  /** Tema escolhido no app ("claro" | "escuro" | "sistema"); ausente = segue o aparelho. */
  tema?: TemaCard;
  /** Miniatura JPEG da foto do visitante em base64 (sem prefixo); ausente = iniciais. */
  foto?: string;
}

/** O APNs (Live Activity) e o FCM aceitam até 4 KB; margem para o envelope. */
export const LIMITE_PUSH_BYTES = 3900;

export function cabeNoPush(corpo: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(corpo), 'utf8') <= LIMITE_PUSH_BYTES;
}

export type TemaCard = 'claro' | 'escuro' | 'sistema';

/** Valor aceito do app; qualquer outra coisa vira null (segue o aparelho). */
export function temaValido(t: unknown): TemaCard | null {
  return t === 'claro' || t === 'escuro' || t === 'sistema' ? t : null;
}

export function epochSeg(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

/**
 * "Bloco A · Apto 106". O cadastro às vezes já traz a palavra ("Bloco A",
 * "Torre Norte", "Casa 4"): só põe "Bloco"/"Apto" na frente de valor que
 * começa por número ou é um código curto ("A", "12B").
 */
export function rotuloUnidade(bloco: string | null, apto: string | null): string {
  const partes: string[] = [];
  const b = (bloco ?? '').trim();
  const a = (apto ?? '').trim();
  if (b) partes.push(/^[A-Za-zÀ-ÿ]{2,}\s/.test(b) ? b : `Bloco ${b}`);
  if (a) partes.push(/^[A-Za-zÀ-ÿ]{2,}\s/.test(a) ? a : `Apto ${a}`);
  return partes.join(' · ');
}

export function montarConteudo(
  base: BaseCard,
  fase: FaseCard,
  extras: Partial<ConteudoCard> = {},
): ConteudoCard {
  const chegouEm = epochSeg(base.solicitadoEm);
  return {
    fase,
    nome: base.nome,
    tipo: base.tipoTexto ?? (base.isPrestador ? 'Prestador' : 'Visitante'),
    unidade: rotuloUnidade(base.bloco, base.apto),
    chegouEm,
    expiraEm: chegouEm + (base.janelaSeg ?? JANELA_RESPOSTA_SEG),
    respondidoPor: null,
    voceRespondeu: false,
    pelaPortaria: false,
    horaResposta: null,
    horaEntrada: null,
    ...extras,
  };
}

/** Título e corpo do alerta que acompanha a abertura do card (e o push comum). */
export function textoAlerta(c: Pick<ConteudoCard, 'tipo' | 'nome'>) {
  return {
    titulo: `${c.tipo} na portaria`,
    corpo: `${c.nome} quer entrar. Autorizar?`,
  };
}

/** Push-to-start (iOS 17.2+): abre o card com o app fechado. */
export function payloadInicio(c: ConteudoCard, attrs: AtributosCard, agora: number, alertaDado?: AlertaCard) {
  const alerta = alertaDado ?? textoAlerta(c);
  return {
    aps: {
      timestamp: agora,
      event: 'start',
      'content-state': c,
      'attributes-type': 'CardPortariaAttributes',
      attributes: attrs,
      // iOS 18+: pede ao sistema que emita o token de atualização deste card
      // (sem ele o iPhone não confirma e o card não recebe as fases).
      'input-push-token': 1,
      // Card AGUARDANDO perde o sentido depois da janela de resposta; o tique
      // do servidor manda EXPIRADO, isto é só a rede de segurança do iOS.
      'stale-date': c.expiraEm + 30,
      alert: { title: alerta.titulo, body: alerta.corpo, sound: 'default' },
      sound: 'default',
    },
  };
}

/** Atualização; com `alerta`, toca e mostra o aviso (pedido que exige o morador). */
export function payloadAtualizacao(c: ConteudoCard, agora: number, alerta?: AlertaCard | null) {
  return {
    aps: {
      timestamp: agora,
      event: 'update',
      'content-state': c,
      ...(alerta ? { alert: { title: alerta.titulo, body: alerta.corpo, sound: 'default' }, sound: 'default' } : {}),
    },
  };
}

/** Encerra o card mostrando `c` por `dismissalSeg` segundos (0 = some já). */
export function payloadFim(c: ConteudoCard, agora: number, dismissalSeg: number) {
  return {
    aps: {
      timestamp: agora,
      event: 'end',
      'content-state': c,
      'dismissal-date': agora + dismissalSeg,
    },
  };
}
