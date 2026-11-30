// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/documento-falado.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
import { cpfValido, erroDocumento, somenteDigitos } from './documento.util.js';
import { PessoasService } from './pessoas.service.js';
import { textoSimples } from './unidade-falada.js';
import { distancia } from './nome-falado.js';
/**
 * Documento DITO à portaria virtual (a IA transcreve o que ouviu). Nunca volta para a IA nem para o
 * console: só serve, por dentro da API, para conferir o convite de hoje e a Pessoa do cadastro.
 */
/** Documento como o cadastro grava (só letras e números, maiúsculas); vazio → null. */
export function normalizarDocumento(doc) {
    return PessoasService.normalizarDoc(doc);
}
/** Documento dito, normalizado como no cadastro; CPF/CNPJ com dígito errado (a IA ouviu mal) → null. */
export function documentoDoPedido(doc) {
    return doc && !erroDocumento(doc) ? normalizarDocumento(doc) : null;
}
/** Tipos que o visitante pode dizer (`documento_tipo`). */
const TIPOS_DOCUMENTO = ['cpf', 'rg', 'outro'];
/** Sem `documento_tipo`, documento mais curto que isto (normalizado) não identifica ninguém (leva 2, A3). */
export const DOCUMENTO_SEM_TIPO_MIN = 5;
/**
 * Documento dito que serve para IDENTIFICAR (convite de hoje, Pessoa do cadastro): o de
 * `documentoDoPedido`, e sem `documento_tipo` só com 5 caracteres ou mais (um "12" solto não
 * identifica). Null quando não serve.
 */
export function documentoQueIdentifica(doc, tipo) {
    const d = documentoDoPedido(doc);
    if (!d)
        return null;
    const comTipo = typeof tipo === 'string' && TIPOS_DOCUMENTO.includes(tipo);
    return comTipo || d.length >= DOCUMENTO_SEM_TIPO_MIN ? d : null;
}
/**
 * O que a IA anotou não é o documento que o visitante disse: a IA pergunta de novo.
 * - `cpf`: sem 11 dígitos ou com dígito verificador errado;
 * - `rg` com 11 dígitos que não são um CPF válido (leva 2, A4: é um CPF ouvido errado).
 * Sem documento ou sem `documento_tipo` (serviço de voz antigo): false — vale a regra de antes.
 */
export function cpfDitoInvalido(doc, tipo) {
    if ((tipo !== 'cpf' && tipo !== 'rg') || typeof doc !== 'string' || !doc.trim())
        return false;
    const digitos = somenteDigitos(doc);
    if (tipo === 'rg')
        return digitos.length === 11 && !cpfValido(digitos);
    return !cpfValido(digitos);
}
/** Algarismos ditos por extenso (sem acento). "meia" = 6, como se fala em telefone e documento. */
export const DIGITO_FALADO = {
    zero: '0', um: '1', uma: '1', dois: '2', duas: '2', tres: '3', quatro: '4',
    cinco: '5', seis: '6', meia: '6', sete: '7', oito: '8', nove: '9',
};
/** Palavras que a IA escreve entre os números e não são o documento. */
const IGNORADAS = new Set(['ponto', 'traco', 'hifen', 'barra', 'cpf', 'rg', 'cnh']);
/** Sigla do estado no começo do RG ("MG-12.345.678"). */
const UFS = new Set('ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split(' '));
/** Já em algarismos: sigla do estado opcional, dígitos com pontuação e o X final do RG. */
const JA_EM_ALGARISMOS = /^(?:([a-z]{2})[\s.\-]*)?[\d\s.\-\/,]*\d[\s.\-]*x?$/i;
/**
 * Leva 2, D1 (auditoria): o documento como a IA escreveu o que ouviu, em algarismos. "quatro cinco
 * três ponto…" → "453…"; "xis"/"x" → X, só no fim (dígito do RG); "ponto", "traço", "hífen",
 * "barra" e espaços somem; a sigla do estado no começo fica. Letra que sobrar (número por extenso
 * composto, "quatrocentos", palavra solta) → `invalido`: a IA pergunta de novo. Já em algarismos
 * (com pontuação) volta como veio. Vazio → `{ texto: null, invalido: false }`.
 */
export function documentoFalado(v) {
    const bruto = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    if (!bruto)
        return { texto: null, invalido: false };
    const ja = JA_EM_ALGARISMOS.exec(bruto);
    if (ja && (!ja[1] || UFS.has(ja[1].toLowerCase())))
        return { texto: bruto, invalido: false };
    const ruim = { texto: null, invalido: true };
    let uf = '';
    let digitos = '';
    let x = false;
    const tokens = textoSimples(bruto).split(' ').filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (IGNORADAS.has(t))
            continue;
        if (x)
            return ruim; // nada depois do X
        const colado = /^([a-z]{2})(\d+)(x?)$/.exec(t);
        if (!digitos && !uf && UFS.has(t))
            uf = t.toUpperCase();
        else if (!digitos && !uf && colado && UFS.has(colado[1])) {
            uf = colado[1].toUpperCase();
            digitos = colado[2];
            x = !!colado[3];
        }
        else if (DIGITO_FALADO[t])
            digitos += DIGITO_FALADO[t];
        else if (/^\d+$/.test(t))
            digitos += t;
        else if (/^\d+x$/.test(t)) {
            digitos += t.slice(0, -1);
            x = true;
        }
        else if (t === 'x' || t === 'xis')
            x = true;
        else
            return ruim;
    }
    if (!digitos)
        return ruim;
    return { texto: `${uf}${digitos}${x ? 'X' : ''}`, invalido: false };
}
/** No bloqueio, documento com pelo menos isto de dígitos aceita 1 dígito de diferença (B2). */
export const BLOQUEIO_DOC_TOLERANTE_MIN = 7;
/**
 * Documento dito × documento de uma pessoa bloqueada (leva 2, B2): `exato` (normalizados iguais),
 * `parecido` (a 1 edição — troca, a mais ou a menos — com 7+ dígitos nos dois) ou null.
 */
export function documentoParecido(dito, bloqueado) {
    const a = normalizarDocumento(dito);
    const b = normalizarDocumento(bloqueado);
    if (!a || !b)
        return null;
    if (a === b)
        return 'exato';
    const digitos = Math.min(somenteDigitos(a).length, somenteDigitos(b).length);
    return digitos >= BLOQUEIO_DOC_TOLERANTE_MIN && distancia(a, b, 1) <= 1 ? 'parecido' : null;
}
