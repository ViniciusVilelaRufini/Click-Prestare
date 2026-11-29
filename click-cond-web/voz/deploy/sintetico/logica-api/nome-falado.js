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
    return palavra.replace(/ph/g, 'f').replace(/y/g, 'i').replace(/w/g, 'v').replace(/([a-z])\1+/g, '$1');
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
    const x = palavrasDoNome(a);
    const y = palavrasDoNome(b);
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
/** Chave do bloqueio: a fonética leve em todas as palavras e k→c ("karlos" × "carlos"). */
function chaveBloqueio(palavra) {
    return chavePrimeiro(palavra).replace(/k/g, 'c');
}
/** Palavras parecidas no bloqueio: iguais, a 1 letra (4+ letras) ou a 2 letras (6+ letras). */
function parecidasNoBloqueio(a, b) {
    if (a === b)
        return true;
    const menor = Math.min(a.length, b.length);
    if (menor >= 6)
        return distancia(a, b, 2) <= 2;
    return menor >= 4 && distancia(a, b, 1) <= 1;
}
/**
 * O nome dito PODE ser o de uma pessoa bloqueada? Leva 2, B2: no bloqueio a tolerância é MAIOR que
 * na liberação — o resultado é "suspeita", que o morador e o síndico resolvem. Bate quando:
 * - nomesBatem (a regra da liberação); ou
 * - o primeiro nome tem a mesma chave com k→c ("Karlos") ou está a 1 letra, E alguma outra palavra
 *   dita está perto de alguma outra palavra do bloqueado (1 letra com 4+, 2 letras com 6+).
 * Nome de uma palavra só só bate com nome de uma palavra só. Vazio nunca bate.
 */
export function nomeParecidoComBloqueado(dito, bloqueado) {
    if (nomesBatem(dito, bloqueado))
        return true;
    const x = palavrasDoNome(dito).map(chaveBloqueio);
    const y = palavrasDoNome(bloqueado).map(chaveBloqueio);
    if (!x.length || !y.length)
        return false;
    const primeiro = x[0] === y[0] || (Math.min(x[0].length, y[0].length) >= 4 && distancia(x[0], y[0], 1) <= 1);
    if (!primeiro)
        return false;
    if (x.length === 1 || y.length === 1)
        return x.length === y.length;
    return x.slice(1).some((p) => y.slice(1).some((q) => parecidasNoBloqueio(p, q)));
}
