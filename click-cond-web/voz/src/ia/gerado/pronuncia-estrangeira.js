// GERADO por deploy/sintetico/preparar.mjs a partir de apps/api/src/app/interfone/pronuncia-estrangeira.ts.
// Não edite: mude a API e rode `npm run sintetico:preparar`.
import { GRAFIAS_OUVIDAS, ORIGENS_ESTRANGEIRAS, SOBRENOMES_ESTRANGEIROS } from './sobrenomes-estrangeiros.dados.js';
/** Minúsculas, sem acento, só a-z (a mesma forma do dicionário). */
export function formaSimples(palavra) {
    return String(palavra ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z]+/g, '');
}
/** Consoante (as letras minúsculas e as marcas maiúsculas que as regras de origem deixam). */
const CONS = 'b-df-hj-np-tv-zA-Z';
/**
 * Leitura do português (determinística): da grafia ao som, numa forma que não distingue o que o
 * ouvido brasileiro não distingue. Aceita as marcas MAIÚSCULAS das regras de origem (K, G, J, X, T,
 * S, L, Y = som já decidido), que as trocas daqui não tocam; no fim tudo vira minúscula.
 */
export function chaveFalada(palavra) {
    return chaveDaForma(formaSimples(palavra));
}
/** A leitura do português sobre uma forma já simples, que pode ter as marcas das regras de origem. */
function chaveDaForma(forma) {
    let s = forma;
    s = s.replace(/ph/g, 'f').replace(/th/g, 't');
    s = s.replace(/sch/g, 'X').replace(/tch/g, 'T').replace(/ch/g, 'X').replace(/sh/g, 'X');
    s = s.replace(/(?<=.)dji/g, 'di').replace(/dj/g, 'J').replace(/dg(?=[eiy])/g, 'J');
    s = s.replace(/lh/g, 'L').replace(/nh/g, 'Y');
    s = s.replace(/gu(?=[ei])/g, 'G').replace(/g(?=[eiy])/g, 'J').replace(/g/g, 'G');
    s = s.replace(/qu(?=[ei])/g, 'K').replace(/q/g, 'K');
    s = s.replace(/c(?=[eiy])/g, 'S').replace(/c/g, 'K').replace(/k/g, 'K');
    s = s.replace(new RegExp(`x(?=[${CONS}])`, 'g'), 's').replace(/x/g, 'X'); // "Exposito" = "Esposito"
    s = s.replace(/y/g, 'i').replace(/w/g, 'u');
    s = s.replace(/^h/, 'H').replace(/h/g, ''); // h inicial escrito é sinal de som (Hossi = Rossi); o resto é mudo
    s = s.replace(/[sz]/g, 'S'); // s, ss, z, ç, c+e/i: o ASR troca à vontade (Trevisan/Trevizan, Nassif/Nacif)
    s = s.replace(/t(?=i)/g, 'T'); // ti = tchi no Brasil (Gatti/Gatchi)
    s = s.replace(/([a-zA-Z])\1+/g, '$1');
    s = s.replace(/ao$/, 'aM'); // Furlão = Furlan
    s = s.replace(/[mn](?=[^aeiou]|$)/g, 'M'); // nasal: Santim = Santin, Jonsom = Jonson
    s = s.replace(/l(?=[^aeiou]|$)/g, 'u'); // Kaliu = Kalil, Voupato = Volpato
    s = s.replace(/e(?=S?$)/, 'i').replace(/o(?=S?$)/, 'u'); // átonas finais: Rosse = Rossi, Russu = Russo
    return s.toLowerCase().replace(/([a-z])\1+/g, '$1');
}
/** Consoante minúscula, para as regras de origem (que leem a grafia original). */
const CONS_MIN = '[b-df-hj-np-tv-z]';
/** Regex com `C` no lugar de "uma consoante". */
const re = (fonte, flags = 'g') => new RegExp(fonte.replace(/C/g, CONS_MIN), flags);
/** Como um brasileiro lê o sobrenome inglês (regras da curadoria anglo, 10/12). */
const REGRAS_ANGLO = [
    [/^mc/, ['maK', 'meK', 'meKi', 'maKi', 'meKe', 'maKe'], false], // McDonald → Mequidonald/Macdonald
    [/^wr/, ['r'], false], // Wright → Raite
    [/^kn/, ['n'], false], // Knight → Naite
    [/^wh/, ['u'], false], // White → Uaite
    [/^wa/, ['ua', 'uo', 'va'], false], // Walker → Uoker, Watson → Uatson, Washington → Uoshington
    [/^w/, ['u', 'v'], false], // Williams → Uilians, Wagner → Vagner
    [re('^sch(?=C)'), ['xi'], true], // Schmidt → Ximite
    [/dt$/, ['t'], false],
    [/ay|ai|ey(?!$)/g, ['ei', 'ai'], false], // Taylor → Teilor/Tailor, Bailey → Beili
    [/igh/g, ['ai'], false], // Wright → Raite
    [/gh/g, [''], false], // Hughes, Vaughn
    [/ee|ea/g, ['i'], false], // Green → Grin, Reed → Rid
    [/oo/g, ['u', 'o'], false], // Moore → Mur/Mor, Cooper → Cuper
    [/ow/g, ['au', 'o', 'ou'], false], // Brown → Braun, Powell → Pauel
    [/aw/g, ['o'], false], // Shaw → Xó
    [/al(?=[lk])/g, ['o', 'ou'], true], // Hall → Rol, Walker → Uoker
    [/ou/g, ['au', 'u', 'o'], false],
    [/ew/g, ['u', 'iu'], false], // Lewis → Luis
    [/ey$/, ['i', 'ei'], false], // Kelley → Keli
    [re('a(?=C(?:e|i|y))'), ['ei'], true], // Baker → Beiker, Davis → Deivis, James → Djeims
    [re('e(?=C[aeiou])'), ['i'], true], // Peterson → Piterson
    [re('i(?=Ce(?:s|r)?$)'), ['ai'], true], // White → Uaite, Price → Prais
    [re('(?<=C)y(?=[aeiou]|C)'), ['ai'], true], // Myers → Maiers
    [re('u(?=C)'), ['a', 'e', 'o'], true], // Murphy → Marfi/Merfi, Butler → Batler, Turner → Terner
    [/ch/g, ['tch'], true], // Richardson → Ritchardson
    [/mp(?=[sb])/g, ['m'], true], // Thompson → Tomson, Campbell → Cambel
    [re('ng(?=C)'), ['n'], true], // Washington → Uoxinton
    [/er$/, ['a', 'ar', 'e'], true], // Miller → Mila, Parker → Parke
    [/or$/, ['a', 'er', 'ar', 'o'], true], // Taylor → Teila/Teiler
    [/ce$/, ['s'], false], // Price → Prais
    [/ge$/, ['j'], false],
    [re('(?<=C)e$'), [''], false], // e final mudo: Moore → Mur, Stone → Eston
    [/(?<=[b-df-hj-np-tvwz])es$/, ['s'], true], // James → Djeims
    [/x/g, ['ks', 'x'], false], // Cox → Cocs/Kox
    [/^h/, ['', 'r'], true], // Harris → Aris/Rarris
    [/(ck|[bdkpt])(?=[bdfjkmnpqstvxz])/g, ['$1i'], true], // Jackson → Jequison, Watson → Uatisson
    [/g(?=[bdfjkmnpqstvxz])/g, ['gui'], true], // Wagner → Vaguiner
];
/** Como um brasileiro lê o sobrenome italiano (regras da curadoria italiana, 10/12). */
const REGRAS_ITALIANO = [
    [/sch/g, ['sK'], false], // Schiavon → Esquiavon
    [/c?ch(?=[ei])/g, ['K', 'X'], false], // Bianchi → Bianqui; o leigo lê X (Bianxi)
    [/ch$/, ['K'], false], // Rech → Reque
    [/gh/g, ['G'], false], // Righi → Rigui
    [/c?ci(?=[aou])/g, ['T', 'Ti'], false], // Ciampi → Tchampi
    [/c?c(?=[ei])/g, ['T', 'S'], false], // Ricci → Ritchi; o leigo lê S (Rici)
    [/g?gi(?=[aou])/g, ['J', 'Ji'], false], // Giordano → Jordano, Baggio → Badjo
    [/gli(?=[aeou])/g, ['L', 'li'], false], // Migliorini → Milhorini
    [/gn/g, ['Y', 'n'], true], // Gnoatto → Nhoato
    [/sc(?=[ei])/g, ['X'], true],
    [/zz/g, ['z', 'tz', 'ts'], false], // Rizzo → Rizo/Ritzo
    [/^r/, ['h'], true], // Rizzo → Hizo (r inicial soa h)
    [/ie/g, ['e', 'ei'], true], // Barbieri → Barberi
    [/on$/, ['ao'], true], // Marcon → Marcão
    [/an$/, ['a', 'ao'], true], // Furlan → Furlã
    [/([rnl]d)i$/, ['$1'], true], // Bernardi → Bernard
];
/** Como um brasileiro lê o sobrenome árabe transliterado (regras da curadoria árabe, 10/12). */
const REGRAS_ARABE = [
    [/^h/, ['', 'r'], true], // Haddad → Adade/Radade
    [/(?<=[aeiou])h(?=[aeiou])/g, ['r'], true], // Rahal → Rarau, Daher → Darer
    [/kh/g, ['K', 'r'], false], // Khoury → Kuri, Khalil → Calil
    [/gh/g, ['G'], false], // Ghosn → Gosn
    [/ou/g, ['u', 'o'], true], // Youssef → Iussef, Jabour → Jabur/Jabor
    [/ei/g, ['e', 'i'], true], // Sleiman → Sleman
    [/ai/g, ['ei'], true], // Zaidan → Zeidan
    [/x$/, ['ks'], true], // Arbex → Arbeks
    [/^([bdfgkpt])(?=[bdfgkmnpstvz])/, ['$1e'], true], // Kfouri → Kefuri
];
const REGRAS = {
    arabe: REGRAS_ARABE,
    italiano: REGRAS_ITALIANO,
    anglo: REGRAS_ANGLO,
};
/** Para todas as origens, depois das próprias: e/i protético (Smith → Esmite, Skaf → Escafe) e vogal entre as 2 consoantes finais (Rizk → Rizique). */
const REGRAS_COMUNS = [
    [new RegExp(`^s(?=[${CONS}])`), ['es', 'is'], true],
    [new RegExp(`([${CONS}])([${CONS}])$`), ['$1i$2', '$1e$2'], true],
];
function aplicar(formas, regras) {
    let atual = formas;
    for (const [padrao, alternativas, opcional] of regras) {
        const novas = new Set();
        for (const f of atual) {
            padrao.lastIndex = 0;
            if (!padrao.test(f)) {
                novas.add(f);
                continue;
            }
            if (opcional)
                novas.add(f);
            for (const a of alternativas) {
                padrao.lastIndex = 0;
                novas.add(f.replace(padrao, a));
            }
        }
        atual = novas;
    }
    return atual;
}
const cacheChaves = new Map();
/**
 * As chaves das leituras possíveis do canônico segundo as regras da origem, com a vogal de apoio no
 * fim quando ele termina em consoante (Smith → Esmiti, Maluf → Malufe, King → Kingue).
 */
