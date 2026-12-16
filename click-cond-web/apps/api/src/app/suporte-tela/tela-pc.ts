import { ForbiddenException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';

/**
 * Tela inteira do computador da portaria (forma B do suporte remoto): o que a API, o agente e o CRM
 * precisam combinar. A sessão é uma linha de `suporte_telas` com `forma='pc'`; o ajudante (processo na
 * sessão do Windows do usuário) entra no socket com um token curto, guardado só como hash.
 */

/** Qual PC e sessão do Windows: vem da telemetria do agente (`tela.ajudantes`), nunca do que o ajudante diz. */
export interface AlvoPc {
  sessao: number;
  maquina: string;
  usuario: string;
}

/** Início entregue ao agente pelo poll (`tela.iniciar`). O token sai só aqui, uma vez. */
export interface InicioPc {
  sid: number;
  sessao: number;
  operadora: string;
  controle: boolean;
  token: string;
}

/** Marcador do ajudante no socket (`suporte-tela:pc-conectou:<sid>`). */
export interface MarcaAjudante {
  conectado: boolean;
  /** socket.io id do ajudante que gravou (a desconexão de um socket velho não apaga a marca do novo). */
  socket: string | null;
  /** Última escrita (ms). */
  em: number;
  bloqueada?: boolean;
}

export const MOTIVO_PC_NAO_RESPONDEU = 'o computador não respondeu';
export const MOTIVO_PC_ENCERROU = 'encerrada no computador';
export const MOTIVO_PC_CAIU = 'o computador desconectou';
export const MOTIVO_PC_BLOQUEADA = 'a Prestare bloqueou a tela inteira do computador';
export const MOTIVO_PC_ATENDIDO = 'atendido pela tela inteira do computador';
export const TEXTO_PC_NAO_LIBERADA = 'tela inteira do computador não liberada neste condomínio';
export const TEXTO_PC_COMECOU = 'A Prestare começou a ver a tela inteira do computador';

/** Códigos estáveis dos 403 da tela (o CRM decide por eles; a mensagem pode mudar). */
export const CODIGO_PC_NAO_LIBERADA = 'tela_pc_nao_liberada';
export const CODIGO_ACESSO_DIRETO_DESLIGADO = 'acesso_direto_desligado';

/** 403 com a mensagem de sempre e o `codigo` (o filtro global mantém as chaves extras no corpo). */
export function proibidoTela(codigo: string, message: string): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, error: 'Forbidden', message, codigo });
}

/** Ajudante que nunca conectou nesse tempo desde o início: a sessão é encerrada pelo tick. */
export const PC_NUNCA_CONECTOU_MS = 90_000;
/**
 * Reabrir uma sessão cujo ajudante nunca conectou só reentrega o início depois deste tempo: antes disso o ajudante
 * pode estar abrindo a faixa, e o token novo apagaria o dele (ele cairia no handshake).
 */
export const REENTREGA_PC_MIN_MS = 20_000;
/**
 * Ajudante marcado como desconectado há mais que isso: o tick encerra ("o computador desconectou"). A graça do
 * socket (30 s) decide antes; isto cobre a réplica que morreu no meio da graça.
 */
export const PC_DESCONECTADO_MS = 90_000;
/** Validade da lista de inícios esperando o poll do agente. */
export const PC_PENDENTE_TTL_MS = 2 * 60_000;
/** O token vale até o teto da sessão mais esta folga. */
export const PC_TOKEN_FOLGA_MS = 5 * 60_000;

export const chavePcPendente = (idCondominio: number) => `suporte-tela:pc-pendente:${idCondominio}`;
export const chavePcToken = (hash: string) => `suporte-tela:pc-token:${hash}`;
export const chavePcSidToken = (sid: number) => `suporte-tela:pc-sid-token:${sid}`;
export const chavePcConectou = (sid: number) => `suporte-tela:pc-conectou:${sid}`;

const MAX_SOCKET = 64;
const MAX_NOME = 120;

/** Nome de máquina/usuário sem caracteres de controle nem espaços nas pontas. */
function limpo(v: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex
  return String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * `alvo_socket` da sessão de PC: `pc:<maquina>:<sessao>` (VARCHAR(64)). Nunca colide com um socket.io id de
 * console (sem `:`). Máquina com nome longo demais vira um hash curto do nome.
 */
export function alvoSocketPc(maquina: string, sessao: number): string {
  const m = limpo(maquina, 200).toLowerCase().replace(/\s+/g, '_') || '?';
  const direto = `pc:${m}:${sessao}`;
  if (direto.length <= MAX_SOCKET) return direto;
  return `pc:#${createHash('sha1').update(m).digest('hex').slice(0, 20)}:${sessao}`;
}

/** `alvo_nome`: "<maquina> (<usuario>)", até 120. */
export function nomeAlvoPc(alvo: AlvoPc): string {
  const maquina = limpo(alvo.maquina, 64) || 'Computador';
  const usuario = limpo(alvo.usuario, 64);
  return (usuario ? `${maquina} (${usuario})` : maquina).slice(0, MAX_NOME);
}

/** 32 bytes aleatórios em base64url. Só sai no poll; o servidor guarda o hash. */
export function gerarTokenPc(): string {
  return randomBytes(32).toString('base64url');
}

export function hashTokenPc(token: string): string {
  return createHash('sha256').update(String(token)).digest('hex');
}

/** Token com cara de token (base64url de 32 bytes = 43 caracteres). */
export function tokenPcBemFormado(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
}

/**
 * Teclas especiais aceitas no `tela:comando-pc` (`tipo: 'tecla'`), pelo `KeyboardEvent.code`. Lista fechada:
 * o ajudante mapeia cada uma para o código virtual do Windows. O CRM tem uma cópia (teste de igualdade).
 * Caractere comum vai como `texto`.
 */
export const TECLAS_PC: readonly string[] = Object.freeze([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `Key${l}`),
  ...'0123456789'.split('').map((d) => `Digit${d}`),
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'Insert',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Space',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
]);

export const MODS_PC = ['ctrl', 'alt', 'shift', 'win'] as const;
export type ModPc = (typeof MODS_PC)[number];

export const TIPOS_COMANDO_PC = ['mover', 'clicar', 'rolar', 'tecla', 'texto', 'destacar'] as const;
export type TipoComandoPc = (typeof TIPOS_COMANDO_PC)[number];
export const BOTOES_PC = ['esquerdo', 'direito', 'meio'] as const;
