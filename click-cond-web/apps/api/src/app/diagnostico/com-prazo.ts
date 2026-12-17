export type Resultado<T> = { ok: true; valor: T } | { ok: false; motivo: 'prazo' | 'erro' };

/**
 * Nunca lança: erro ou estouro do prazo viram `{ ok: false }`. Fica num arquivo só dele para a coleção de rostos usar
 * sem importar a ficha `pessoa` (que injeta a coleção: o import em ciclo deixaria a classe `undefined` no Nest).
 */
export async function comPrazo<T>(fn: () => Promise<T>, ms: number): Promise<Resultado<T>> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<'prazo'>((res) => {
    relogio = setTimeout(() => res('prazo'), ms);
  });
  try {
    const r = await Promise.race([Promise.resolve().then(fn), prazo]);
    if (r === 'prazo') return { ok: false, motivo: 'prazo' };
    return { ok: true, valor: r as T };
  } catch {
    return { ok: false, motivo: 'erro' };
  } finally {
    if (relogio) clearTimeout(relogio);
  }
}
