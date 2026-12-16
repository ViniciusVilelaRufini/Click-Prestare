import { BadRequestException } from '@nestjs/common';

const MAX_SOCKET = 64;

/** socket.io id do console: texto curto, sem espaço. */
export function socketValido(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > MAX_SOCKET || /\s/.test(s)) throw new BadRequestException('socketId inválido');
  return s;
}

/** idConversa opcional: inteiro positivo ou ausente. */
export function idConversaValido(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new BadRequestException('idConversa inválido');
  return n;
}
