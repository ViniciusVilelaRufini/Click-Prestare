// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/documento-falado.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
import { cpfValido, erroDocumento, somenteDigitos } from './documento.util.js';
import { PessoasService } from './pessoas.service.js';
import { textoSimples, trocarNumerosPorExtenso } from './unidade-falada.js';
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
/**
 * Desencontros 12/12 (documento#7): a pessoa disse o RG e a IA mandou documento_tipo cpf. Com letra (X no fim,
 * UF no começo) ou com o órgão emissor no fim (que só a leitura do RG aceita), nunca é um CPF: o tipo vira rg,
 * e não "o CPF anotado não confere". Só algarismos (o CPF cortado pelo meio-duplex) segue cpf e conferido.
 */
export function tipoDoDocumentoDito(bruto, tipo) {
    if (tipo !== 'cpf' || typeof bruto !== 'string' || !bruto.trim())
        return tipo;
    const comoRg = documentoFalado(bruto, 'rg');
    if (comoRg.invalido || !comoRg.texto)
        return tipo;
    if (/[a-z]/i.test(comoRg.texto))
        return 'rg';
    return documentoFalado(bruto, 'cpf').invalido ? 'rg' : tipo;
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
/**
 * Revisão 12/12: o verbo e o artigo da frase antes do número ("é 12.345.678-9", "o 1234567890", "o RG é…") saem
 * do começo — no RG eram lidos como a letra do estado e o CPF cortado virava um RG inventado ("E1234567890").
 */
const ANTES_DO_NUMERO = new Set(['a', 'e', 'o', 'eh']);
/** A letra do estado no começo do RG ("M 8123456", o RG antigo de MG): só a inicial de um estado, fora a/e/o. */
const LETRA_DO_ESTADO = new Set([...UFS].map((u) => u[0]).filter((l) => !ANTES_DO_NUMERO.has(l)));
/** Já em algarismos: sigla do estado opcional, dígitos com pontuação e o X final do RG. */
const JA_EM_ALGARISMOS = /^(?:([a-z]{2})[\s.\-]*)?[\d\s.\-\/,]*\d[\s.\-]*x?$/i;
/**
 * Desencontros 12/12 (caçador documento#1): o que vem DEPOIS dos números do RG e não é documento — o órgão
 * emissor, a UF ou o estado por extenso ("12.345.678-9 SSP/SP", "de SP", "SSP de São Paulo"). Só no fim.
 */
const FIM_DO_RG = new Set([
    ...UFS,
    ...'ssp sesp sds sejusp sspds pc pcmg pcsp pcrj detran iip ifp iirgd igp dpt dgpc orgao emissor expedidor emissao de do da'.split(' '),
    ...'acre alagoas amapa amazonas bahia ceara distrito federal espirito santo goias maranhao mato grosso sul minas gerais para paraiba parana pernambuco piaui rio janeiro grande norte rondonia roraima santa catarina sao paulo sergipe tocantins'.split(' '),
]);
/** Palavras que nomeiam o documento (tipo `outro`): saem de qualquer lugar ("RNM V123456-7"). */
const NOMES_DE_DOCUMENTO = new Set([
    'passaporte', 'rnm', 'crnm', 'rne', 'protocolo', 'refugio', 'refugiado', 'estrangeiro', 'documento', 'numero', 'identidade', 'carteira',
]);
/** Enchimento nas pontas do documento `outro` ("é o RNM…", "…, é esse"). */
const ENCHIMENTO_OUTRO = new Set(['e', 'o', 'a', 'de', 'do', 'da', 'meu', 'minha', 'esse', 'este', 'eh']);
/** Letra dita pelo nome no documento `outro` ("efe zê um dois…"); "a", "e" e "o" já são a letra. */
const LETRA_FALADA_DOC = {
    be: 'B', ce: 'C', efe: 'F', ge: 'G', aga: 'H', jota: 'J', ca: 'K', ele: 'L', eme: 'M', ene: 'N', pe: 'P', que: 'Q',
    erre: 'R', esse: 'S', te: 'T', ve: 'V', dabliu: 'W', xis: 'X', ipsilon: 'Y', ze: 'Z',
};
/** Documento `outro` precisa de pelo menos isto de dígitos (passaporte e RNM têm 6 a 9). */
const OUTRO_DIGITOS_MIN = 4;
/** Letras soltas de até isto no documento `outro` (o prefixo do passaporte, 1 ou 2); palavra maior não é documento. */
const OUTRO_LETRAS_MAX = 2;
/**
 * Passaporte, RNM/CRNM ou outro documento com letras (`documento_tipo` outro): as letras fazem parte dele
 * ("V123456-7", "FZ123456", "efe zê um dois…"). Os nomes do documento saem de qualquer lugar e o
 * enchimento sai das pontas. Precisa de 4 dígitos ou mais; palavra que sobrar → inválido.
 */
function outroDocumentoFalado(bruto) {
    const ruim = { texto: null, invalido: true };
    let tokens = textoSimples(bruto).split(' ').filter(Boolean);
    const sobra = (t) => ENCHIMENTO_OUTRO.has(t) || NOMES_DE_DOCUMENTO.has(t) || IGNORADAS.has(t);
    // Corrida de enchimento nas pontas ("é o RNM …", "… é o RNM"): sai quando tem 2+ palavras ou uma palavra
    // de verdade; "a", "e" ou "o" sozinho na ponta pode ser a letra do documento e fica.
    const tirar = (corrida) => corrida.length >= 2 || corrida.some((t) => t.length > 1);
    let k = 0;
    while (k < tokens.length && sobra(tokens[k]))
        k++;
    if (k < tokens.length && tirar(tokens.slice(0, k)))
        tokens = tokens.slice(k);
    let f = tokens.length;
    while (f > 0 && sobra(tokens[f - 1]))
        f--;
    if (f > 0 && tirar(tokens.slice(f)))
        tokens = tokens.slice(0, f);
    tokens = tokens.filter((t) => !NOMES_DE_DOCUMENTO.has(t) && !IGNORADAS.has(t));
    let texto = '';
    for (const t of tokens) {
        if (DIGITO_FALADO[t])
            texto += DIGITO_FALADO[t];
        else if (Object.hasOwn(LETRA_FALADA_DOC, t))
            texto += LETRA_FALADA_DOC[t];
        else if (/^[a-z]*\d[a-z0-9]*$/.test(t) || (/^[a-z]+$/.test(t) && t.length <= OUTRO_LETRAS_MAX))
            texto += t.toUpperCase();
        else
            return ruim;
    }
    return somenteDigitos(texto).length >= OUTRO_DIGITOS_MIN ? { texto, invalido: false } : ruim;
}
/**
 * Desencontros 12/12 (caçador documento#8): o CPF ditado em grupos por extenso ("trezentos e vinte e um,
 * seiscentos e cinquenta e quatro, …, noventa e um") — o jeito mais comum no Brasil. Só vale com 11
 * dígitos e o dígito verificador certo; senão null (inválido, como antes).
 */
function cpfEmGrupos(bruto) {
    const tokens = trocarNumerosPorExtenso(bruto)
        .split(' ')
        .filter((t) => t && !IGNORADAS.has(t) && t !== 'e');
    if (!tokens.length || !tokens.every((t) => /^\d+$/.test(t)))
        return null;
    const digitos = tokens.join('');
    return digitos.length === 11 && cpfValido(digitos) ? digitos : null;
}
/**
 * Leva 2, D1 (auditoria): o documento como a IA escreveu o que ouviu, em algarismos. "quatro cinco
 * três ponto…" → "453…"; "xis"/"x" → X, só no fim (dígito do RG); "ponto", "traço", "hífen",
 * "barra" e espaços somem; a sigla do estado no começo fica. Letra que sobrar (número por extenso
 * composto, "quatrocentos", palavra solta) → `invalido`: a IA pergunta de novo. Já em algarismos
 * (com pontuação) volta como veio. Vazio → `{ texto: null, invalido: false }`.
 *
 * Desencontros 12/12 (`tipo`, o documento_tipo que a IA mandou): `outro` aceita as letras do passaporte e
 * do RNM (outroDocumentoFalado); fora do CPF, o órgão emissor e a UF no fim são ignorados e, no RG, uma
 * letra do estado no começo fica ("M 8123456"); o CPF (ou sem tipo) ditado em grupos por extenso vale
 * quando forma um CPF de dígito certo (cpfEmGrupos).
 */
export function documentoFalado(v, tipo) {
    const r = documentoFaladoLido(v, tipo);
    // Integração dos desencontros (12/12): o serviço de voz passou a mandar o documento como a IA anotou (até 120
    // caracteres, o CPF por extenso); o que sai daqui vai a Interfone_Pedidos.documento (50). Mais que isso não é
    // um documento: a IA pergunta de novo.
    return r.texto && r.texto.length > DOCUMENTO_LIDO_MAX ? { texto: null, invalido: true } : r;
}
/** Interfone_Pedidos.documento (VARCHAR 50). */
export const DOCUMENTO_LIDO_MAX = 50;
function documentoFaladoLido(v, tipo) {
    const bruto = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    if (!bruto)
        return { texto: null, invalido: false };
    const ja = JA_EM_ALGARISMOS.exec(bruto);
    if (ja && (!ja[1] || UFS.has(ja[1].toLowerCase())))
        return { texto: bruto, invalido: false };
    if (tipo === 'outro')
        return outroDocumentoFalado(bruto);
    const ruim = { texto: null, invalido: true };
    const emGrupos = () => {
        const cpf = tipo === 'cpf' || tipo == null ? cpfEmGrupos(bruto) : null;
        return cpf ? { texto: cpf, invalido: false } : ruim;
    };
    let uf = '';
    let digitos = '';
    let x = false;
    const tokens = textoSimples(bruto).split(' ').filter(Boolean);
    // O órgão emissor e a UF depois dos números (nunca no CPF).
    if (tipo !== 'cpf') {
        const ultimoNumero = tokens.reduce((k, t, i) => (/\d/.test(t) || DIGITO_FALADO[t] || t === 'x' || t === 'xis' ? i : k), -1);
        while (ultimoNumero >= 0 && tokens.length - 1 > ultimoNumero && FIM_DO_RG.has(tokens[tokens.length - 1]))
            tokens.pop();
    }
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (IGNORADAS.has(t) || (!digitos && !uf && ANTES_DO_NUMERO.has(t)))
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
        else if (tipo === 'rg' && !digitos && !uf && LETRA_DO_ESTADO.has(t))
            uf = t.toUpperCase();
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
            return emGrupos();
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
