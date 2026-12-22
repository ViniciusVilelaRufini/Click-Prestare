// Regra de destinatário do comunicado segmentado (util puro, sem banco).
export type Alvo = 'todos' | 'blocos' | 'unidades';
export type Destino = { bloco: string | null; id_apto: number | null };
export type Unidade = { id_apto: number; bloco: string | null; apto: string | null };

export function normalizarBloco(b: string | null | undefined): string {
  return (b ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Unidades do condomínio que recebem o comunicado. alvo 'todos' (ou desconhecido) → todas. */
export function unidadesDestinatarias(alvo: Alvo, destinos: Destino[], unidades: Unidade[]): Unidade[] {
  if (alvo === 'blocos') {
    const blocos = new Set(destinos.filter((d) => d.bloco != null).map((d) => normalizarBloco(d.bloco)));
    return unidades.filter((u) => blocos.has(normalizarBloco(u.bloco)) && normalizarBloco(u.bloco) !== '');
  }
  if (alvo === 'unidades') {
    const ids = new Set(destinos.filter((d) => d.id_apto != null).map((d) => d.id_apto as number));
    return unidades.filter((u) => ids.has(u.id_apto));
  }
  return unidades;
}

/** Das unidades da conta, as que estão no recorte. */
export function unidadesDoUsuarioNoRecorte(alvo: Alvo, destinos: Destino[], minhas: Unidade[]): Unidade[] {
  return unidadesDestinatarias(alvo, destinos, minhas);
}

export function resumoDestinos(alvo: Alvo, destinos: Destino[], unidades: Unidade[]): string {
  if (alvo === 'blocos') {
    const vistos = new Map<string, string>();
    for (const d of destinos) {
      if (d.bloco == null) continue;
      const chave = normalizarBloco(d.bloco);
      if (!chave || vistos.has(chave)) continue;
      const cadastrado = unidades.find((u) => normalizarBloco(u.bloco) === chave)?.bloco;
      vistos.set(chave, (cadastrado ?? d.bloco).trim());
    }
    const nomes = [...vistos.values()];
    if (nomes.length === 0) return 'Nenhum bloco';
    return nomes.length === 1 ? `Bloco ${nomes[0]}` : `Blocos ${nomes.join(', ')}`;
  }
  if (alvo === 'unidades') {
    const n = unidadesDestinatarias('unidades', destinos, unidades).length;
    return n === 1 ? '1 unidade' : `${n} unidades`;
  }
  return 'Todo o condomínio';
}
