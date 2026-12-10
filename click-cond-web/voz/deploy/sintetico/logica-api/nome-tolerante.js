// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/nome-tolerante.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
import { PRENOMES, SOBRENOMES } from './nomes-brasil.dados.js';
import { agnomeDoNome, grafiaDeFala, palavrasDoNome, palavrasSemAgnome, segundoNomeContradiz, sobrenomesParecidos } from './nome-falado.js';
import { pronunciaBate, sobrenomesEstrangeiros } from './pronuncia-estrangeira.js';
import { textoSimples } from './unidade-falada.js';
/** Letras mínimas do fragmento com o começo cortado (o convite custa menos: não abre o portão). */
const MIN_FRAGMENTO = { morador: 4, convite: 3, vinculo: 4 };
/** Letras perdidas no começo da palavra (o corte do meio-duplex leva 1–2 sílabas). */
const PERDA_MAX = 3;
/** "Primeiro nome ilegível" só vale com um sobrenome exato de pelo menos isto de letras. */
const SOBRENOME_EXATO_MIN = 5;
/**
 * Chave homófona (custo 0): grafias que o ouvido NÃO distingue, então o reconhecimento escolhe uma ao
 * acaso. Recebe a palavra já na grafia de fala. Nunca mexe em vogal.
 */
export function chaveHomofona(palavra) {
    return palavra
        .replace(/^h/, '') // Hellen × Elen, Hélio × Élio
        .replace(/jh/g, 'j') // Jhonatan × Jonatan
        .replace(/^chr/, 'cr') // Christian × Cristian (só chr: o "ch" português é x)
        .replace(/g([ei])/g, 'j$1') // Gean × Jean, Geovana × Jeovana
        .replace(/qu([ei])/g, 'k$1') // Queila × Keila
        .replace(/c([aou]|$|[^aeiouh])/g, 'k$1') // Érica × Erika, Caio × Kaio, Cátia × Kátia
        .replace(/ck/g, 'k')
        .replace(/([aeiou])z([aeiou])/g, '$1s$2') // Luiza × Luisa, Neuza × Neusa, Souza × Sousa
        .replace(/z$/, 's') // Luiz × Luis
        .replace(/([a-z])\1+/g, '$1');
}
/** l↔r intervocálico: erro ACÚSTICO (Erika ouvida "elika"), não homófono — só no convite. */
function lr(palavra) {
    return palavra.replace(/([aeiou])r([aeiou])/g, '$1l$2');
}
/** O dicionário na grafia de fala (o dito chega nela) e na chave homófona. Montado no primeiro uso. */
let dicionario = null;
function dic() {
    if (!dicionario) {
        const prenomes = new Set([...PRENOMES].map(grafiaDeFala));
        // Os sobrenomes estrangeiros do repertório também são nomes reais (travas do corte e do 2º nome).
        const nomes = new Set([...prenomes, ...[...SOBRENOMES, ...sobrenomesEstrangeiros()].map(grafiaDeFala)]);
        dicionario = {
            prenomes,
            prenomesChave: new Set([...prenomes].map(chaveHomofona)),
            nomes,
            nomesChave: new Set([...nomes].map(chaveHomofona)),
        };
    }
    return dicionario;
}
/** É prenome do dicionário, como está escrito (na grafia de fala)? "mica" não é; "rufino" é. */
function ehPrenome(palavra) {
    return dic().prenomes.has(palavra);
}
/** Trava do início cortado no primeiro nome: o fragmento é um prenome real (escrito ou homófono)? */
function ehPrenomeReal(palavra) {
    const d = dic();
    return d.prenomes.has(palavra) || d.prenomesChave.has(chaveHomofona(palavra));
}
/** Trava do sobrenome cortado: o fragmento é prenome ou sobrenome real ("costa" de Acosta, "dias" de Abdias)? */
function ehNomeReal(palavra) {
    const d = dic();
    return d.nomes.has(palavra) || d.nomesChave.has(chaveHomofona(palavra));
}
/** O dito é o fim da palavra do cadastro, sem 1 a 3 letras do começo, e não é ele mesmo um nome real? */
function inicioCortado(dito, cadastro, min, nomeReal) {
    const d = chaveHomofona(dito);
    const c = chaveHomofona(cadastro);
    const perda = c.length - d.length;
    return perda >= 1 && perda <= PERDA_MAX && d.length >= min && c.endsWith(d) && !nomeReal(dito);
}
/** O dicionário cru (sem grafia de fala) para as travas da chave de pronúncia estrangeira. */
const DICIONARIO_CRU = { prenomes: PRENOMES, sobrenomes: SOBRENOMES };
const NUNCA = () => false;
/** grafia de fala → palavra original (sem acento, minúscula), das palavras dos nomes dados. */
function originais(...nomes) {
    const mapa = new Map();
    for (const nome of nomes) {
        for (const p of textoSimples(nome).split(' '))
            if (p && !/\d/.test(p) && !mapa.has(grafiaDeFala(p)))
                mapa.set(grafiaDeFala(p), p);
    }
    return mapa;
}
/** Custo do PRIMEIRO nome: 0 (igual ou homófono), 1 (com a regra) ou null. */
function custoPrimeiro(d, c, uso) {
    if (d === c)
        return { custo: 0, regras: ['exato'] };
    if (chaveHomofona(d) === chaveHomofona(c))
        return { custo: 0, regras: ['homofono'] };
    if (uso === 'convite' && lr(chaveHomofona(d)) === lr(chaveHomofona(c)))
        return { custo: 1, regras: ['l/r'] };
    if (inicioCortado(d, c, MIN_FRAGMENTO[uso], ehPrenomeReal))
        return { custo: 1, regras: ['inicio-cortado'] };
    if (uso === 'convite' && !ehPrenome(d))
        return { custo: 1, regras: ['primeiro-ilegivel'] };
    return null;
}
/**
 * Custo de um SOBRENOME: 0 (igual, homófono, a 1 letra com 6+ letras — a regra de hoje — ou a mesma
 * pronúncia de um sobrenome estrangeiro), 1 (cortado) ou null.
 */
