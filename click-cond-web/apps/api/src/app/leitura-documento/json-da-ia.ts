/** Valores que a IA devolve quando não leu o campo; tratados como ausentes. */
const PLACEHOLDER = /^(null|n\/?a|none|-+|desconhecido|ileg[ií]vel|n[aã]o informado)$/i;

/** Texto aparado de string ou número; placeholder e vazio viram null. */
export function textoLido(valor: unknown): string | null {
  if (typeof valor !== 'string' && typeof valor !== 'number') return null;
  const s = String(valor).trim();
  return s && !PLACEHOLDER.test(s) ? s : null;
}

/** JSON da resposta da IA: puro, dentro de cerca ``` ou no meio de uma frase. null quando não há um inteiro. */
export function jsonDaIa(resposta: string): any | null {
  const corpo = (/```(?:json)?\s*([\s\S]*?)```/i.exec(resposta ?? '')?.[1] ?? resposta ?? '').trim();
  const tentar = (s: string) => {
    try {
      const v = JSON.parse(s);
      return v && typeof v === 'object' ? v : null;
    } catch {
      return null;
    }
  };
  const recorte = (abre: string, fecha: string) => {
    const [i, f] = [corpo.indexOf(abre), corpo.lastIndexOf(fecha)];
    return i >= 0 && f > i ? tentar(corpo.slice(i, f + 1)) : null;
  };
  return tentar(corpo) ?? recorte('{', '}') ?? recorte('[', ']');
}
