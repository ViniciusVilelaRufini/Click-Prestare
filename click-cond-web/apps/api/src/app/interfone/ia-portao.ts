/**
 * Travas da API para a portaria virtual (IA no portão). Funções puras, sem Nest/Prisma.
 *
 * A chamada só vai para a IA com as três ligadas: o condomínio na lista `IA_PORTAO_CONDOMINIOS`
 * (variável do EB; vazia = ninguém), `central_contratada = 1` e `ia_portao_ativa = 1` (chave do
 * CRM). A terceira trava fica no serviço de voz (`VOZ_IA_ATIVA`). Sem elas, o roteamento é o da
 * Entrega 1.
 */

/** Ids da lista `IA_PORTAO_CONDOMINIOS` ("1" ou "1,7"). Vazia ou com qualquer item inválido → vazia (falha fechado). */
export function condominiosComIa(env: Record<string, string | undefined> = process.env): Set<number> {
  const bruto = String(env['IA_PORTAO_CONDOMINIOS'] ?? '').trim();
  const ids = new Set<number>();
  if (!bruto) return ids;
  for (const parte of bruto.split(',')) {
    const t = parte.trim();
    if (!t) continue;
    if (!/^\d{1,10}$/.test(t) || Number(t) <= 0) return new Set();
    ids.add(Number(t));
  }
  return ids;
}

/** A IA atende este condomínio? (lista + central contratada + IA ligada no CRM) */
export function iaAtende(
  c: { id_condominio: number; condominio?: { central_contratada?: number | null; ia_portao_ativa?: number | null } | null },
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    c?.condominio?.central_contratada === 1 && c.condominio.ia_portao_ativa === 1 && condominiosComIa(env).has(c.id_condominio)
  );
}

/**
 * Bancada 29/11 (noite): com a IA ligada, o número da portaria ("0") vai direto à IA, mesmo com o
 * console aberto; o console da portaria (portaria-web) passa a ser o número da portaria discado duas
 * vezes ("00"). Sem número da portaria, não há console.
 */
export function numeroConsole(numeroPortaria: string | null | undefined): string | null {
  const n = String(numeroPortaria ?? '').trim();
  return n ? n.repeat(2) : null;
}
