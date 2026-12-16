import { createHmac } from 'crypto';
import { capacidadesDoFabricante } from './fabricantes';
import { EstadoCompartilhado, PrismaParaEstado } from '../common/estado-compartilhado';

export type SenhaFacial = 'id_e_senha' | 'so_pin' | null;

export interface CapacidadeCredencial {
  senha: SenhaFacial;
  qr: boolean;
}

/**
 * O que o terminal aceita como credencial além do rosto (PIN no teclado e QR).
 * Só terminais faciais; `qr_no_facial` ('le' | 'nao_le') do aparelho sobrescreve
 * o padrão da família.
 */
export function capacidadeCredencial(device: {
  fabricante: string | null;
  tipo: string | null;
  qr_no_facial?: string | null;
}): CapacidadeCredencial {
  if (device.tipo !== 'facial') return { senha: null, qr: false };
  const cap = capacidadesDoFabricante(device.fabricante);
  const qr = device.qr_no_facial === 'le' ? true : device.qr_no_facial === 'nao_le' ? false : cap.qr;
  return { senha: cap.senha, qr };
}

/**
 * Número de 12 dígitos (1º ≠ 0) que o QR do passe carrega para o facial ler
 * como cartão. Determinístico: HMAC-SHA256(segredo, `qrf|idVisita|pin`).
 * Nunca registrar em log.
 */
export function numeroQrFacial(idVisita: number, pin: string, segredo?: string): string {
  const chave = segredo || process.env.FACIAL_QR_SEGREDO || process.env.FACIAL_CRED_KEY || process.env.JWT_SECRET;
  if (!chave) throw new Error('Segredo do QR do facial não configurado (FACIAL_QR_SEGREDO/FACIAL_CRED_KEY/JWT_SECRET).');
  const digest = createHmac('sha256', chave).update(`qrf|${idVisita}|${pin}`).digest();
  const n = digest.readBigUInt64BE(0) % 900000000000n + 100000000000n;
  return n.toString();
}

/** O ID no aparelho é um PIN de credencial (6 dígitos, sem zero à esquerda)? */
export function ehIdDeCredencial(id: string): boolean {
  return /^[1-9]\d{5}$/.test(id);
}

/**
 * PIN da visita que vira credencial no facial: liberada, não bloqueada e no formato de ID de
 * credencial (6 dígitos, sem zero à esquerda). Fora disso, nenhuma credencial.
 */
export function pinDaVisitaParaFacial(visita: any): string | null {
  if (!visita || Number(visita.liberado) !== 1 || Number(visita.bloqueado) === 1) return null;
  const pin = String(visita.codigo_acesso ?? '').trim();
  return ehIdDeCredencial(pin) ? pin : null;
}

/**
 * C1: o Agente Local declara `credencial_facial` no poll (agent/src/core/capacidades.js) e a ponte
 * guarda por condomínio, no estado compartilhado, o que o último agente declarou.
 */
export const CAPACIDADE_CREDENCIAL_TTL_MS = 15 * 60 * 1000;
export function chaveAgenteCredencial(idCondominio: number): string {
  return `facial:agente-credencial:${Number(idCondominio)}`;
}

/** Sem a declaração do agente o terminal é "só rosto": nada de PIN nem QR. */
export const SEM_CREDENCIAL: CapacidadeCredencial = Object.freeze({ senha: null, qr: false }) as CapacidadeCredencial;

/**
 * Lê o que o último agente do condomínio declarou (true/false), ou null quando não se sabe (sem poll
 * recente, sem a tabela, falha de leitura). Para quem só tem o Prisma (instrução do PIN, passe):
 * só `true` deixa citar PIN/QR do facial.
 */
export async function agenteDeclaraCredencial(prisma: PrismaParaEstado | null | undefined, idCondominio: number): Promise<boolean | null> {
  try {
    const e = await new EstadoCompartilhado(prisma).obter<boolean>(chaveAgenteCredencial(idCondominio));
    return e === null ? null : e.valor === true;
  } catch {
    return null;
  }
}
