import { cpfValido } from '../common/documento.util';
import { DIGITO_FALADO } from './documento-falado';
import { nomeProprio } from './nome-falado';
import { textoSimples } from './unidade-falada';

/** Sugestões tiradas da fala do visitante (a portaria confirma; nada é gravado sozinho). */
export interface SugestoesFala {
  nome?: string;
  /** Só os 11 dígitos. */
  cpf?: string;
  /** O que o visitante veio fazer ("entregar um documento"), curto e sem dígitos de documento. */
  motivo?: string;
  /** A fala é de entrega (iFood, encomenda, pacote...); `empresa` null quando não diz qual. */
  entrega?: { empresa: string | null };
}

/** Palavras entre os números que não são o documento (nem quebram a sequência). */
const SEPARADORES_CPF = new Set(['ponto', 'traco', 'hifen', 'barra']);

/**
 * CPF dito: percorre os tokens (algarismos, grupos de algarismos, dígitos por extenso), junta as
 * sequências contínuas (pontuação não quebra; palavra que não é dígito quebra) e devolve a primeira
 * janela de 11 dígitos consecutivos com dígito verificador válido.
 */
export function cpfNaFala(texto: string): string | null {
  const tokens = textoSimples(texto).split(' ').filter(Boolean);
  const sequencias: string[] = [];
  let atual = '';
  const fechar = () => {
    if (atual) sequencias.push(atual);
    atual = '';
  };
  for (const t of tokens) {
    if (/^\d+$/.test(t)) atual += t;
    else if (DIGITO_FALADO[t] !== undefined) atual += DIGITO_FALADO[t];
    else if (!SEPARADORES_CPF.has(t)) fechar();
  }
  fechar();
  // Primeiro as sequências de exatamente 11 dígitos; só sem nenhuma, a janela deslizante (DDI, CPF
  // repetido), e só em sequências de até 22 dígitos: número longo não é CPF.
  for (const seq of sequencias) {
    if (seq.length === 11 && cpfValido(seq)) return seq;
  }
  for (const seq of sequencias) {
    if (seq.length <= 11 || seq.length > 22) continue;
    for (let i = 0; i + 11 <= seq.length; i++) {
      const janela = seq.slice(i, i + 11);
      if (cpfValido(janela)) return janela;
    }
  }
  return null;
}

const GATILHOS_NOME = [
  /\bmeu nome (?:e|é)\s+/iu,
  /\bme chamo\s+/iu,
  /\bsou (?:o|a)\s+/iu,
  /\baqui (?:e|é) (?:o|a)\s+/iu,
  /\bsou\s+/iu,
];
const PARADA_NOME = new Set(
  'e vim vou to tô estou quero preciso pra para do apartamento apto bloco meu minha cpf rg'.split(' '),
);
const NAO_NOME = new Set(
  ('entregador entregadora prestador prestadora visita visitante eu morador moradora amigo amiga parente ' +
    'tecnico tecnica motoboy ifood uber correio correios um uma o a da de do das dos vizinho vizinha ' +
    'funcionario funcionaria filho filha irmao irma novo nova').split(' '),
);
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Nome dito depois de um gatilho ("meu nome é", "me chamo", "sou o/a"...), em nome próprio; senão null. */
export function nomeNaFala(texto: string): string | null {
  const t = String(texto ?? '');
  for (const gatilho of GATILHOS_NOME) {
    const m = gatilho.exec(t);
    if (!m) continue;
    const palavras: string[] = [];
    for (const bruta of t.slice(m.index + m[0].length).split(/\s+/)) {
      if (!bruta) continue;
      const letras = /^\p{L}+/u.exec(bruta)?.[0] ?? '';
      const pontuado = letras.length !== bruta.length;
      const baixa = letras.toLocaleLowerCase('pt-BR');
      if (!letras || PARADA_NOME.has(baixa) || PARADA_NOME.has(semAcento(baixa))) break;
      palavras.push(letras);
      if (pontuado || palavras.length >= 4) break;
    }
    if (!palavras.length) continue;
    if (NAO_NOME.has(semAcento(palavras[0].toLocaleLowerCase('pt-BR')))) return null;
    return nomeProprio(palavras.join(' '));
  }
  return null;
}

