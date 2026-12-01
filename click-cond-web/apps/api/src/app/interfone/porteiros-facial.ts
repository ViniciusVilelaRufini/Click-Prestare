import { BadRequestException } from '@nestjs/common';

/**
 * Facial direcionado a porteiros escolhidos (pedido do dono, 01/12): condomínio com duas portarias liga cada
 * facial ao(s) login(s) do porteiro daquela portaria. O síndico escolhe no console (Configurações → Interfone);
 * `Facial_Devices.interfone_porteiros` = JSON array de Funcionarios_Portaria.id, null = todos (o padrão).
 *
 * Na hora em que a chamada do facial vai para a portaria, a lista é copiada para a chamada
 * (`Interfone_Chamadas.porteiros_ids`): é ela que decide quem recebe o toque e quem pode atender/agir.
 * Salvaguarda (decisão do dono): nenhum escolhido com o console aberto → toca para todos os porteiros
 * online e a chamada fica marcada (`porteiros_salvaguarda = 1`), para nunca deixar visitante sem atendimento.
 */

/** Teto de porteiros escolhidos por facial (só para barrar lista absurda). */
export const MAX_PORTEIROS_FACIAL = 100;

/** Para quem a chamada toca no console. `ids: null` = todos os porteiros online do condomínio. */
export interface RotaPortaria {
  ids: number[] | null;
  salvaguarda: boolean;
}

/** O de sempre: todos os porteiros, sem salvaguarda. */
export const ROTA_TODOS: RotaPortaria = Object.freeze({ ids: null, salvaguarda: false }) as RotaPortaria;

const idValido = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;

/** JSON gravado (facial ou chamada) → ids, sem repetição; null = todos (vazio, inválido ou lista vazia). */
export function lerPorteiros(json: string | null | undefined): number[] | null {
  if (!json) return null;
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  const ids = [...new Set(v.filter(idValido))];
  return ids.length ? ids : null;
}

/** O porteiro pode ver/atender/agir nesta chamada? Sem lista (padrão, salvaguarda, chamada antiga) = todos. */
export function porteiroPodeVer(c: { porteiros_ids?: string | null }, idPorteiro: number): boolean {
  const ids = lerPorteiros(c.porteiros_ids);
  return !ids || ids.includes(idPorteiro);
}

/** Corpo do PUT do síndico: null ou [] = todos; senão lista de ids inteiros positivos (sem repetição). 400 fora disso. */
export function validarPorteirosFacial(v: unknown): number[] | null {
  if (v === null || (Array.isArray(v) && v.length === 0)) return null;
  if (!Array.isArray(v) || v.length > MAX_PORTEIROS_FACIAL || !v.every(idValido)) {
    throw new BadRequestException('porteiros deve ser uma lista de ids de porteiro ou null (todos os porteiros).');
  }
  return [...new Set(v as number[])];
}

/** Colunas da chamada para a rota. Todos sem salvaguarda = nada (a linha fica exatamente como antes). */
export function dadosDaRota(rota: RotaPortaria): { porteiros_ids?: string | null; porteiros_salvaguarda?: number } {
  if (!rota.ids && !rota.salvaguarda) return {};
  return { porteiros_ids: rota.ids ? JSON.stringify(rota.ids) : null, porteiros_salvaguarda: rota.salvaguarda ? 1 : 0 };
}
