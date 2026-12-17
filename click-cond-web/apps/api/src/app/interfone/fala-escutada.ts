import { cpfValido } from '../common/documento.util';
import { PRENOMES } from './dados/nomes-brasil.dados';
import { DIGITO_FALADO } from './documento-falado';
import { nomeProprio } from './nome-falado';
import { textoSimples, trocarNumerosPorExtenso } from './unidade-falada';
import { EMPRESAS_ENTREGA, empresaDeEntregaNoTexto } from '../common/entrega-interfone';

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
 * As falas da janela que o serviço de voz manda: uma por linha (o voz novo junta os trechos finais com
 * quebra de linha). Sem quebra (voz antigo), o texto todo é uma fala só.
 */
function falasDoTrecho(texto: string): string[] {
  return String(texto ?? '').split(/\r?\n/).filter((f) => f.trim());
}

/**
 * CPF dito: em cada fala, percorre os tokens (algarismos, grupos de algarismos, dígitos por extenso),
 * junta as sequências contínuas (pontuação não quebra; palavra que não é dígito quebra) e devolve a
 * primeira sequência de EXATAMENTE 11 dígitos com dígito verificador válido. Auditoria 30/11: nunca
 * junta pedaços de falas diferentes (duas vozes, ruído) nem procura um CPF dentro de número maior.
 */
export function cpfNaFala(texto: string): string | null {
  for (const fala of falasDoTrecho(texto)) {
    const tokens = textoSimples(fala).split(' ').filter(Boolean);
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
    // Escuta 17/12: o CPF ditado em grupos por extenso ("cento e onze, quatrocentos e...") só aparece depois
    // de trocar os números por extenso por algarismos.
    for (const seq of [...sequencias, ...sequenciasNumericas(fala)]) {
      if (seq.length === 11 && cpfValido(seq)) return seq;
    }
  }
  return null;
}

/**
 * Sequências de algarismos de UMA fala depois de trocar os números por extenso ("cento e onze, quatrocentos e
 * quarenta e quatro" → "111444"): pontuação, "ponto"/"traço"/"barra" e o "e" entre os grupos não quebram;
 * qualquer outra palavra quebra.
 */
export function sequenciasNumericas(fala: string): string[] {
  const sequencias: string[] = [];
  let atual = '';
  for (const t of trocarNumerosPorExtenso(fala).split(' ').filter(Boolean)) {
    if (/^\d+$/.test(t)) atual += t;
    else if (t !== 'e' && !SEPARADORES_CPF.has(t)) {
      if (atual) sequencias.push(atual);
      atual = '';
    }
  }
  if (atual) sequencias.push(atual);
  return sequencias;
}

/** "é o João": gatilho fraco, só no começo da fala e só com prenome conhecido (IBGE). */
const GATILHO_E_O = /^\s*é (?:o|a)\s+/iu;
const GATILHOS_NOME = [
  // Teste do dono 17/12: "Meu nome completo é Vinícius Vilela Rufini".
  /\b(?:meu )?nome completo (?:e|é)\s+/iu,
  /\bmeu nome (?:e|é)\s+/iu,
  /\bme chamo\s+/iu,
  /\bsou (?:o|a)\s+/iu,
  /\baqui (?:e|é) (?:o|a)\s+/iu,
  /\bsou\s+/iu,
  // Revisão 17/12: "é o João" (só no começo da fala: "o apartamento é o 106" não), "pode me chamar de", "o nome é".
  GATILHO_E_O,
  /\bpode (?:me )?chamar de\s+/iu,
  /\bo nome (?:e|é)\s+/iu,
];
const PARADA_NOME = new Set(
  'e vim vou to tô estou quero preciso pra para do apartamento apto bloco meu minha cpf rg'.split(' '),
);
/**
 * Auditoria 30/11: "sou <profissão>" ("sou pedreiro", "sou a diarista") não é nome. Sem acento, no
 * masculino e no feminino.
 */
const PROFISSOES =
  'pedreiro pedreira eletricista encanador encanadora pintor pintora jardineiro jardineira diarista faxineiro ' +
  'faxineira empregada domestica baba cuidador cuidadora enfermeiro enfermeira medico medica motorista porteiro ' +
  'porteira zelador zeladora mecanico mecanica marceneiro marceneira carpinteiro serralheiro vidraceiro gesseiro ' +
  'azulejista instalador instaladora montador montadora dedetizador dedetizadora piscineiro corretor corretora ' +
  'advogado advogada engenheiro engenheira arquiteto arquiteta professor professora personal fisioterapeuta ' +
  'veterinario veterinaria carteiro carteira vendedor vendedora representante consultor consultora fiscal ' +
  'vigilante seguranca policial bombeiro bombeira leiturista tecnico tecnica manicure cabeleireiro cabeleireira ' +
  'massagista nutricionista psicologa psicologo dentista entregadores prestadores';