export function chavesDaOrigem(origem, canonica) {
    const base = formaSimples(canonica);
    const id = `${origem}:${base}`;
    const pronto = cacheChaves.get(id);
    if (pronto)
        return pronto;
    const formas = aplicar(aplicar(new Set([base]), REGRAS[origem]), REGRAS_COMUNS);
    const chaves = new Set();
    for (const f of formas) {
        chaves.add(chaveDaForma(f));
        if (/g$/.test(f))
            chaves.add(chaveDaForma(`${f}ue`));
        else if (/c$/.test(f))
            chaves.add(chaveDaForma(`${f.slice(0, -1)}qui`));
        else if (new RegExp(`[${CONS}]$`).test(f))
            chaves.add(chaveDaForma(`${f}i`));
    }
    cacheChaves.set(id, chaves);
    return chaves;
}
let indice = null;
function acrescentar(mapa, k, v) {
    const lista = mapa.get(k);
    if (!lista)
        mapa.set(k, [v]);
    else if (!lista.includes(v))
        lista.push(v);
}
/**
 * Famílias por origem: mesma leitura do português (Haddad/Hadad, Kelly/Kelli) ou uma listada como
 * grafia ouvida da outra (Khoury → Cury, Feres → Fares). Montado no primeiro uso.
 */
