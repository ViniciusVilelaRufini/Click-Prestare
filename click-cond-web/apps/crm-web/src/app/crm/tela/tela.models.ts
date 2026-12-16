/** Espelho de suporte-tela.service.ts da API (o CRM não importa código da API). Datas chegam em ISO. */
export type StatusTela = 'pedida' | 'ativa' | 'encerrada';

export interface SessaoTela {
  id: number;
  id_condominio: number;
  forma: string;
  origem: 'porteiro' | 'prestare' | string;
  id_conversa: number | null;
  alvo_tipo: 'funcionario_portaria' | 'sindico' | string;
  alvo_id: number | null;
  alvo_nome: string;
  alvo_socket: string;
  operador_id: number | null;
  operador_nome: string | null;
  status: StatusTela;
  controle: boolean;
  criada_em: string;
  inicio: string | null;
  teto_em: string | null;
  fim: string | null;
  encerrada_por: string | null;
  motivo_fim: string | null;
}

/** Console aberto no condomínio (presença no socket). */
export interface ConsoleAberto {
  socketId: string;
  tipo: 'funcionario_portaria' | 'sindico' | string;
  id: number;
  nome: string;
  rota?: string | null;
  desde?: string | null;
}

export interface ConsolesTela {
  acesso_direto: boolean;
  consoles: ConsoleAberto[];
}

/** `tela:estado` do socket. */
export interface EstadoTela {
  sid: number;
  status: StatusTela;
  controle: boolean;
  operadora: string | null;
  motivo?: string;
  /** Só em sessão de PC (forma B): o ajudante do computador. */
  pc?: EstadoAjudantePc;
}

/** Ajudante de tela do PC: ainda não entrou no socket, conectado, ou tela bloqueada/UAC. */
export type EstadoAjudantePc = 'aguardando' | 'conectado' | 'bloqueada';

/** PC da portaria com o ajudante de tela (telemetria recente do agente). */
export interface PcComAjudante {
  /** Sessão do Windows (≥ 1). */
  sessao: number;
  maquina: string;
  usuario: string;
  livre: boolean;
  bloqueada: boolean;
  desde: string | null;
  /** sid da sessão de PC aberta neste PC e sessão do Windows. */
  sessao_aberta: number | null;
}

/** `GET crm/suporte/tela/clientes/:id/pcs`. `habilitada` = interruptor "Tela inteira do computador". */
export interface PcsTela {
  acesso_direto: boolean;
  habilitada: boolean;
  agente_com_tela: boolean;
  pcs: PcComAjudante[];
}

export type TipoComandoPc = 'mover' | 'clicar' | 'rolar' | 'tecla' | 'texto' | 'destacar';
export type BotaoPc = 'esquerdo' | 'direito' | 'meio';

/** `tela:comando-pc`. x,y de 0 a 1 sobre a tela do PC. `rolar.delta` positivo = para baixo (como o deltaY). */
export interface ComandoPc {
  sid: number;
  tipo: TipoComandoPc;
  x?: number;
  y?: number;
  botao?: BotaoPc;
  duplo?: boolean;
  mods?: Array<'ctrl' | 'alt' | 'shift' | 'win'>;
  /** "processo — título" da janela sob o cursor (até 80): só para a auditoria do clique. */
  rotulo?: string;
  delta?: number;
  tecla?: string;
  texto?: string;
}

/** Meta do `tela:quadro` (o JPEG vem no 2º argumento). */
export interface MetaQuadroPc {
  sid: number;
  seq: number;
  x: number;
  y: number;
  w: number;
  h: number;
  larg: number;
  alt: number;
  completo: boolean;
}

/** `tela:cursor`. */
export interface CursorPc {
  sid: number;
  x: number;
  y: number;
  processo?: string;
  titulo?: string;
}

export type TipoComando = 'destacar' | 'clicar' | 'digitar' | 'rolar';

export interface ComandoTela {
  sid: number;
  tipo: TipoComando;
  alvo: number;
  valor?: string | { x: number; y: number };
  /** O que foi clicado (aria-label, title ou texto curto, até 60): só para a auditoria. Nunca o valor digitado. */
  rotulo?: string;
}

/** Ack dos eventos do socket. */
export interface RespostaTela {
  ok: boolean;
  erro?: string;
  estado?: EstadoTela;
}

/** Mensagem do 403 da chave do síndico (a API manda "o síndico desligou o acesso direto"). */
export const TEXTO_CHAVE_DESLIGADA = 'Acesso direto desligado pelo síndico';

/** O 403 do iniciar-pc que não é a chave do síndico (a API manda este texto). */
export const TEXTO_PC_NAO_LIBERADA = 'Tela inteira do computador não liberada neste condomínio';

/** Códigos estáveis dos 403 da tela (apps/api/src/app/suporte-tela/tela-pc.ts). */
export const CODIGO_PC_NAO_LIBERADA = 'tela_pc_nao_liberada';
export const CODIGO_ACESSO_DIRETO_DESLIGADO = 'acesso_direto_desligado';
/** Os textos exatos da API, para quando o `codigo` não vier (API antiga). */
const API_PC_NAO_LIBERADA = 'tela inteira do computador não liberada neste condomínio';
const API_CHAVE_DESLIGADA = 'o síndico desligou o acesso direto';

/** A mensagem da API (string ou lista), ou o padrão. */
export function mensagemDaApi(e: any, padrao: string): string {
  const m = e?.error?.message;
  if (typeof m === 'string' && m.trim()) return m;
  if (Array.isArray(m) && m.length) return m.join(' ');
  return padrao;
}

/**
 * Erro do `iniciar-pc`. No 403 vale o `codigo` da API (sem ele, só os textos exatos): liberação do CRM ou chave
 * do síndico (aí, só pelo pedido do porteiro). Qualquer outro 403 mostra a mensagem da API.
 */
export function erroTelaPc(e: any, padrao: string): string {
  if (Number(e?.status) === 403) {
    const codigo = typeof e?.error?.codigo === 'string' ? e.error.codigo : '';
    const m = String(e?.error?.message ?? '').trim();
    if (codigo === CODIGO_PC_NAO_LIBERADA || (!codigo && m === API_PC_NAO_LIBERADA)) return `${TEXTO_PC_NAO_LIBERADA}.`;
    if (codigo === CODIGO_ACESSO_DIRETO_DESLIGADO || (!codigo && m === API_CHAVE_DESLIGADA)) {
      return `${TEXTO_CHAVE_DESLIGADA}: use o pedido do porteiro.`;
    }
    return mensagemDaApi(e, padrao);
  }
  return erroTela(e, padrao);
}

/** Erro HTTP → texto para a operadora. 403 é sempre a chave do síndico. */
export function erroTela(e: any, padrao: string): string {
  if (Number(e?.status) === 403) return `${TEXTO_CHAVE_DESLIGADA}. A Prestare só vê a tela quando o porteiro pedir.`;
  return mensagemDaApi(e, padrao);
}

/** "agora" / "há 12 min" / "há 3 h" desde um ISO. */
export function haQuanto(desde: string | null | undefined, agora = Date.now()): string {
  const t = desde ? Date.parse(desde) : NaN;
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.floor((agora - t) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  return `há ${Math.floor(min / 60)} h`;
}

export function quemConsole(tipo: string): string {
  return tipo === 'sindico' ? 'Síndico' : 'Portaria';
}
