/**
 * Busca de unidade por "bloco + apartamento" (cópia em portaria-web/src/app/shared/busca-unidade.ts: manter as duas iguais).
 *
 * Quem digita "b 104", "b104" ou "Bloco B 104" quer o apto 104 do bloco B; um `contains` do texto inteiro
 * em bloco OU apto nunca casa. Aqui cada palavra precisa casar (pelo começo) com uma palavra do bloco ou do apto.
 */

/** Minúsculas, sem acento e com espaços simples. */
export function normalizarBusca(v: string | null | undefined): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const IGNORADAS = new Set(['bloco', 'apto', 'apt', 'ap', 'apartamento']);

function palavrasSimples(termo: string): string[] {
  return normalizarBusca(termo)
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(' ')
    .filter((p) => p && !IGNORADAS.has(p));
}

/** Palavras da busca sem "bloco"/"apto"/"apartamento" e com letras separadas de dígitos ("b104" → ['b','104']). */
export function palavrasDaBusca(termo: string): string[] {
  return palavrasSimples(termo).flatMap((p) => p.match(/[a-z]+|[0-9]+/g) ?? []);
}

/** Palavras de um bloco/apto já sem o prefixo "Bloco "/"Apto ". */
function palavrasDaUnidade(bloco: string | null | undefined, apto: string | null | undefined): string[] {
  const b = normalizarBusca(bloco).replace(/^bloco\s*/, '');
  const a = normalizarBusca(apto).replace(/^(apto|apartamento)\.?\s*/, '');
  return [...b.split(/[^a-z0-9]+/), ...a.split(/[^a-z0-9]+/)].filter(Boolean);
}

/**
 * Toda palavra da busca precisa casar (pelo começo) com o bloco, sem o prefixo "Bloco ", ou com o apto.
 * Busca vazia casa tudo. Também aceita as palavras sem separar letra de dígito, para aptos como "10A".
 * Termo só com um número casa também por trecho do apto ("04" acha 104), como a busca antiga.
 */
export function casaUnidade(termo: string, bloco: string | null | undefined, apto: string | null | undefined): boolean {
  const alvo = palavrasDaUnidade(bloco, apto);
  const bate = (ts: string[]) => ts.every((t) => alvo.some((p) => p.startsWith(t)));
  const separadas = palavrasDaBusca(termo);
  if (!separadas.length) {
    // Busca vazia casa tudo. Só "bloco"/"apto"/"ap" ou só símbolos não casam nada: as telas usam
    // isto em OR com o nome, e "Ap" casando toda unidade mostrava a lista inteira.
    return !normalizarBusca(termo);
  }
  const simples = palavrasSimples(termo);
  if (simples.length === 1 && /^[0-9]+$/.test(simples[0])) {
    const numeroApto = normalizarBusca(apto).replace(/[^0-9]/g, '');
    if (numeroApto.includes(simples[0])) return true;
  }
  return bate(separadas) || bate(simples);
}

/**
 * O nome da pessoa casa com a busca? Cada palavra digitada começa uma palavra do nome, sem acento e sem caixa
 * ("vin ruf" → "Vinicius Rufini"). Só para buscas com letras (2+) e sem dígitos: "b 104" e "a" ficam só na unidade.
 */
export function casaNomePessoa(termo: string, nome: string | null | undefined): boolean {
  const busca = normalizarBusca(termo).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/[0-9]/.test(termo) || busca.replace(/ /g, '').length < 2) return false;
  const palavras = normalizarBusca(nome).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
  if (!palavras.length) return false;
  return busca.split(' ').every((t) => palavras.some((p) => p.startsWith(t)));
}

/** Só A-Z e 0-9, em maiúsculas: "abc-123" e "ABC123" são a mesma placa. */
export function normalizarPlaca(p: string | null | undefined): string {
  return String(p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
