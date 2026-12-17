/**
 * Leitura do documento (RG, CNH, CIN) pela IA, no console: a regra "preencher só o vazio".
 *
 * O que o porteiro já digitou nunca é sobrescrito. Valor lido diferente do digitado
 * vira só um aviso de divergência. O RG não entra: os campos de documento do console
 * aceitam só CPF/CNPJ.
 */

export type CampoForm = 'nome' | 'documento' | 'nascimento';

/** Espelho do formato devolvido por `POST condominios/:id/documento/ler`. */
export interface RespostaLeituraDocumento {
  leitura: {
    tipo: string | null;
    nome: string | null;
    cpf: string | null; // 11 dígitos
    nascimento: string | null; // AAAA-MM-DD
    rg: string | null;
    orgao_emissor: string | null;
  };
  confianca: Partial<Record<string, 'alta' | 'baixa'>>;
}

export interface ResultadoLeitura {
  /** Só os campos que estavam vazios. documento = '000.000.000-00'; nascimento = 'DD/MM/AAAA'. */
  valores: Partial<Record<CampoForm, string>>;
  preenchidos: CampoForm[];
  divergentes: CampoForm[];
  /** Dos preenchidos, os que a IA leu com dúvida. */
  baixaConfianca: CampoForm[];
}

/** Textos ao lado de cada campo (as telas mostram abaixo do campo). */
export const TEXTO_LIDO_DOCUMENTO = 'lido do documento — confira';
export const TEXTO_LIDO_DOCUMENTO_BAIXA = 'lido do documento — confira com atenção';
export const TEXTO_DIVERGE_DOCUMENTO = 'o documento diz outro valor — confira';

const ORDEM: readonly CampoForm[] = ['nome', 'documento', 'nascimento'];

/** Campo do formulário → chave da leitura. */
const CHAVE_LEITURA: Record<CampoForm, 'nome' | 'cpf' | 'nascimento'> = {
  nome: 'nome',
  documento: 'cpf',
  nascimento: 'nascimento',
};

const ROTULO_RESUMO: Record<CampoForm, string> = {
  nome: 'nome',
  documento: 'CPF',
  nascimento: 'data de nascimento',
};

/** Vazio é o que não tem letra nem dígito (máscara `___.___.___-__` conta como vazio). */
function vazio(valor: string | null | undefined): boolean {
  return !/[\p{L}\p{N}]/u.test(valor ?? '');
}

function digitos(valor: string): string {
  return valor.replace(/\D/g, '');
}

function nomeComparavel(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** 'DD/MM/AAAA' ou 'AAAA-MM-DD' → 'AAAA-MM-DD'; outro formato volta como veio. */
function dataComparavel(valor: string): string {
  const v = valor.trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return v;
}

function formatarCpf(cpf: string): string | null {
  const d = digitos(cpf);
  if (d.length !== 11) return null;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatarNascimento(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/** Valor lido já no formato do campo do console; null quando não há o que usar. */
function valorLido(campo: CampoForm, r: RespostaLeituraDocumento): string | null {
  const bruto = r.leitura[CHAVE_LEITURA[campo]];
  if (!bruto || vazio(bruto)) return null;
  if (campo === 'documento') return formatarCpf(bruto);
  if (campo === 'nascimento') return formatarNascimento(bruto);
  return bruto.trim();
}

function iguais(campo: CampoForm, atual: string, lido: string): boolean {
  if (campo === 'documento') {
    // Documento mascarado da lista (`***.***.*47-25`): confere só o que aparece.
    if (atual.includes('*')) {
      const a = atual.trim();
      return a.length === lido.length && [...a].every((ch, i) => ch === '*' || ch === lido[i]);
    }
    return digitos(atual) === digitos(lido);
  }
  if (campo === 'nascimento') return dataComparavel(atual) === dataComparavel(lido);
  return nomeComparavel(atual) === nomeComparavel(lido);
}

/** A leitura não trouxe nada que o console use (nome, CPF ou nascimento). */
export function leituraVazia(r: RespostaLeituraDocumento): boolean {
  return ORDEM.every((campo) => valorLido(campo, r) === null);
}

export function aplicarLeituraDocumento(
  atuais: Partial<Record<CampoForm, string | null | undefined>>,
  campos: readonly CampoForm[],
  r: RespostaLeituraDocumento,
): ResultadoLeitura {
  const res: ResultadoLeitura = { valores: {}, preenchidos: [], divergentes: [], baixaConfianca: [] };
  for (const campo of ORDEM) {
    if (!campos.includes(campo)) continue;
    const lido = valorLido(campo, r);
    if (lido === null) continue;
    const atual = atuais[campo];
    if (vazio(atual)) {
      res.valores[campo] = lido;
      res.preenchidos.push(campo);
      if (r.confianca?.[CHAVE_LEITURA[campo]] === 'baixa') res.baixaConfianca.push(campo);
    } else if (!iguais(campo, atual as string, lido)) {
      res.divergentes.push(campo);
    }
  }
  return res;
}

export function resumoLeitura(res: ResultadoLeitura): string {
  const preenchidos = ORDEM.filter((c) => res.preenchidos.includes(c));
  if (preenchidos.length === 0) return 'Nada a preencher: os campos já estavam preenchidos.';
  return `Preenchido do documento: ${preenchidos.map((c) => ROTULO_RESUMO[c]).join(', ')} — confira.`;
}
