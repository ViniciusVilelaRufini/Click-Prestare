// Quem vê um comunicado (util puro, sem banco): a MESMA regra para a lista,
// o detalhe, a ciência (ComunicadosService) e o feed de notificações do app.
import { type Alvo, type Destino, type Unidade, unidadesDoUsuarioNoRecorte } from './destinatarios.util';

/** 'blocos'/'unidades' como gravado; qualquer outro valor (ou ausente) é 'todos'. */
export function alvoDe(c: { alvo?: string | null }): Alvo {
  return c.alvo === 'blocos' || c.alvo === 'unidades' ? c.alvo : 'todos';
}

/** Das unidades da conta (deste condomínio), as que estão no recorte do comunicado, na ordem dada. */
export function unidadesDaContaNoRecorte(
  c: { alvo?: string | null },
  destinos: Destino[] | null | undefined,
  unidadesDaConta: Unidade[],
): Unidade[] {
  return unidadesDoUsuarioNoRecorte(alvoDe(c), destinos ?? [], unidadesDaConta);
}

/**
 * Conta que não é staff vê 'todos' sempre (quem chega aqui já passou pelo
 * condomínio) e bloco/unidade só com vínculo a uma unidade do recorte.
 */
export function contaVeComunicado(
  c: { alvo?: string | null },
  destinos: Destino[] | null | undefined,
  unidadesDaConta: Unidade[],
): boolean {
  return alvoDe(c) === 'todos' || unidadesDaContaNoRecorte(c, destinos, unidadesDaConta).length > 0;
}
