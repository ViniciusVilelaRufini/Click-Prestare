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

// Nome do bloco sem a palavra "bloco" ("Bloco A" -> "a").
function nomeBloco(bloco: string | null): string {
  if (!bloco) return '';
  return limpar(bloco).split(' ').filter((p) => p !== 'bloco').join(' ');
}

// Separa o texto digitado em nome de bloco e número, em qualquer ordem.
function analisar(texto: string): { bloco: string; numero: string } {
  const partes = limpar(texto).replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').split(' ');
  const bloco: string[] = [];
  let numero = '';
  for (const p of partes) {
    if (!p || p === 'bloco' || p === 'apto' || p === 'apt') continue;
    if (/^\d+$/.test(p)) numero = semZeros(p);
    else bloco.push(p);
  }
  return { bloco: bloco.join(' '), numero };
}

// Busca unidades por bloco e/ou número; exatas primeiro, depois por prefixo.
export function buscarUnidades(texto: string, unidades: UnidadeDelivery[], limite = 8): UnidadeDelivery[] {
  const { bloco, numero } = analisar(texto);
  if (!bloco && !numero) return [];
  const exatas: UnidadeDelivery[] = [];
  const prefixo: UnidadeDelivery[] = [];
  for (const u of unidades) {
    const nb = nomeBloco(u.bloco);
    if (bloco && !(nb && nb.startsWith(bloco))) continue;
    const apto = semZeros(limpar(u.apto).replace(/ /g, ''));
    if (numero && !apto.startsWith(numero)) continue;
    const exata = (!bloco || nb === bloco) && (!numero || apto === numero);
    (exata ? exatas : prefixo).push(u);
  }
  return [...exatas, ...prefixo].slice(0, limite);
}
