/**
 * Catálogo do tutorial em tempo real ("passo a passo") da Ajuda do console — junta os roteiros de cada grupo
 * de telas (roteiros-portaria, roteiros-servicos, roteiros-gestao). Tipos e regras de cada passo em
 * `roteiros-tipos.ts`. O catálogo (id, título, quando usar) é espelhado na API em
 * `apps/api/src/app/suporte-ia/roteiros/`; um teste garante que os ids batem e que toda âncora existe.
 */
import { RoteiroGuia } from './roteiros-tipos';
import { ROTEIROS_PORTARIA } from './roteiros-portaria';
import { ROTEIROS_SERVICOS } from './roteiros-servicos';
import { ROTEIROS_GESTAO } from './roteiros-gestao';

export * from './roteiros-tipos';

export const ROTEIROS_GUIA: readonly RoteiroGuia[] = [
  ...ROTEIROS_PORTARIA,
  ...ROTEIROS_SERVICOS,
  ...ROTEIROS_GESTAO,
];

export function roteiroGuiaPorId(
  id: string | null | undefined,
): RoteiroGuia | null {
  return ROTEIROS_GUIA.find((r) => r.id === id) ?? null;
}
