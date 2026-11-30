import { textoSimples } from '../interfone/unidade-falada';
import { nomeParecidoComBloqueado } from '../interfone/nome-falado';
import { documentoParecido } from '../interfone/documento-falado';

/**
 * Bloqueio tolerante para o console e o app de agendamento (onda DADOS, item 9): a MESMA
 * comparação do interfone (InterfoneCadastroService.semelhancaComBloqueado). Antes o console e o
 * app só recusavam o nome idêntico (com acento e caixa iguais) ou o documento idêntico — "Jose da
 * Silva" passava por cima de "José da Silva" bloqueado.
 *  - `exato`: documento normalizado igual, ou o nome inteiro igual sem acento/caixa → recusa;
 *  - `parecido`: documento a 1 dígito (7+ dígitos) ou nome parecido (nomeParecidoComBloqueado) → aviso.
 */
export interface SemelhancaBloqueio {
  semelhanca: 'exato' | 'parecido';
  por: 'nome' | 'documento';
  /** A Pessoa bloqueada que bateu (nunca vai ao morador). */
  idPessoa: number;
}

/** Teto de pessoas bloqueadas comparadas em memória (o mesmo do interfone). */
export const BLOQUEADOS_COMPARADOS_MAX = 1000;

/** Aviso ao operador quando o nome/documento é PARECIDO com o de uma pessoa bloqueada. */
export const AVISO_BLOQUEIO_PARECIDO =
  'Atenção: esta pessoa pode estar bloqueada no condomínio (nome ou documento parecido com o de um bloqueado). Confira antes de liberar.';

/** Recusa ao morador do app (R-cpf3): motivo genérico, sem dizer que há um bloqueio. */
export const MSG_BLOQUEIO_MORADOR = 'Não é possível liberar esta pessoa pelo app.';

/** Recusa ao operador (texto de sempre). */
export const MSG_BLOQUEIO_OPERADOR = 'Acesso negado: Este visitante/prestador está bloqueado no condomínio.';

export function compararComBloqueados(
  bloqueados: Array<{ id: number; nome: string | null; doc_identificacao: string | null }>,
  nome: string | null | undefined,
  documento: string | null | undefined,
  ignorarIdPessoa?: number | null,
): SemelhancaBloqueio | null {
  const dito = (nome ?? '').trim();
  const chave = textoSimples(dito);
  let parecido: SemelhancaBloqueio | null = null;
  for (const b of bloqueados) {
    if (ignorarIdPessoa != null && b.id === ignorarIdPessoa) continue;
    const doc = documento ? documentoParecido(documento, b.doc_identificacao) : null;
    if (doc === 'exato') return { semelhanca: 'exato', por: 'documento', idPessoa: b.id };
    if (chave && chave === textoSimples(b.nome ?? '')) return { semelhanca: 'exato', por: 'nome', idPessoa: b.id };
    if (!parecido && doc === 'parecido') parecido = { semelhanca: 'parecido', por: 'documento', idPessoa: b.id };
    if (!parecido && dito && nomeParecidoComBloqueado(dito, b.nome ?? '')) parecido = { semelhanca: 'parecido', por: 'nome', idPessoa: b.id };
  }
  return parecido;
}
