import { UnidadeDelivery } from '../delivery.model';

// Minúsculas, sem acento e sem pontuação.
function limpar(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const semZeros = (n: string) => n.replace(/^0+(?=\d)/, '');

// Palavras que só enfeitam: "bloco", "bl", "apto", "ap"...
const RUIDO = new Set(['bloco', 'bl', 'blc', 'apto', 'apt', 'ap', 'apart', 'apartamento']);

// Quebra em fichas, separando letras de números ("ap101" -> ap, 101).
function fichas(texto: string): string[] {
  return limpar(texto)
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .split(' ')
    .filter((p) => p && !RUIDO.has(p))
    .map(semZeros);
}

// Nome do bloco sem a palavra "bloco" ("Bloco A" -> "a").
function nomeBloco(bloco: string | null): string {
  return bloco ? fichas(bloco).join(' ') : '';
}

// Leituras possíveis do que foi digitado: bloco + número do apto.
function leituras(texto: string): { bloco: string; numero: string }[] {
  const f = fichas(texto);
  let li = -1;
  f.forEach((t, i) => { if (/^\d/.test(t)) li = i; });
  if (li < 0) return f.length ? [{ bloco: f.join(' '), numero: '' }] : [];
  const antes = f.slice(0, li);
  const depois = f.slice(li + 1);
  const r = [{ bloco: [...antes, ...depois].join(' '), numero: f[li] }];
  // Letras coladas depois do número podem fazer parte do apto ("101a").
  if (depois.length) r.push({ bloco: antes.join(' '), numero: f[li] + depois.join('') });
  return r;
}

// Busca unidades por bloco e/ou número; exatas primeiro, depois por prefixo.
export function buscarUnidades(texto: string, unidades: UnidadeDelivery[], limite = 8): UnidadeDelivery[] {
  const ls = leituras(texto);
  const exatas = new Set<UnidadeDelivery>();
  const prefixo = new Set<UnidadeDelivery>();
  for (const u of unidades) {
    const nb = nomeBloco(u.bloco);
    const apto = semZeros(limpar(u.apto).replace(/ /g, ''));
    for (const { bloco, numero } of ls) {
      if (bloco && !(nb && nb.startsWith(bloco))) continue;
      if (numero && !apto.startsWith(numero)) continue;
      if ((!bloco || nb === bloco) && (!numero || apto === numero)) exatas.add(u);
      else prefixo.add(u);
    }
  }
  const resto = [...prefixo].filter((u) => !exatas.has(u));
  return [...exatas, ...resto].slice(0, limite);
}

/** A única unidade com bloco e número iguais ao digitado ("a1" entre A1, A10…A14); null se nenhuma ou várias. */
export function unidadeExata(texto: string, unidades: UnidadeDelivery[]): UnidadeDelivery | null {
  const ls = leituras(texto).filter((l) => l.numero);
  if (!ls.length) return null;
  const achadas = unidades.filter((u) => {
    const nb = nomeBloco(u.bloco);
    const apto = semZeros(limpar(u.apto).replace(/ /g, ''));
    return ls.some(({ bloco, numero }) => nb === bloco && apto === numero);
  });
  return achadas.length === 1 ? achadas[0] : null;
}
