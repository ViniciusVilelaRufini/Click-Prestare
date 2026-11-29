// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/nome-falado.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
import { textoSimples } from './unidade-falada.js';
/** Palavras que não contam no "primeiro e último nome". */
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
/**
 * Sobrenome com pelo menos isto de letras (normalizado, nos dois) e a mesma primeira letra aceita
 * uma letra de diferença (revisão I2: Souza×Sousa, Santos×Santo e Ferreira×Pereira não batem).
 */
const SOBRENOME_TOLERANTE_MIN = 6;
/**
 * Grafia de fala: a IA escreve o que ouviu ("ruffini", "pereyra", "phillips"). ph→f, y→i, w→v e
 * letras repetidas juntas (ff→f, ll→l, ss→s…). Não inventa trocas de som (k→c, s→z ficam).
 */
function grafiaDeFala(palavra) {
    // sch→s, dt→t e th→t (sintético 04: "Schmidt" ouvido "Smith" — os dois viram "smit").
    return palavra
        .replace(/ph/g, 'f')
        .replace(/sch/g, 's')
        .replace(/dt/g, 't')
        .replace(/th/g, 't')
        .replace(/d$/, 't') // d final soa t (sintético 27: "Schmidt" ouvido "Schmid")
        .replace(/y/g, 'i')
        .replace(/w/g, 'v')
        .replace(/([a-z])\1+/g, '$1');
}
/** Palavras do nome que contam, já normalizadas (sem acento, sem partículas, sem números). */
function palavrasDoNome(nome) {
    return textoSimples(nome)
        .split(' ')
        .filter((p) => p && !PARTICULAS.has(p) && !/\d/.test(p))
        .map(grafiaDeFala);
}
/** "Carlos Eduardo de Souza" → "carlos souza" (sem acento, grafia de fala, primeiro e último nome). */
export function chaveDoNome(nome) {
    const palavras = palavrasDoNome(nome);
    if (!palavras.length)
        return '';
    return palavras.length === 1 ? palavras[0] : `${palavras[0]} ${palavras[palavras.length - 1]}`;
}
/** Distância de edição (inserção, remoção, troca), parando cedo acima de `teto`. */
export function distancia(a, b, teto) {
    if (Math.abs(a.length - b.length) > teto)
        return teto + 1;
    let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const atual = [i];
        let menor = i;
        for (let j = 1; j <= b.length; j++) {
            atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            menor = Math.min(menor, atual[j]);
        }
        if (menor > teto)
            return teto + 1;
        anterior = atual;
    }
    return anterior[b.length];
}
/**
 * Chave fonética leve do PRIMEIRO nome (leva 2, N1): th→t ("thiago" × "tiago") e z final→s
 * ("luiz" × "luis"); ll→l e ph→f já vêm da grafia de fala. k→c fica de fora na liberação.
 */
function chavePrimeiro(palavra) {
    return palavra.replace(/th/g, 't').replace(/z$/, 's');
}
/**
 * O nome dito é o mesmo do cadastro? Primeiro nome com a mesma chave (fonética leve) E:
 * - último nome com a mesma chave, ou a uma letra quando os dois têm 6 letras ou mais e a mesma
 *   inicial ("rufino" × "rufini"); ou
 * - (N1) o nome mais curto tem 2+ palavras e TODAS as outras palavras dele aparecem no mais longo,
 *   com a mesma tolerância ("Vinicius Vilela" × "Vinicius Vilela Rufini", "Maria de Fátima" ×
 *   "Maria de Fátima Souza").
 * Nome de uma palavra só bate com nome de uma palavra só. Vazio nunca bate.
 */
