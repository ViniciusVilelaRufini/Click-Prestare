import { cpfValido } from '../common/documento.util';

/**
 * Leitura de documento de identidade (RG, CNH, CIN) para o cadastro da portaria.
 *
 * A IA devolve um JSON; aqui ele vira só campos validados. Campo que não passa
 * na validação vira null e some da confiança: o porteiro preenche à mão, e
 * nunca recebe um CPF com dígito errado ou uma data impossível "lida" do papel.
 */

export type TipoDocumento = 'rg' | 'cnh' | 'cin' | 'outro';
export type CampoDocumento = 'nome' | 'cpf' | 'nascimento' | 'rg' | 'orgao_emissor';
export type Confianca = 'alta' | 'baixa';

export interface LeituraDocumento {
  tipo: TipoDocumento | null;
  nome: string | null;
  cpf: string | null; // 11 dígitos, sem pontuação
  nascimento: string | null; // AAAA-MM-DD
  rg: string | null;
  orgao_emissor: string | null;
}

export interface RespostaLeituraDocumento {
  leitura: LeituraDocumento;
  confianca: Partial<Record<CampoDocumento, Confianca>>;
}

export const INSTRUCAO_DOCUMENTO =
  'Você lê documentos de identidade brasileiros (RG, CNH, CIN) para o cadastro da portaria de um condomínio. ' +
  'Responda somente com JSON. Nunca invente: campo que não dá para ler com certeza vai como null.';

export const PROMPT_DOCUMENTO =
  'Leia o documento de identidade na foto. Responda APENAS um JSON com as chaves: ' +
  'tipo ("RG", "CNH", "CIN" ou "outro"), nome (nome completo do titular, nunca o da mãe ou do pai), ' +
  'cpf (só os 11 dígitos), nascimento (DD/MM/AAAA), rg (número do registro geral), ' +
  'orgao_emissor (ex.: "SSP/SP"), duvidas (lista das chaves que você leu com dúvida). Campo ausente ou ilegível: null.';

const CAMPOS: CampoDocumento[] = ['nome', 'cpf', 'nascimento', 'rg', 'orgao_emissor'];
const TIPOS = new Set<TipoDocumento>(['rg', 'cnh', 'cin']);

/** Valores que a IA devolve quando não leu o campo; tratados como ausentes (os mesmos da etiqueta). */
const PLACEHOLDER = /^(null|n\/?a|none|-+|desconhecido|ileg[ií]vel)$/i;

/** Partículas que ficam minúsculas quando o nome vem todo em caixa alta. */
const PARTICULAS = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

const FUSO_MS = 3 * 60 * 60 * 1000; // -03:00
const IDADE_MAXIMA = 120;

export function respostaDocumentoVazia(): RespostaLeituraDocumento {
  return {
    leitura: { tipo: null, nome: null, cpf: null, nascimento: null, rg: null, orgao_emissor: null },
    confianca: {},
  };
}

/** Texto aparado de string ou número; placeholder e vazio viram null. */
function textoLido(valor: unknown): string | null {
  if (typeof valor !== 'string' && typeof valor !== 'number') return null;
  const s = String(valor).trim();
  return s && !PLACEHOLDER.test(s) ? s : null;
}

export function normalizarCpfLido(valor: unknown): string | null {
  const s = textoLido(valor);
  if (!s) return null;
  const digitos = s.replace(/\D/g, '');
  return digitos.length === 11 && cpfValido(digitos) ? digitos : null;
}

function dataReal(ano: number, mes: number, dia: number): boolean {
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/**
 * Data de nascimento em AAAA-MM-DD: aceita DD/MM/AAAA ou AAAA-MM-DD, tem de
 * existir no calendário, ser anterior a hoje (fuso -03:00) e dar idade ≤ 120.
 */
export function normalizarNascimentoLido(valor: unknown, hoje: Date): string | null {
  if (typeof valor !== 'string') return null;
  const s = valor.trim();
  let ano: number, mes: number, dia: number;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (br) [dia, mes, ano] = [Number(br[1]), Number(br[2]), Number(br[3])];
  else if (iso) [ano, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return null;
  if (!dataReal(ano, mes, dia)) return null;

  const data = `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}`;
  const hojeLocal = new Date(hoje.getTime() - FUSO_MS).toISOString().slice(0, 10);
  if (data >= hojeLocal) return null;
  const limite = `${Number(hojeLocal.slice(0, 4)) - IDADE_MAXIMA}${hojeLocal.slice(4)}`;
  return data >= limite ? data : null;
}

function capitalizar(palavra: string): string {
  return palavra
    .split('-')
    .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : p))
    .join('-');
}

