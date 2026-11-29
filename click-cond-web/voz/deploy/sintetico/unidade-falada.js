// Cópia em JS das funções puras da API que a portaria virtual usa para achar a unidade e comparar
// nomes (apps/api/src/app/interfone/unidade-falada.ts, nome-falado.ts e
// apps/api/src/app/common/rotulo-bloco.util.ts, formatar-apto.util.ts). Só o visitante sintético usa:
// a API falsa dele responde como a real. Se a regra mudar na API, mude aqui também (os testes
// test/ia-sintetico-api.test.js repetem os exemplos dos specs da API).

const UNIDADES = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, meia: 6, sete: 7, oito: 8, nove: 9,
};
const DEZ_A_DEZENOVE = {
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15,
  dezesseis: 16, dezasseis: 16, dezessete: 17, dezasete: 17, dezoito: 18, dezenove: 19, dezanove: 19,
};
const DEZENAS = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
};
const CENTENAS = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400,
  quinhentos: 500, quinhentas: 500, seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700,
  oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900,
};
const NUMERO_MAX = 9999;

const de = (m, p) => (Object.hasOwn(m, p) ? m[p] : undefined);

function valorDaPalavra(p) {
  return de(UNIDADES, p) ?? de(DEZ_A_DEZENOVE, p) ?? de(DEZENAS, p) ?? de(CENTENAS, p) ?? (p === 'mil' ? 1000 : null);
}

/** Minúsculas, sem acento, só letras, números e espaços. */
export function textoSimples(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const PALAVRAS_BLOCO = new Set(['bloco', 'bl', 'blc', 'torre', 'edificio', 'predio', 'quadra', 'ala']);
const PALAVRAS_APTO = new Set(['apto', 'apartamento', 'ap', 'apt', 'apart', 'casa', 'unidade', 'sala', 'lote', 'numero', 'num', 'n', 'no']);

function classe(p) {
  if (Object.hasOwn(UNIDADES, p)) return 'u';
  if (Object.hasOwn(DEZ_A_DEZENOVE, p)) return 'd1';
  if (Object.hasOwn(DEZENAS, p)) return 'd';
  if (Object.hasOwn(CENTENAS, p)) return 'c';
  return 'm';
}

const SEGUE = { u: ['m'], d1: ['m'], d: ['u', 'm'], c: ['d', 'd1', 'u', 'm'], m: ['c', 'd', 'd1', 'u'] };

function valorDoTrecho(palavras) {
  let total = 0;
  let atual = 0;
  for (const p of palavras) {
    const v = valorDaPalavra(p);
    if (v === 1000) {
      total += (atual || 1) * 1000;
      atual = 0;
    } else {
      atual += v;
    }
  }
  const n = total + atual;
  return n <= NUMERO_MAX ? String(n) : null;
}

export function trocarNumerosPorExtenso(texto) {
  const palavras = textoSimples(texto).split(' ').filter(Boolean);
  const ehNumero = (k) => k < palavras.length && valorDaPalavra(palavras[k]) !== null;
  const saida = [];
  let i = 0;
  while (i < palavras.length) {
    if (!ehNumero(i)) {
      saida.push(palavras[i]);
      i++;
      continue;
    }
    if (classe(palavras[i]) === 'u' && i > 0 && PALAVRAS_BLOCO.has(palavras[i - 1]) && ehNumero(i + 1) && classe(palavras[i + 1]) === 'u') {
      saida.push(String(UNIDADES[palavras[i]]));
      i++;
      continue;
    }
    if (classe(palavras[i]) === 'u' && ehNumero(i + 1) && classe(palavras[i + 1]) === 'u') {
      let j = i;
      let digitos = '';
      while (ehNumero(j) && classe(palavras[j]) === 'u') digitos += String(UNIDADES[palavras[j++]]);
      saida.push(digitos);
      i = j;
      continue;
    }
    const trecho = [palavras[i]];
    let j = i + 1;
    for (;;) {
      const k = palavras[j] === 'e' ? j + 1 : j;
      if (!ehNumero(k) || !SEGUE[classe(trecho[trecho.length - 1])].includes(classe(palavras[k]))) break;
      trecho.push(palavras[k]);
      j = k + 1;
    }
    const valor = valorDoTrecho(trecho);
    if (valor === null) saida.push(...palavras.slice(i, j));
    else saida.push(valor);
    i = j;
  }
  return saida.join(' ');
}

const ARTIGOS = new Set(['a', 'o', 'e']);

export function lerUnidadeFalada(texto) {
  const maiusculas = new Set(
    String(texto ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .split(/[^A-Za-z0-9]+/)
      .filter((p) => /^[A-Z]$/.test(p))
      .map((p) => p.toLowerCase()),
  );
  const t = trocarNumerosPorExtenso(texto).split(' ').filter(Boolean);
  const usados = new Set();
  const preferidos = [];
  let bloco = null;
  for (let i = 0; i < t.length; i++) {
    if (PALAVRAS_BLOCO.has(t[i]) && i + 1 < t.length && !PALAVRAS_APTO.has(t[i + 1]) && bloco === null) {
      bloco = t[i + 1];
      usados.add(i).add(i + 1);
      i++;
    } else if (PALAVRAS_APTO.has(t[i]) && i + 1 < t.length && /\d/.test(t[i + 1])) {
      preferidos.push(t[i + 1]);
      usados.add(i).add(i + 1);
      i++;
    }
  }
  const temDigito = (k) => k >= 0 && k < t.length && /\d/.test(t[k]);
  const outros = t.filter((p, i) => !usados.has(i) && /\d/.test(p));
  const aptos = [];
  let blocoColado = null;
  for (const p of [...preferidos, ...outros]) {
    const colado = /^(\d+)([a-z])$/.exec(p) ?? /^([a-z])(\d+)$/.exec(p);
    if (colado) {
      const [num, letra] = /\d/.test(colado[1]) ? [colado[1], colado[2]] : [colado[2], colado[1]];
      aptos.push(p, num);
      blocoColado ??= letra;
    } else {
      aptos.push(p);
    }
  }
  t.forEach((p, i) => {
    if (blocoColado || usados.has(i) || !/^[a-z]$/.test(p) || (ARTIGOS.has(p) && !maiusculas.has(p))) return;
    if (temDigito(i - 1) || temDigito(i + 1)) blocoColado = p;
  });
  return { aptos: [...new Set(aptos)], bloco, blocoColado };
}

// ------------------------------------------------------------ rótulos (common/*.util.ts)

export function rotuloBloco(bloco) {
  const s = (bloco ?? '').trim();
  if (!s) return '';
  return /^bloco\b/i.test(s) ? s : `Bloco ${s}`;
}

export function normalizarBloco(bloco) {
  const s = (bloco ?? '').trim().toLowerCase();
  return s.replace(/^(bloco|quadra|torre)(?=[\s\d.]|$)\.?\s*/, '') || (/^(quadra|torre)$/.test(s) ? s : '');
}

export function normalizarApto(apto) {
  const bruto = (apto ?? '').trim().toLowerCase();
  const semPrefixo = bruto.replace(/^(lote|casa|apto|apartamento|unidade)(?=[\s\d.]|$)\.?\s*/, '');
  const s = (semPrefixo || bruto).replace(/\s+/g, '');
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

/** "Bloco A · Apto 106" (rotuloAptoBloco / formatarApto da API). */
export function formatarApto(apto, bloco) {
  const a = (apto ?? '').trim();
  const b = (bloco ?? '').trim();
  if (!a && !b) return '';
  const blocoPrefixado = b ? (/^bloco\b/i.test(b) ? b : `Bloco ${b}`) : '';
  const aptoTxt = a ? `Apto ${a}` : '';
  return [blocoPrefixado, aptoTxt].filter(Boolean).join(' · ');
}

function rotulosDosBlocos(aptos) {
  const porChave = new Map();
  for (const a of aptos) {
    const k = normalizarBloco(a.bloco);
    if (k && !porChave.has(k)) porChave.set(k, rotuloBloco(a.bloco));
  }
  return [...porChave.values()].sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true, sensitivity: 'base' }));
}