export function nomesBatem(a, b) {
    return palavrasBatem(palavrasDoNome(a), palavrasDoNome(b));
}
function palavrasBatem(x, y) {
    if (!x.length || !y.length || chavePrimeiro(x[0]) !== chavePrimeiro(y[0]))
        return false;
    if (x.length === 1 || y.length === 1)
        return x.length === y.length;
    if (sobrenomesParecidos(x[x.length - 1], y[y.length - 1]))
        return true;
    const [curto, longo] = x.length <= y.length ? [x, y] : [y, x];
    const restoLongo = longo.slice(1);
    return curto.slice(1).every((p) => restoLongo.some((q) => sobrenomesParecidos(p, q)));
}
/** Uma letra de diferença, só com 6+ letras nos dois e a mesma primeira letra (I2). */
function sobrenomesParecidos(a, b) {
    if (a === b)
        return true;
    return Math.min(a.length, b.length) >= SOBRENOME_TOLERANTE_MIN && a[0] === b[0] && distancia(a, b, 1) <= 1;
}
/** Só o primeiro nome, com a mesma chave (sem acento, grafia de fala, fonética leve). Vazio nunca bate. */
export function primeirosNomesBatem(a, b) {
    const x = palavrasDoNome(a)[0];
    const y = palavrasDoNome(b)[0];
    return !!x && !!y && chavePrimeiro(x) === chavePrimeiro(y);
}
/** k→c no primeiro nome ("Karlos" × "Carlos"): a única fonética a mais do bloqueio. */
function comKC(palavras) {
    return palavras.length ? [palavras[0].replace(/k/g, 'c'), ...palavras.slice(1)] : palavras;
}
/**
 * O nome dito PODE ser o de uma pessoa bloqueada? Revisão final I7: a mesma tolerância da liberação
 * (nomesBatem: palavras do mais curto dentro do mais longo, 1 letra só com 6+ letras e a mesma
 * inicial) mais k→c no primeiro nome. A tolerância mais larga da leva 2 (1–2 letras em qualquer
 * palavra) barrava gente diferente: "José Ferreira" × "José Pereira", "Daniela" × "Daniel".
 * Nome de uma palavra só só bate com nome de uma palavra só. Vazio nunca bate.
 */
export function nomeParecidoComBloqueado(dito, bloqueado) {
    return palavrasBatem(comKC(palavrasDoNome(dito)), comKC(palavrasDoNome(bloqueado)));
}
/**
 * Nome como nome próprio (bancada 29/11 tarde: o pedido e a Pessoa nova saíam "nisio villela
 * ruffini"): cada palavra com a primeira letra maiúscula (também depois de hífen ou apóstrofo), o
 * resto minúsculo, acentos preservados, espaços colapsados. As partículas de/da/do/das/dos/e ficam
 * minúsculas fora da primeira palavra.
 */
export function nomeProprio(texto) {
    return String(texto ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean)
        .map((palavra, i) => {
        const baixa = palavra.toLocaleLowerCase('pt-BR');
        if (i > 0 && PARTICULAS.has(baixa))
            return baixa;
        return baixa.replace(/(^|[-'’])(\p{L})/gu, (_, sep, letra) => sep + letra.toLocaleUpperCase('pt-BR'));
    })
        .join(' ');
}
/** Sobrenomes que precisam bater no vínculo pelo documento com o primeiro nome divergente (revisão I1). */
const SOBRENOMES_MIN_VINCULO = 2;
/**
 * Os SOBRENOMES ditos são os do cadastro? (bancada 29/11 tarde: o reconhecimento ouviu "nisio" no
 * lugar de "Vinicius", com o CPF certo.) Revisão I1 (ruling do controlador): pelo menos 2 sobrenomes
 * ditos (sem partículas) batem com sobrenomes do cadastro E todos os sobrenomes do cadastro aparecem
 * no nome dito, com a tolerância de sempre (grafia de fala; 1 letra só com 6+ letras e a mesma
 * inicial). "Pedro Silva" × "Maria Aparecida Silva" não bate. O primeiro nome não conta aqui: quem
 * usa isto exige o documento junto. Parente com os sobrenomes idênticos passa (risco aceito).
 */
export function sobrenomesBatem(dito, cadastro) {
    const x = palavrasDoNome(dito).slice(1);
    const y = palavrasDoNome(cadastro).slice(1);
    if (x.length < SOBRENOMES_MIN_VINCULO || y.length < SOBRENOMES_MIN_VINCULO)
        return false;
    if (!y.every((q) => x.some((p) => sobrenomesParecidos(p, q))))
        return false;
    return x.filter((p) => y.some((q) => sobrenomesParecidos(p, q))).length >= SOBRENOMES_MIN_VINCULO;
}
