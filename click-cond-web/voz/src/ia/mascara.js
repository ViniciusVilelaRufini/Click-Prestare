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