const NAO_NOME = new Set(
  ('entregador entregadora prestador prestadora visita visitante eu morador moradora amigo amiga parente ' +
    'tecnico tecnica motoboy ifood uber correio correios um uma o a da de do das dos vizinho vizinha ' +
    'funcionario funcionaria filho filha irmao irma novo nova ' +
    // Revisão 17/12 ("é o primo dele", "é a entrega", "é o pessoal da obra", "é o seguinte").
    'primo prima tio tia sobrinho sobrinha neto neta pai mae avo marido esposa mulher namorado namorada cunhado ' +
    'cunhada sogro sogra pessoal gente rapaz moco moca senhor senhora seguinte mesmo entrega encomenda pacote ' +
    'delivery pedido ' +
    PROFISSOES).split(' '),
);
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Palavra (min\u00fascula, sem acento) que encerra ou desqualifica um nome dito com gatilho: papel, profiss\u00e3o,
 * artigo, verbo de chegada ("vim", "vou"), unidade, documento. A escuta do porteiro (17/12) usa a mesma
 * lista para a fala solta sem gatilho.
 */
export function palavraForaDoNome(p: string): boolean {
  return NAO_NOME.has(p) || PARADA_NOME.has(p);
}

/**
 * Nome dito depois de um gatilho ("meu nome é", "me chamo", "sou o/a"...), em nome próprio; senão null.
 * Escuta 17/12: cada linha do trecho é uma fala e o nome nunca atravessa a quebra ("Meu nome é Vinícius\nQual
 * é o sobrenome" virava "Vinícius Qual"). Vale a primeira fala com nome.
 */
export function nomeNaFala(texto: string): string | null {
  for (const fala of falasDoTrecho(texto)) {
    const nome = nomeNumaFala(fala);
    if (nome) return nome;
  }
  return null;
}

function nomeNumaFala(t: string): string | null {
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
    // Revisão final 17/12 (m-6): papel no lugar do nome não encerra a busca; o gatilho seguinte ainda vale
    // ("É o entregador, o nome é Carlos").
    if (NAO_NOME.has(semAcento(palavras[0].toLocaleLowerCase('pt-BR')))) continue;
    // Bancada 17/12: o "é o/a" é gatilho fraco — só com um prenome conhecido logo depois ("É o Igor.").
    if (gatilho === GATILHO_E_O && !PRENOMES.has(textoSimples(palavras[0]))) continue;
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

/**
 * Empresas de entrega: a lista única fica em common/entrega-interfone.ts (comida x pacote, decisão do
 * dono de 01/12). Reexportada aqui para quem já a importava deste arquivo.
 */
export { empresaDeEntregaNoTexto };

/** Palavras de entrega ("vim entregar um documento" NÃO é entrega: é visita com motivo). */
const PALAVRAS_ENTREGA = /\b(?:entregas?|entregador(?:a|es)?|encomendas?|pacotes?|pedidos?|delivery|motoboy)\b/;

/**
 * A fala é de entrega? R-entrega (auditoria 30/11): só com empresa conhecida E palavra de entrega na
 * MESMA fala ("sou do iFood, tenho uma entrega"). Palavra solta ("tenho uma entrega") ou empresa solta
 * ("sou do iFood") não marca; a palavra dentro do nome da empresa ("Zé Delivery") não conta.
 */
export function entregaNaFala(texto: unknown): { empresa: string | null } | null {
  if (typeof texto !== 'string') return null;
  for (const fala of falasDoTrecho(texto)) {
    const t = textoSimples(fala);
    if (!t) continue;
    for (const { re, nome: empresa } of EMPRESAS_ENTREGA) {
      if (!re.test(t)) continue;
      if (PALAVRAS_ENTREGA.test(t.replace(new RegExp(re.source, 'g'), ' '))) return { empresa };
    }
  }
  return null;
}

/** Uma sugestão da escuta guardada: o valor e se já foi confirmado (ouvido em dois trechos). */
export interface SugestaoGuardada {
  valor: string | null;
  confirmada: boolean;
}

/**
 * Auditoria 30/11 (ruído, duas vozes): a primeira sugestão CONFIRMADA — o mesmo valor ouvido em dois
 * trechos — fica; outra voz dizendo outro nome depois não troca. Antes de confirmar, a nova troca.
 * Comparação sem acento e sem caixa.
 */
export function juntarSugestao(atual: SugestaoGuardada, nova: string | null | undefined): SugestaoGuardada {
  if (!nova) return atual;
  if (atual.confirmada && atual.valor) return atual;
  if (atual.valor && textoSimples(atual.valor) === textoSimples(nova)) return { valor: atual.valor, confirmada: true };
  return { valor: nova, confirmada: false };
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