function idx() {
    if (indice)
        return indice;
    const familiasDoCanonico = new Map();
    const familiasDaOuvida = new Map();
    const familiasDaChave = new Map();
    for (const origem of ORIGENS_ESTRANGEIRAS) {
        const lista = SOBRENOMES_ESTRANGEIROS[origem];
        const ouvidas = GRAFIAS_OUVIDAS[origem];
        const pai = lista.map((_, i) => i);
        const raiz = (i) => (pai[i] === i ? i : (pai[i] = raiz(pai[i])));
        const unir = (a, b) => {
            const [x, y] = [raiz(a), raiz(b)];
            if (x !== y)
                pai[Math.max(x, y)] = Math.min(x, y); // a raiz é o mais frequente
        };
        const posicao = new Map(lista.map((c, i) => [c, i]));
        const porLeitura = new Map();
        lista.forEach((c, i) => {
            const k = chaveFalada(c);
            const j = porLeitura.get(k);
            if (j === undefined)
                porLeitura.set(k, i);
            else
                unir(i, j);
            for (const v of ouvidas[c] ?? []) {
                const outro = posicao.get(v);
                if (outro !== undefined)
                    unir(i, outro);
            }
        });
        const familias = new Map();
        lista.forEach((c, i) => {
            const r = raiz(i);
            let f = familias.get(r);
            if (!f)
                familias.set(r, (f = { origem, membros: [] }));
            f.membros.push(c);
            acrescentar(familiasDoCanonico, c, f);
        });
        lista.forEach((c) => {
            const f = familias.get(raiz(posicao.get(c)));
            for (const v of ouvidas[c] ?? [])
                if (!posicao.has(v))
                    acrescentar(familiasDaOuvida, v, f);
            for (const k of chavesDaOrigem(origem, c)) {
                let s = familiasDaChave.get(k);
                if (!s)
                    familiasDaChave.set(k, (s = new Set()));
                s.add(f);
            }
        });
    }
    indice = { familiasDoCanonico, familiasDaOuvida, familiasDaChave };
    return indice;
}
/** É sobrenome canônico do repertório estrangeiro (Haddad, Bianchi, Smith)? */
export function ehSobrenomeEstrangeiro(palavra) {
    return idx().familiasDoCanonico.has(formaSimples(palavra));
}
/** Os canônicos do repertório, de todas as origens (para o dicionário de nomes conhecidos). */
export function sobrenomesEstrangeiros() {
    return [...new Set(ORIGENS_ESTRANGEIRAS.flatMap((o) => SOBRENOMES_ESTRANGEIROS[o]))];
}
/** Palavra ouvida mais curta que isto não procura sugestão pela chave ("bo", "el", "rio" casariam com Ball, Hall, Hill). */
const MIN_PELA_CHAVE = 4;
/**
 * A grafia provável de um sobrenome estrangeiro ouvido em pt-BR ("hadade" → haddad/arabe,
 * "bianqui" → bianchi/italiano, "esmite" → smith/anglo), ou null: palavra que já é canônica, que
 * não casa com nada, ou que casa com DUAS famílias (nunca ambíguo). Dentro da família vai o
 * primeiro da lista (o mais frequente). Quem chama só passa palavra fora do dicionário brasileiro.
 */