/** { tipo: 'achou', apto } | { tipo: 'ambiguo', blocos } | { tipo: 'nao' } */
export function acharUnidade(texto, aptos) {
  const f = lerUnidadeFalada(texto);
  let candidatos = [];
  for (const numero of f.aptos) {
    const chave = normalizarApto(numero);
    candidatos = aptos.filter((a) => normalizarApto(a.apto) === chave);
    if (candidatos.length) break;
  }
  if (!candidatos.length) return { tipo: 'nao' };
  const ordenados = [...candidatos].sort((x, y) => x.id - y.id);
  const blocoDito = f.bloco ?? f.blocoColado;
  if (blocoDito) {
    const chave = normalizarBloco(blocoDito);
    const doBloco = ordenados.filter((a) => normalizarBloco(a.bloco) === chave);
    if (doBloco.length) return { tipo: 'achou', apto: doBloco[0] };
  }
  const blocos = new Set(ordenados.map((a) => normalizarBloco(a.bloco)));
  if (blocos.size === 1 && !(f.bloco && [...blocos][0])) return { tipo: 'achou', apto: ordenados[0] };
  const rotulos = rotulosDosBlocos(ordenados);
  return rotulos.length ? { tipo: 'ambiguo', blocos: rotulos } : { tipo: 'nao' };
}

// ------------------------------------------------------------ nomes (nome-falado.ts)

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

export function chaveDoNome(nome) {
  const palavras = textoSimples(nome)
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p) && !/\d/.test(p));
  if (!palavras.length) return '';
  return palavras.length === 1 ? palavras[0] : `${palavras[0]} ${palavras[palavras.length - 1]}`;
}

export function nomesBatem(a, b) {
  const x = chaveDoNome(a);
  return !!x && x === chaveDoNome(b);
}

/** PessoasService.normalizarDoc: só letras e números, maiúsculas. */
export function normalizarDoc(doc) {
  if (!doc) return null;
  const limpo = String(doc).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return limpo.length > 0 ? limpo : null;
}