/**
 * Nome com espaços colapsados, de 3 a 120 caracteres e pelo menos duas letras.
 * Todo em caixa alta (como sai no RG/CNH) vira nome normal, com as partículas
 * (da, das, de, do, dos, e) minúsculas; em outra caixa fica como veio.
 */
export function normalizarNomeLido(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const s = valor.replace(/\s+/g, ' ').trim();
  if (!s || PLACEHOLDER.test(s)) return null;
  if (s.length < 3 || s.length > 120) return null;
  if ((s.match(/\p{L}/gu) ?? []).length < 2) return null;
  const tudoMaiusculo = s === s.toUpperCase() && s !== s.toLowerCase();
  if (!tudoMaiusculo) return s;
  return s
    .toLowerCase()
    .split(' ')
    .map((palavra, i) => (i > 0 && PARTICULAS.has(palavra) ? palavra : capitalizar(palavra)))
    .join(' ');
}

function normalizarRgLido(valor: unknown): string | null {
  const s = textoLido(valor);
  if (!s) return null;
  return s.length <= 20 && /^[0-9A-Za-z./ -]+$/.test(s) && /\d/.test(s) ? s : null;
}

function normalizarOrgaoLido(valor: unknown): string | null {
  const s = textoLido(valor);
  if (!s) return null;
  const maiusculo = s.toUpperCase();
  return maiusculo.length <= 15 && /^[\p{L}/-]+$/u.test(maiusculo) && /\p{L}/u.test(maiusculo) ? maiusculo : null;
}

function normalizarTipoLido(valor: unknown): TipoDocumento | null {
  const s = textoLido(valor);
  if (!s) return null;
  const t = s.toLowerCase() as TipoDocumento;
  return TIPOS.has(t) ? t : 'outro';
}

/** O objeto JSON da resposta: puro, dentro de cerca ``` ou entre o primeiro `{` e o último `}`. */
function objetoDaResposta(texto: string): Record<string, unknown> | null {
  if (!texto) return null;
  let corpo = texto.trim();
  const cerca = corpo.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (cerca) corpo = cerca[1].trim();
  let obj: unknown;
  try {
    obj = JSON.parse(corpo);
  } catch {
    const ini = corpo.indexOf('{');
    const fim = corpo.lastIndexOf('}');
    if (ini < 0 || fim <= ini) return null;
    try {
      obj = JSON.parse(corpo.slice(ini, fim + 1));
    } catch {
      return null;
    }
  }
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
}

/** Resposta da IA → campos validados, com confiança `alta` (ou `baixa` nas chaves de `duvidas`). */
export function extrairLeituraDocumento(texto: string, hoje: Date = new Date()): RespostaLeituraDocumento {
  const out = respostaDocumentoVazia();
  const obj = objetoDaResposta(texto);
  if (!obj) return out;

  const l = out.leitura;
  l.nome = normalizarNomeLido(obj['nome']);
  l.cpf = normalizarCpfLido(obj['cpf']);
  l.nascimento = normalizarNascimentoLido(obj['nascimento'], hoje);
  l.rg = normalizarRgLido(obj['rg']);
  l.orgao_emissor = normalizarOrgaoLido(obj['orgao_emissor']);

  const algumCampo = CAMPOS.some((c) => l[c] !== null);
  // Algum campo lido sem tipo legível: o documento existe, só não se sabe qual — 'outro'.
  l.tipo = algumCampo ? (normalizarTipoLido(obj['tipo']) ?? 'outro') : null;

  const duvidas = new Set(
    (Array.isArray(obj['duvidas']) ? obj['duvidas'] : [])
      .filter((d): d is string => typeof d === 'string')
      .map((d) => d.trim().toLowerCase()),
  );
  for (const c of CAMPOS) {
    if (l[c] !== null) out.confianca[c] = duvidas.has(c) ? 'baixa' : 'alta';
  }
  return out;
}
