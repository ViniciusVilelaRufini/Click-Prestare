/**
 * Mapa único de rótulos de tipo de pessoa e de evento (dashboard, relatórios, ficha, terminais). Código da API
 * (`visitante`, `acionado_auto`, `falha_acionamento`…) -> texto em português; nunca mostra o código cru.
 */
const ROTULOS: Record<string, string> = {
  morador: 'Morador',
  visitante: 'Visitante',
  prestador: 'Prestador',
  entregador: 'Entregador',
  funcionario: 'Funcionário',
  sindico: 'Síndico',
  acionado_auto: 'Acionamento automático',
  falha_acionamento: 'Falha no acionamento',
};

export function rotuloTipoPessoa(codigo: string | null | undefined): string {
  const c = String(codigo ?? '').trim();
  if (!c) return '';
  const k = c.toLowerCase();
  if (ROTULOS[k]) return ROTULOS[k];
  const t = k.replace(/[_:]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
