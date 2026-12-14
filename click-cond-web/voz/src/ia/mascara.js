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
/**
 * A fala (da IA ou do visitante) pede, repete ou anuncia o documento ou o telefone. 12/12 (revisão da
 * integração): telefone/celular/whatsapp/zap também abrem a janela — o número ditado em pausas com uma
 * fala curta da IA no meio escapava da soma entre falas. Espelhado no limparTranscricao da API.
 */
const PEDE_DOCUMENTO = /\b(cpf|rg|cnh|documento|identidade|telefone|celular|whatsapp|zap)\b/i;
/**
 * 14/12 (spec 2026-12-14-ia-convite-pin; revisão final I6/minor 14): a PERGUNTA do PIN do convite (ou "código"/"senha"
 * dito) abre a janela no modo PIN — toda cifra do visitante some, mesmo ditada um número por fala. A dica "use o QR
 * Code ou o PIN no leitor" (sem pergunta) não abre: o número do apartamento dito depois fica.
 */
export const PEDE_PIN = /\bpin\b[^.!]*\?|seis n[uú]meros|\bc[oó]digo\b|\bsenha\b/i;
/**
 * Palavras de uma fala da IA que só convida a falar ("Pode dizer, por favor.", "Estou ouvindo.",
 * "Sim, pode continuar."): a fala feita só delas não fecha a janela (chamada 34, 11/12).
 */
const PALAVRAS_CONVITE = new Set(
  ('pode podes dizer diga falar fale continuar continue prossiga seguir siga ditar repetir repita sim claro ok certo ' +
    'tudo bem pois não por favor estou ouvindo escutando te escuto à vontade vá em frente então com calma devagar ' +
    'pausadamente mais uma vez o os seu número números aham uhum isso perfeito ótimo').split(' '),
);
/** Falas seguidas da IA sem número (nem do documento) que fecham a janela sem a confirmação. */
const FALAS_PARA_FECHAR = 4;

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

/** Entre duas falas emendadas: separador de fala (a SEQUENCIA atravessa). */
const EMENDA = ', ';

/**
 * Falas SEGUIDAS do visitante (sem fala da IA no meio; [sistema] não separa) lidas como uma só, como
 * se o ASR não tivesse cortado nas pausas: a sequência de 9 ou mais dígitos que atravessa a emenda
 * sai de cada fala em que tem um pedaço. Devolve os textos (brutos) com esses pedaços cortados.
 */
function cortarEmendas(falas) {
  const textos = falas.map((f) => String(f?.texto ?? ''));
  let trecho = [];
  const cortar = () => {
    if (trecho.length > 1) {
      const inicio = [];
      let pos = 0;
      for (const i of trecho) {
        inicio.push(pos);
        pos += textos[i].length + EMENDA.length;
      }
      const cortes = trecho.map(() => []);
      for (const m of trecho.map((i) => textos[i]).join(EMENDA).matchAll(SEQUENCIA)) {
        if (pesoDaSequencia(m[0]) < DIGITOS_SENSIVEIS) continue;
        trecho.forEach((i, k) => {
          const de = Math.max(m.index, inicio[k]);
          const ate = Math.min(m.index + m[0].length, inicio[k] + textos[i].length);
          if (de < ate) cortes[k].push([de - inicio[k], ate - inicio[k]]);
        });
      }
      trecho.forEach((i, k) => {
        for (const [de, ate] of cortes[k].reverse()) textos[i] = `${textos[i].slice(0, de)}[removido]${textos[i].slice(ate)}`;
      });
    }
    trecho = [];
  };
  falas.forEach((f, i) => {
    if (f?.papel === 'visitante') trecho.push(i);
    else if (f?.papel !== 'sistema') cortar();
  });
  cortar();
  return textos;
}

/** A fala da IA só convida a falar (todas as palavras são de PALAVRAS_CONVITE)? */
function soConvite(v) {
  const p = String(v ?? '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  return p.length > 0 && p.every((x) => PALAVRAS_CONVITE.has(x));
}

/**
 * A transcrição guardada sem documento nem telefone (revisão final M2; vazamento de 11/12). Além do
 * mascararTexto de cada fala (9+ dígitos):
 *
 * 1. Janela do documento: a fala da IA ou do visitante com cpf/rg/cnh/documento/identidade abre a
 *    janela; dentro dela, toda sequência de 3 ou mais dígitos sai das falas do visitante e da IA (o CPF
 *    ditado em pedaços, uma fala por pausa do ASR, e a confirmação em grupos). A janela só fecha numa
 *    fala da IA sem a palavra do documento, sem número e que não seja só convite a falar ("Pode
 *    dizer", "Estou ouvindo", "Sim, pode continuar") — e, ainda assim, só quando a IA já repetiu o
 *    número dentro da janela (a confirmação: o documento foi dado e conferido) ou quando é a
 *    FALAS_PARA_FECHAR-ésima fala assim desde o último número dito (o visitante recusou ou não tem).
 *    O convite nunca fecha: na chamada 34 o "Pode dizer, por favor." fechava a janela antes do CPF.
 * 2. Soma entre falas (cortarEmendas): falas SEGUIDAS do visitante (sem fala da IA no meio; [sistema]
 *    não separa) são lidas emendadas; a sequência que soma 9 ou mais dígitos atravessando a emenda sai
 *    de todas as falas em que tem pedaço, com ou sem janela (o "quatro cinco" da chamada 230, o "cinco
 *    dois" final da chamada 34, o telefone ditado em pausas). Unidade, bloco, idade e horário (poucos
 *    dígitos, em sequências separadas por palavras) ficam.
 *
 * [sistema] não abre nem fecha a janela.
 */
export function mascararTranscricao(falas) {
  if (!Array.isArray(falas)) return [];
  const cortados = cortarEmendas(falas);
  let janela = false;
  let modoPin = false;
  let repetiu = false;
  let semNumero = 0;
  return falas.map((f, i) => {
    const texto = String(f?.texto ?? '');
    const papel = f?.papel;
    if (papel === 'ia' || papel === 'visitante') {
      const pedePin = PEDE_PIN.test(texto);
      if (pedePin || PEDE_DOCUMENTO.test(texto)) {
        if (!janela) {
          repetiu = false;
          modoPin = false;
        }
        if (pedePin) modoPin = true;
        janela = true;
        semNumero = 0;
        if (papel === 'ia' && temDigitos(texto, DIGITOS_NA_JANELA)) repetiu = true;
      } else if (janela && papel === 'visitante') {
        // O visitante disse número: pode estar ditando; a contagem para fechar recomeça.
        if (temDigitos(texto, 1)) semNumero = 0;
      } else if (janela) {
        if (temDigitos(texto, DIGITOS_NA_JANELA)) {
          // A IA repetiu o número (a confirmação).
          repetiu = true;
          semNumero = 0;
        } else if (!soConvite(texto)) {
          semNumero += 1;
          if (repetiu || semNumero >= FALAS_PARA_FECHAR) janela = false;
        }
      }
    }
    const naJanela = janela && (papel === 'ia' || papel === 'visitante');
    const limpo = mascararTexto(cortados[i]);
    // Modo PIN: do visitante, qualquer cifra (o PIN ditado aos pedaços).
    const min = modoPin && papel === 'visitante' ? 1 : DIGITOS_NA_JANELA;
    return { ...f, texto: naJanela ? mascararDigitos(limpo, min) : limpo };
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
    // PIN do convite (14/12): nada dele no log.
    else if (k === 'pin_convite') out[k] = '******';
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
