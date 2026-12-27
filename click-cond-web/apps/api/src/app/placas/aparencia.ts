/** Cor e tipo que a câmera LPR informa (em inglês, cada marca de um jeito) em português do porteiro. */
const COR: Record<string, string> = {
  white: 'branco', black: 'preto', silver: 'prata', gray: 'cinza', grey: 'cinza', deepgray: 'cinza', lightgray: 'cinza', red: 'vermelho', blue: 'azul', darkblue: 'azul',
  lightblue: 'azul', green: 'verde', darkgreen: 'verde', yellow: 'amarelo', brown: 'marrom', orange: 'laranja', golden: 'dourado', gold: 'dourado',
  champagne: 'champanhe', beige: 'bege', purple: 'roxo', pink: 'rosa', cyan: 'ciano',
};
const TIPO: Record<string, string> = {
  car: 'carro', smallcar: 'carro', vehicle: 'carro', saloon: 'carro', saloncar: 'carro', passengercar: 'carro', 'light-duty': 'carro', suv: 'SUV', suvmpv: 'SUV', mpv: 'SUV', van: 'van', minivan: 'van',
  pickup: 'picape', pickuptruck: 'picape', truck: 'caminhão', largetruck: 'caminhão', midtruck: 'caminhão', bigtruck: 'caminhão', buggy: 'caminhão', bus: 'ônibus', largebus: 'ônibus', motorcycle: 'moto', motorbike: 'moto', twowheelvehicle: 'moto',
};

const chave = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '') : '');

export function corEmPortugues(v: unknown): string | null {
  return COR[chave(v)] ?? null;
}

export function tipoEmPortugues(v: unknown): string | null {
  return TIPO[chave(v)] ?? null;
}

/** Marca como a câmera escreveu; descarta código numérico, "unknown" e texto que não parece marca. */
export function marcaLida(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^[\p{L}][\p{L}\d .-]{1,39}$/u.test(s) && !/^(unknown|other|none|null|undefined|unregistered)$/i.test(s) ? s : null;
}

const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Cores que a câmera troca entre si por causa da luz: não são divergência. */
const PARECIDAS = [['prata', 'cinza', 'branco'], ['cinza', 'preto', 'azul'], ['bege', 'dourado', 'champanhe', 'marrom', 'prata'], ['vermelho', 'laranja', 'marrom'], ['verde', 'cinza', 'azul']];
const RAIZ: Record<string, string> = Object.fromEntries(
  [...new Set(Object.values(COR))].flatMap((c) => [[c, c], [c.endsWith('o') ? `${c.slice(0, -1)}a` : c, c]]),
);

/** A cor do cadastro contradiz a que a câmera viu? Só quando as duas são claras e não se confundem com a luz. */
export function corDiverge(vista: string | null, cadastrada: string | null | undefined): boolean {
  const c = RAIZ[sem(cadastrada ?? '').split(/[^a-z]+/)[0]];
  if (!vista || !c || c === vista) return false;
  return !PARECIDAS.some((g) => g.includes(c) && g.includes(vista));
}