function custoSobrenome(d, c, uso, pron = NUNCA) {
    if (d === c)
        return { custo: 0, regras: ['exato'] };
    if (chaveHomofona(d) === chaveHomofona(c))
        return { custo: 0, regras: ['homofono'] };
    if (sobrenomesParecidos(d, c))
        return { custo: 0, regras: ['1-letra(6+)'] };
    if (pron(d, c))
        return { custo: 0, regras: ['pronuncia-estrangeira'] };
    if (inicioCortado(d, c, MIN_FRAGMENTO[uso], ehNomeReal))
        return { custo: 1, regras: ['sobrenome-cortado'] };
    return null;
}
/** Cada palavra de `de` com o melhor custo contra alguma de `em`; alguma sem par → null. */
function todasDentro(de, em, uso, pron) {
    const melhores = [];
    for (const w of de) {
        const opcoes = em.map((q) => custoSobrenome(w, q, uso, pron)).filter((x) => !!x);
        if (!opcoes.length)
            return null;
        melhores.push(opcoes.reduce((a, b) => (b.custo < a.custo ? b : a)));
    }
    return { custo: melhores.reduce((s, x) => s + x.custo, 0), regras: melhores.flatMap((x) => x.regras) };
}
/** morador/convite: último × último, ou (N1) as palavras de um dentro das do outro, nos dois sentidos. */
function sobrenomesLivres(rx, ry, uso, pron) {
    const inverso = (a, b) => pron(b, a);
    const candidatos = [
        custoSobrenome(rx[rx.length - 1], ry[ry.length - 1], uso, pron),
        todasDentro(rx, ry, uso, pron),
        todasDentro(ry, rx, uso, inverso),
    ];
    return candidatos.filter((x) => !!x).sort((a, b) => a.custo - b.custo)[0] ?? null;
}
/**
 * vinculo: posição a posição. Um sobrenome a mais só NO FIM e só quando não é prenome custa 1
 * ("Vinícius Vilela" × "Vinícius Vilela Rufini"); assim "Maria Silva" não liga a "Maria Clara Silva".
 */
function sobrenomesNaOrdem(rx, ry, pron) {
    let a = rx;
    let b = ry;
    let aMais = false;
    if (Math.abs(a.length - b.length) === 1) {
        const longo = a.length > b.length ? a : b;
        if (ehPrenome(longo[longo.length - 1]))
            return null;
        aMais = true;
        const n = Math.min(a.length, b.length);
        a = a.slice(0, n);
        b = b.slice(0, n);
    }
    else if (a.length !== b.length)
        return null;
    const custos = a.map((w, i) => custoSobrenome(w, b[i], 'vinculo', pron));
    if (custos.some((x) => !x))
        return null;
    const ok = custos;
    const regras = ok.flatMap((x) => x.regras);
    return { custo: ok.reduce((s, x) => s + x.custo, 0) + (aMais ? 1 : 0), regras: aMais ? [...regras, 'sobrenome-a-mais-no-fim'] : regras };
}
/**
 * O nome dito casa com o do cadastro com NO MÁXIMO UM afrouxamento? Exige 2+ palavras nos dois (sem
 * partículas). morador/convite: último × último ou N1 nos dois sentidos; vinculo: posição a posição.
 * 'primeiro-ilegivel' (só convite) só com sobrenome exato de 5+ letras e nenhum outro afrouxamento.
 */