export function sugerirGrafia(palavraOuvida) {
    const p = formaSimples(palavraOuvida);
    const i = idx();
    if (!p || i.familiasDoCanonico.has(p))
        return null;
    const familias = new Set(i.familiasDaOuvida.get(p) ?? []);
    if (p.length >= MIN_PELA_CHAVE)
        for (const f of i.familiasDaChave.get(chaveFalada(p)) ?? [])
            familias.add(f);
    const preferidos = new Map();
    for (const f of familias)
        if (!preferidos.has(f.membros[0]))
            preferidos.set(f.membros[0], f.origem);
    if (preferidos.size !== 1)
        return null;
    const [[canonica, origem]] = [...preferidos];
    return { canonica, origem };
}
/**
 * O sobrenome dito e o do cadastro são o mesmo sobrenome estrangeiro, lido à brasileira? Só quando
 * um dos dois é canônico do repertório:
 * - os dois canônicos: só da mesma família (Cury × Khoury sim; Rossi × Russo, Rose × Rossi não);
 * - o outro é PRENOME do dicionário: nunca ("Luis" × Lewis, "Geraldo" × Beraldo, "Michel" × Mitchell);
 * - o outro é sobrenome brasileiro: só se a curadoria o lista como grafia ouvida da família E a
 *   leitura da origem concorda (Braun × Brown, Nacif × Nassif); "Cruz" × Cross, "Matos" × Matthews,
 *   "Bernardes" × Bernardi não;
 * - o outro é desconhecido: grafia ouvida listada ou a chave de pronúncia do canônico (4+ letras).
 * Igualdade exata não é assunto daqui (quem chama já tratou).
 */
export function pronunciaBate(dito, cadastro, dicionario) {
    const a = formaSimples(dito);
    const c = formaSimples(cadastro);
    if (!a || !c || a === c)
        return false;
    const i = idx();
    const famA = i.familiasDoCanonico.get(a) ?? [];
    const famC = i.familiasDoCanonico.get(c) ?? [];
    if (famA.length && famC.length)
        return famA.some((f) => famC.includes(f));
    if (!famA.length && !famC.length)
        return false;
    const [canonica, familias, outra] = famC.length ? [c, famC, a] : [a, famA, c];
    if (dicionario?.prenomes.has(outra))
        return false;
    const listada = (i.familiasDaOuvida.get(outra) ?? []).some((f) => familias.includes(f));
    const chave = chaveFalada(outra);
    // Revisão 10/12: sobrenome brasileiro listado como ouvida só bate se a leitura da origem também
    // concordar ("Bernardes" é outro sobrenome, não Bernardi lido à brasileira; "Nacif" × Nassif e
    // "Braun" × Brown seguem). Dois sinais para ligar dois sobrenomes reais.
    if (dicionario?.sobrenomes.has(outra)) {
        return listada && familias.some((f) => f.membros.some((m) => chavesDaOrigem(f.origem, m).has(chave)));
    }
    if (listada)
        return true;
    if (outra.length < MIN_PELA_CHAVE)
        return false;
    return familias.some((f) => chavesDaOrigem(f.origem, canonica).has(chave));
}
