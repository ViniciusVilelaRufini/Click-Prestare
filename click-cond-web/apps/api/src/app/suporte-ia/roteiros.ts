/**
 * Catálogo dos roteiros de tutorial (guia de navegação) que a IA de suporte pode iniciar no console.
 * Os PASSOS de cada roteiro vivem no console (`apps/portaria-web/src/app/ajuda/guia/roteiros-*.ts`);
 * aqui fica só o que a IA precisa para escolher: id, título, quando usar e se é só do síndico. Um teste do
 * console lê os arquivos `roteiros-*.ts` desta pasta e garante que os ids dos dois lados são os mesmos.
 */
import { RoteiroSuporte } from './roteiros-tipos';
import { ROTEIROS_PORTARIA } from './roteiros-portaria';
import { ROTEIROS_SERVICOS } from './roteiros-servicos';
import { ROTEIROS_GESTAO } from './roteiros-gestao';

export type { RoteiroSuporte } from './roteiros-tipos';

export const ROTEIROS_SUPORTE: readonly RoteiroSuporte[] = [
  ...ROTEIROS_PORTARIA,
  ...ROTEIROS_SERVICOS,
  ...ROTEIROS_GESTAO,
];

export function roteiroPorId(id: string): RoteiroSuporte | null {
  return ROTEIROS_SUPORTE.find((r) => r.id === id) ?? null;
}