export function casarNomeFalado(dito, cadastro, uso) {
    const d = String(dito ?? '');
    const k = String(cadastro ?? '');
    if (familiaDiferente(d, k))
        return null;
    // N4: o mesmo agnome dos dois lados fica fora da conta (como na estrita) — senão "Carlos Silva
    // Junior" × "Carlos Souza Junior" casaria pelo "junior" no lugar do sobrenome.
    const mesmoAgnome = !!agnomeDoNome(d) && agnomeDoNome(d) === agnomeDoNome(k);
    const x = mesmoAgnome ? palavrasSemAgnome(d) : palavrasDoNome(d);
    const y = mesmoAgnome ? palavrasSemAgnome(k) : palavrasDoNome(k);
    if (x.length < 2 || y.length < 2)
        return null;
    const primeiro = custoPrimeiro(x[0], y[0], uso);
    if (!primeiro)
        return null;
    const rx = x.slice(1);
    const ry = y.slice(1);
    const crua = originais(d, k);
    const pron = (a, b) => pronunciaBate(crua.get(a) ?? a, crua.get(b) ?? b, DICIONARIO_CRU);
    const resto = uso === 'vinculo' ? sobrenomesNaOrdem(rx, ry, pron) : sobrenomesLivres(rx, ry, uso, pron);
    if (!resto)
        return null;
    if (primeiro.regras[0] === 'primeiro-ilegivel' && !(resto.custo === 0 && rx.some((w) => w.length >= SOBRENOME_EXATO_MIN && ry.includes(w))))
        return null;
    const custo = primeiro.custo + resto.custo;
    if (custo > 1)
        return null;
    return { custo: custo, regras: [...primeiro.regras, ...resto.regras].filter((r) => r !== 'exato') };
}
/**
 * N4 (análise de 10/12): o que a regra estrita recusa como FAMÍLIA a tolerante não refaz — senão
 * "Ana Paula Souza" × "Ana Beatriz Souza" (2º nome contraditório) e "Carlos Silva Junior" × "Carlos
 * Souza Junior" voltariam pelo sobrenome igual. Agnomes presentes e diferentes: sempre. 2º nome: só
 * quando os dois são LEGÍVEIS (nome real do dicionário ou uma inicial) — um 2º nome que não é nome
 * nenhum ("vinícius de lézbo fini") é ouvido errado, não contradição.
 */
function familiaDiferente(dito, cadastro) {
    const ad = agnomeDoNome(dito);
    const ac = agnomeDoNome(cadastro);
    if (ad && ac && ad !== ac)
        return true;
    const x = palavrasSemAgnome(dito);
    const y = palavrasSemAgnome(cadastro);
    const legivel = (p) => p.length === 1 || ehNomeReal(p);
    return segundoNomeContradiz(x, y) && legivel(x[1]) && legivel(y[1]);
}
/**
 * Os itens da lista que casam com o dito pela busca tolerante, quando são TODOS do mesmo nome (o
 * mesmo convidado em dois convites conta uma vez); dois nomes diferentes casando → nenhum. `regras`
 * descreve o primeiro casamento (auditoria, sem o nome).
 */
export function unicoPeloNomeFalado(lista, dito, uso) {
    const casados = lista.map((item) => ({ item, c: casarNomeFalado(dito, item.nome, uso) })).filter((h) => !!h.c);
    const nomes = new Set(casados.map((h) => palavrasDoNome(h.item.nome).join(' ')));
    if (nomes.size !== 1)
        return { itens: [], regras: [] };
    return { itens: casados.map((h) => h.item), regras: casados[0].c?.regras ?? [] };
}
/** Rótulo da regra para a auditoria e o log (nunca o nome): "homofono", "inicio-cortado", "grafia"... */
export function rotuloDaRegra(regras) {
    return regras.length ? regras.join('+') : 'grafia';
}
