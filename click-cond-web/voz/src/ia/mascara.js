// Máscaras do que vai para o log (journal) e para a transcrição guardada: nada de CPF, RG ou
// telefone ditos, em algarismos ou por extenso (leva 2, F; espelha o limparResumo da API).

const NUMERO_FALADO =
  String.raw`(?:zero|uma|um|duas|dois|tr[eê]s|quatro|cinco|seis|meia|sete|oito|nove|dezesseis|dezessete|dezoito|dezenove|dez|onze|doze|treze|quatorze|catorze|quinze|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil|\d+)`;
const ENTRE_NUMEROS = String.raw`(?:[\s,.\-\/()]+(?:(?:e|ponto|tra[çc]o|h[ií]fen|barra)\s+)?)`;
/** Uma sequência de números ditos (palavras ou algarismos) com os separadores de fala. */
const SEQUENCIA = new RegExp(String.raw`(?<![\p{L}\d])` + NUMERO_FALADO + `(?:${ENTRE_NUMEROS}${NUMERO_FALADO})*` + String.raw`(?![\p{L}\d])`, 'giu');
/** Algarismos com separadores (o CPF "453.466.488-52", o telefone "(17) 99660-8148"). */
const ALGARISMOS = /[+(]*\d(?:[\s().\-/]*\d)+/g;
/** A partir de quantos dígitos (ditos ou escritos) a sequência é documento ou telefone. */
export const DIGITOS_SENSIVEIS = 9;

/** Quantos dígitos a sequência dita tem, mais ou menos: algarismos contam um a um; cada palavra, um. */
function pesoDaSequencia(seq) {
  let peso = 0;
  for (const t of seq.toLowerCase().split(/[\s,.\-/()]+/)) {
    if (!t || /^(e|ponto|tra[çc]o|h[ií]fen|barra)$/.test(t)) continue;
    peso += /^\d+$/.test(t) ? t.length : 1;
  }
  return peso;
}

/**
 * Texto livre sem documento nem telefone: sequência de 9 ou mais dígitos, em algarismos (com
 * pontuação) ou ditos por extenso ("quatro cinco três…", "quatrocentos e cinquenta e três, …"),
 * vira "[removido]". Unidade, bloco e horário (poucos dígitos) ficam.
 */
export function mascararTexto(v) {
  if (typeof v !== 'string') return v;
  return v
    .replace(ALGARISMOS, (m) => (m.replace(/\D/g, '').length >= DIGITOS_SENSIVEIS ? '[removido]' : m))
    .replace(SEQUENCIA, (m) => (pesoDaSequencia(m) >= DIGITOS_SENSIVEIS ? '[removido]' : m));
}

/** Na janela do documento (M2), a partir de quantos dígitos a sequência sai. */
export const DIGITOS_NA_JANELA = 3;
/** A fala da IA pede (ou repete) o documento. */
const PEDE_DOCUMENTO = /\b(cpf|rg|cnh|documento|identidade)\b/i;

/** Sequências de `min` ou mais dígitos (algarismos ou por extenso) viram "[removido]". */
function mascararDigitos(v, min) {
  return v
    .replace(ALGARISMOS, (m) => (m.replace(/\D/g, '').length >= min ? '[removido]' : m))
    .replace(SEQUENCIA, (m) => (pesoDaSequencia(m) >= min ? '[removido]' : m));
}

/** A fala tem uma sequência de `min` ou mais dígitos? */
function temDigitos(v, min) {
  return mascararDigitos(String(v ?? ''), min) !== String(v ?? '');
}

/**
 * A transcrição guardada sem documento nem telefone (revisão final, M2). Além do mascararTexto de
 * cada fala (9+ dígitos), o CPF ditado em pedaços — uma fala por pausa do ASR ("quatro cinco três" /
 * "quatro meia meia" / …) — sai inteiro: depois da fala da IA que pede o documento, toda sequência
 * de 3 ou mais dígitos sai das falas do visitante e da IA. A janela segue enquanto a IA fala do
 * documento ou repete números (a confirmação em grupos) e fecha na primeira fala da IA sem nenhum
 * dos dois; [sistema] não abre nem fecha.
 */
export function mascararTranscricao(falas) {
  if (!Array.isArray(falas)) return [];
  let janela = false;
  return falas.map((f) => {
    const texto = String(f?.texto ?? '');
    if (f?.papel === 'ia') janela = PEDE_DOCUMENTO.test(texto) || (janela && temDigitos(texto, DIGITOS_NA_JANELA));
    const naJanela = janela && (f?.papel === 'ia' || f?.papel === 'visitante');
    return { ...f, texto: naJanela ? mascararDigitos(mascararTexto(texto), DIGITOS_NA_JANELA) : mascararTexto(texto) };
  });
}

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
/** Campos de nome nos argumentos das ferramentas. */
const CAMPOS_NOME = new Set(['nome', 'nome_visitante', 'nome_morador']);
/** Campos de texto livre: podem trazer documento ou telefone ditos. */
const TEXTO_MAX_LOG = 80;
const RESULTADO_TEXTO_MAX = 60;

/** Documento no log: os 3 primeiros e os 2 últimos caracteres (letras e números); curto → só asteriscos. */
export function mascararDocumento(v) {
  const d = String(v ?? '').replace(/[^0-9a-z]/gi, '').toUpperCase();
  if (d.length <= 5) return '*'.repeat(d.length);
  return `${d.slice(0, 3)}${'*'.repeat(d.length - 5)}${d.slice(-2)}`;
}

/** Nome no log: o primeiro nome e a inicial do último ("Vinicius R."). */
export function mascararNome(v) {
  const p = String(v ?? '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '';
  const resto = p.slice(1).filter((x) => !PARTICULAS.has(x.toLowerCase()));
  const primeiro = mascararTexto(p[0]).slice(0, 30);
  return resto.length ? `${primeiro} ${resto[resto.length - 1][0].toUpperCase()}.` : primeiro;
}

/**
 * Argumentos de uma ferramenta para o log: nome → primeiro nome + inicial; documento → 3 + 2
 * caracteres; texto livre (motivo, empresa, pergunta, texto, resumo) → sem 9+ dígitos, cortado;
 * booleanos, números e enums inteiros. Nunca telefone.
 */
export function mascararArgs(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    if (CAMPOS_NOME.has(k)) out[k] = mascararNome(v);
    else if (k === 'documento') out[k] = mascararDocumento(v);
    else if (typeof v === 'string') out[k] = mascararTexto(v).slice(0, TEXTO_MAX_LOG);
    else if (typeof v === 'boolean' || typeof v === 'number' || v == null) out[k] = v;
    else out[k] = '[objeto]';
  }
  return out;
}

/** Resultado de uma ferramenta para o log, em uma linha: textos cortados e mascarados. */
export function resumirResultado(r) {
  try {
    return JSON.stringify(r ?? null, (_k, v) => (typeof v === 'string' ? mascararTexto(v).slice(0, RESULTADO_TEXTO_MAX) : v));
  } catch {
    return '[resultado]';
  }
}