/** Teto do motivo mostrado ao morador e gravado na auditoria. */
export const MOTIVO_MAX = 80;

/**
 * Motivo limpo: sem sequência de 5+ dígitos (CPF, telefone; unidade "106" fica), espaços juntados,
 * no máximo 80 caracteres (cortado na palavra). null sem texto.
 */
export function limparMotivo(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let t = v.replace(/\d[\d./ -]*\d/g, (m) => (m.replace(/\D/g, '').length >= 5 ? ' ' : m));
  t = t.replace(/\s+/g, ' ').trim().replace(/[\s.,;:!?-]+$/u, '').trim();
  if (t.length > MOTIVO_MAX) {
    const corte = t.slice(0, MOTIVO_MAX + 1);
    const espaco = corte.lastIndexOf(' ');
    t = (espaco > 0 ? corte.slice(0, espaco) : t.slice(0, MOTIVO_MAX)).trim();
  }
  return t || null;
}

/** Gatilhos fortes do motivo (vale o que aparece primeiro na fala); nunca no meio de uma palavra. */
const GATILHOS_MOTIVO_FORTES = [
  /(?<![\p{L}\d])(?:estou|est[oô]|t[oô])\s+aqui\s+(?:para|pra)\s+/iu,
  /(?<![\p{L}\d])(?:vim|venho)(?:\s+aqui)?(?:\s+(?:para|pra))?\s+/iu,
  /(?<![\p{L}\d])vou\s+/iu,
  /(?<![\p{L}\d])é\s+(?:para|pra)\s+/iu,
];
/** Só sem nenhum gatilho forte: "pra instalar a internet". */
const GATILHO_MOTIVO_FRACO = /(?<![\p{L}\d])(?:para|pra)\s+/iu;
/** Palavras que encerram o motivo (começa o nome ou o documento). */
const PARADA_MOTIVO = new Set(['cpf', 'rg', 'cnh']);
const PARADA_MOTIVO_DUPLA = new Set(['meu nome', 'me chamo', 'meu cpf', 'meu rg']);
const SOBRA_INICIO_MOTIVO = new Set(['aqui', 'pra', 'para', 'e']);
const SOBRA_FIM_MOTIVO = new Set('e a o os as de do da dos das que pra para meu minha no na com um uma aqui'.split(' '));

/** Algarismos de uma palavra (escritos ou por extenso); null se ela não é número. */
function digitosDaPalavra(p: string): string | null {
  const s = textoSimples(p).replace(/ /g, '');
  if (!s) return null;
  if (/^\d+$/.test(s)) return s;
  return DIGITO_FALADO[s] ?? null;
}

/**
 * Motivo dito pelo visitante: depois de "vim", "vou", "é para", "estou aqui para" (ou, sem nenhum
 * desses, "pra") até o fim da frase; para antes do nome ("meu nome é"), do documento ("cpf", 5+
 * dígitos escritos ou falados). Curto (≤ 80). null se nada claro.
 */
