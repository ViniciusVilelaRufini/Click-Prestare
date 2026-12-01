/** Pessoa do evento de Acessos_Facial pela coluna tipada (legado `tipo_pessoa` + `id_pessoa` quando NULL). Usado pelo summary e pelo movimento de hoje. */
export type EventoPessoa = {
  tipo_pessoa?: string | null; id_pessoa?: number | null; id_morador?: number | null; id_prestador?: number | null;
  id_visita?: number | null; id_pessoa_ref?: number | null; id_visitante?: number | null;
};
export const idOuNull = (n: number | null | undefined): number | null => (typeof n === 'number' ? n : null);

/** Morador do evento: a coluna tipada (vale também para `funcionario`); senão o legado `morador` + `id_pessoa`. */
export function alvoMorador(a: EventoPessoa): number | null {
  if (a.id_morador != null) return a.id_morador;
  if (a.id_prestador != null || a.id_visita != null || a.id_pessoa_ref != null || a.id_visitante != null) return null;
  return a.tipo_pessoa === 'morador' ? idOuNull(a.id_pessoa) : null;
}

/** Prestador do evento: `id_prestador`; senão o legado `funcionario` + `id_pessoa` (Prestadores_servico). */
export function alvoPrestador(a: EventoPessoa): number | null {
  if (a.id_morador != null) return null;
  if (a.id_prestador != null) return a.id_prestador;
  if (a.id_visita != null || a.id_pessoa_ref != null || a.id_visitante != null) return null;
  return a.tipo_pessoa === 'funcionario' ? idOuNull(a.id_pessoa) : null;
}

/** Visitante/prestador-pessoa do evento: visita exata (apto certo) > Pessoa > Visitante legado > `id_pessoa` antigo. */
export function alvoVisitante(a: EventoPessoa): number | null {
  if (a.id_morador != null || a.id_prestador != null) return null;
  const col = a.id_visita ?? a.id_pessoa_ref ?? a.id_visitante;
  if (col != null) return col;
  return a.tipo_pessoa === 'visitante' || a.tipo_pessoa === 'prestador' ? idOuNull(a.id_pessoa) : null;
}