export function motivoNaFala(fala: unknown): string | null {
  if (typeof fala !== 'string' || !fala.trim()) return null;
  // Documento escrito com pontuação ("123.456.789-09", "123,456") ou 5+ dígitos seguidos vira uma
  // parada ANTES de cortar a frase: o "." entre dígitos não pode encerrar a frase e deixar "123" no
  // motivo. Número curto sem pontuação (a unidade "106") fica.
  const texto = fala.replace(/\d+(?:\s*[.,/-]\s*\d+)+|\d{5,}/g, (m) => (m.replace(/\D/g, '').length >= 5 ? ' cpf ' : m));
  let melhor: RegExpExecArray | null = null;
  for (const g of GATILHOS_MOTIVO_FORTES) {
    const m = g.exec(texto);
    if (m && (!melhor || m.index < melhor.index || (m.index === melhor.index && m[0].length > melhor[0].length))) melhor = m;
  }
  melhor ??= GATILHO_MOTIVO_FRACO.exec(texto);
  if (!melhor) return null;
  const frase = texto.slice(melhor.index + melhor[0].length).split(/[.!?;,\n]/)[0];
  const palavras = frase.split(/\s+/).filter(Boolean);
  let fim = palavras.length;
  for (let i = 0; i < palavras.length; i++) {
    const p = textoSimples(palavras[i]);
    const dupla = `${p} ${textoSimples(palavras[i + 1] ?? '')}`;
    if (PARADA_MOTIVO.has(p) || PARADA_MOTIVO_DUPLA.has(dupla)) {
      fim = i;
      break;
    }
    let digitos = '';
    for (let j = i; j < palavras.length; j++) {
      const d = digitosDaPalavra(palavras[j]);
      if (d === null) break;
      digitos += d;
    }
    if (digitos.length >= 5) {
      fim = i;
      break;
    }
  }
  const escolhidas = palavras.slice(0, fim);
  while (escolhidas.length && SOBRA_INICIO_MOTIVO.has(textoSimples(escolhidas[0]))) escolhidas.shift();
  let motivo = limparMotivo(escolhidas.join(' '));
  if (!motivo) return null;
  const finais = motivo.split(' ');
  while (finais.length && SOBRA_FIM_MOTIVO.has(textoSimples(finais[finais.length - 1]))) finais.pop();
  motivo = finais.join(' ').trim();
  return /\p{L}{2,}/u.test(motivo) ? motivo : null;
}

/** Empresas de entrega (texto sem acento, minúsculo) → como mostrar. A mais específica antes. */
const EMPRESAS_ENTREGA: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bze delivery\b/, 'Zé Delivery'],
  [/\b(?:ifood|i food)\b/, 'iFood'],
  [/\brapp?i\b/, 'Rappi'],
  [/\bmercado ?livre\b/, 'Mercado Livre'],
  [/\bshop?pee?\b/, 'Shopee'],
  [/\bamazon\b/, 'Amazon'],
  [/\b(?:correios?|sedex)\b/, 'Correios'],
  [/\bloggi\b/, 'Loggi'],
  [/\bali ?express\b/, 'AliExpress'],
  [/\bshein\b/, 'Shein'],
  [/\b(?:magalu|magazine luiza)\b/, 'Magalu'],
  [/\buber ?eats\b/, 'Uber Eats'],
  [/\b99 ?food\b/, '99Food'],
  [/\bkeeta\b/, 'Keeta'],
  [/\bjadlog\b/, 'Jadlog'],
  [/\btotal express\b/, 'Total Express'],
];
/** Palavras de entrega sem empresa ("vim entregar um documento" NÃO é entrega: é visita com motivo). */
const PALAVRAS_ENTREGA = /\b(?:entregas?|entregador(?:a|es)?|encomendas?|pacotes?|delivery|motoboy)\b/;

/** A fala é de entrega? Empresa conhecida ou palavra de entrega; `empresa` null sem empresa. */
export function entregaNaFala(texto: unknown): { empresa: string | null } | null {
  if (typeof texto !== 'string') return null;
  const t = textoSimples(texto);
  if (!t) return null;
  for (const [re, empresa] of EMPRESAS_ENTREGA) if (re.test(t)) return { empresa };
  return PALAVRAS_ENTREGA.test(t) ? { empresa: null } : null;
}

export function sugestoesDaFala(texto: unknown): SugestoesFala {
  if (typeof texto !== 'string' || !texto.trim()) return {};
  const r: SugestoesFala = {};
  const nome = nomeNaFala(texto);
  if (nome) r.nome = nome;
  const cpf = cpfNaFala(texto);
  if (cpf) r.cpf = cpf;
  const motivo = motivoNaFala(texto);
  if (motivo) r.motivo = motivo;
  const entrega = entregaNaFala(texto);
  if (entrega) r.entrega = entrega;
  return r;
}
