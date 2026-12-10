import { PRENOMES, SOBRENOMES } from './dados/nomes-brasil.dados';
import { agnomeDoNome, grafiaDeFala, palavrasDoNome, palavrasSemAgnome, segundoNomeContradiz, sobrenomesParecidos } from './nome-falado';
import { pronunciaBate, sobrenomesEstrangeiros } from './pronuncia-estrangeira';
import { textoSimples } from './unidade-falada';

/**
 * Busca TOLERANTE do nome falado, separada por uso (análise de 10/12: em 40 chamadas reais o começo
 * do nome sumia — "nícius vilela" por Vinícius Vilela, "vinícius lela", "érica" × cadastro "Erika").
 *
 * Fica FORA de `nomesBatem` de propósito: aquela regra decide o rosto, o CPF de outra pessoa e o
 * "revela" do R-cpf3, e não muda. O bloqueio (`nomeParecidoComBloqueado`) também não usa este módulo:
 * afrouxar lá barraria inocentes sem recurso. Quem chama só recorre a isto quando a regra estrita não
 * achou NINGUÉM, e exige um resultado único.
 *
 * Regras (protótipo medido em 10/12, fase 2):
 * - um afrouxamento por vez (custo máximo 1): a outra metade do nome bate no nível de hoje; os dois
 *   nomes com 2 palavras ou mais;
 * - homófonos custam 0 e nunca mexem em vogal (Bruno ≠ Bruna, Mário ≠ Maria, Paulo ≠ Paula);
 * - início cortado (primeiro nome ou sobrenome): o fragmento é o fim da palavra do cadastro, perdeu
 *   de 1 a 3 letras, tem 4+ letras (3 no convite) e NÃO é ele mesmo um nome real do dicionário IBGE +
 *   TSE (Ariana ⊂ Mariana, Iago ⊂ Tiago, Elson ⊂ Nelson, Lena ⊂ Helena);
 * - l↔r é erro acústico, não homófono (Dália/Daria, Carina/Calina): só no convite;
 * - primeiro nome ilegível (não é prenome do dicionário): só no convite, com um sobrenome exato de 5+
 *   letras;
 * - sobrenome estrangeiro lido à brasileira (pedido do dono, 10/12): "Hadade" × Haddad, "Bianqui" ×
 *   Bianchi, "Esmite" × Smith são homófonos de custo 0 SÓ no sobrenome, quando um dos dois é canônico
 *   do repertório (pronuncia-estrangeira.ts, com as travas de lá: palavra que já é prenome ou outro
 *   sobrenome conhecido não conta como mal ouvida). O primeiro nome não usa esta regra.
 */

/** morador: achar a unidade pelo nome; convite: o convite de hoje da unidade; vinculo: a Pessoa sem documento. */
export type UsoTolerante = 'morador' | 'convite' | 'vinculo';

/** Casou com no máximo um afrouxamento: `custo` 0 (grafia/homófono) ou 1, e as regras usadas (sem "exato"). */
export interface CasamentoFalado {
  custo: 0 | 1;
  regras: string[];
}

/** Letras mínimas do fragmento com o começo cortado (o convite custa menos: não abre o portão). */
const MIN_FRAGMENTO: Record<UsoTolerante, number> = { morador: 4, convite: 3, vinculo: 4 };
/** Letras perdidas no começo da palavra (o corte do meio-duplex leva 1–2 sílabas). */
const PERDA_MAX = 3;
/** "Primeiro nome ilegível" só vale com um sobrenome exato de pelo menos isto de letras. */
const SOBRENOME_EXATO_MIN = 5;

/**
 * Chave homófona (custo 0): grafias que o ouvido NÃO distingue, então o reconhecimento escolhe uma ao
 * acaso. Recebe a palavra já na grafia de fala. Nunca mexe em vogal.
 */
export function chaveHomofona(palavra: string): string {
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
function lr(palavra: string): string {
  return palavra.replace(/([aeiou])r([aeiou])/g, '$1l$2');
}

/** O dicionário na grafia de fala (o dito chega nela) e na chave homófona. Montado no primeiro uso. */
let dicionario: { prenomes: Set<string>; prenomesChave: Set<string>; nomes: Set<string>; nomesChave: Set<string> } | null = null;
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
function ehPrenome(palavra: string): boolean {
  return dic().prenomes.has(palavra);
}

/** Trava do início cortado no primeiro nome: o fragmento é um prenome real (escrito ou homófono)? */
function ehPrenomeReal(palavra: string): boolean {
  const d = dic();
  return d.prenomes.has(palavra) || d.prenomesChave.has(chaveHomofona(palavra));
}

/** Trava do sobrenome cortado: o fragmento é prenome ou sobrenome real ("costa" de Acosta, "dias" de Abdias)? */
function ehNomeReal(palavra: string): boolean {
  const d = dic();
  return d.nomes.has(palavra) || d.nomesChave.has(chaveHomofona(palavra));
}

/** O dito é o fim da palavra do cadastro, sem 1 a 3 letras do começo, e não é ele mesmo um nome real? */
function inicioCortado(dito: string, cadastro: string, min: number, nomeReal: (p: string) => boolean): boolean {
  const d = chaveHomofona(dito);
  const c = chaveHomofona(cadastro);
  const perda = c.length - d.length;
  return perda >= 1 && perda <= PERDA_MAX && d.length >= min && c.endsWith(d) && !nomeReal(dito);
}

interface Custo {
  custo: number;
  regras: string[];
}

/** O dicionário cru (sem grafia de fala) para as travas da chave de pronúncia estrangeira. */
const DICIONARIO_CRU = { prenomes: PRENOMES, sobrenomes: SOBRENOMES };

/**
 * Pergunta à chave de pronúncia estrangeira sobre duas palavras JÁ na grafia de fala: ela precisa da
 * grafia como foi escrita ("williams", não "viliams"; "moore", não "more"), então quem chama monta o
 * mapa grafia de fala → palavra original dos dois nomes. Sem mapa: nunca bate.
 */
type PronunciaBate = (dito: string, cadastro: string) => boolean;
const NUNCA: PronunciaBate = () => false;

/** grafia de fala → palavra original (sem acento, minúscula), das palavras dos nomes dados. */
function originais(...nomes: string[]): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const nome of nomes) {
    for (const p of textoSimples(nome).split(' ')) if (p && !/\d/.test(p) && !mapa.has(grafiaDeFala(p))) mapa.set(grafiaDeFala(p), p);
  }
  return mapa;
}

/** Custo do PRIMEIRO nome: 0 (igual ou homófono), 1 (com a regra) ou null. */
function custoPrimeiro(d: string, c: string, uso: UsoTolerante): Custo | null {
  if (d === c) return { custo: 0, regras: ['exato'] };
  if (chaveHomofona(d) === chaveHomofona(c)) return { custo: 0, regras: ['homofono'] };
  if (uso === 'convite' && lr(chaveHomofona(d)) === lr(chaveHomofona(c))) return { custo: 1, regras: ['l/r'] };
  if (inicioCortado(d, c, MIN_FRAGMENTO[uso], ehPrenomeReal)) return { custo: 1, regras: ['inicio-cortado'] };
  if (uso === 'convite' && !ehPrenome(d)) return { custo: 1, regras: ['primeiro-ilegivel'] };
  return null;
}

/**
 * Custo de um SOBRENOME: 0 (igual, homófono, a 1 letra com 6+ letras — a regra de hoje — ou a mesma
 * pronúncia de um sobrenome estrangeiro), 1 (cortado) ou null.
 */
function custoSobrenome(d: string, c: string, uso: UsoTolerante, pron: PronunciaBate = NUNCA): Custo | null {
  if (d === c) return { custo: 0, regras: ['exato'] };
  if (chaveHomofona(d) === chaveHomofona(c)) return { custo: 0, regras: ['homofono'] };
  if (sobrenomesParecidos(d, c)) return { custo: 0, regras: ['1-letra(6+)'] };
  if (pron(d, c)) return { custo: 0, regras: ['pronuncia-estrangeira'] };
  if (inicioCortado(d, c, MIN_FRAGMENTO[uso], ehNomeReal)) return { custo: 1, regras: ['sobrenome-cortado'] };
  return null;
}

/** Cada palavra de `de` com o melhor custo contra alguma de `em`; alguma sem par → null. */
function todasDentro(de: string[], em: string[], uso: UsoTolerante, pron: PronunciaBate): Custo | null {
  const melhores: Custo[] = [];
  for (const w of de) {
    const opcoes = em.map((q) => custoSobrenome(w, q, uso, pron)).filter((x): x is Custo => !!x);
    if (!opcoes.length) return null;
    melhores.push(opcoes.reduce((a, b) => (b.custo < a.custo ? b : a)));
  }
  return { custo: melhores.reduce((s, x) => s + x.custo, 0), regras: melhores.flatMap((x) => x.regras) };
}

/** morador/convite: último × último, ou (N1) as palavras de um dentro das do outro, nos dois sentidos. */
function sobrenomesLivres(rx: string[], ry: string[], uso: UsoTolerante, pron: PronunciaBate): Custo | null {
  const inverso: PronunciaBate = (a, b) => pron(b, a);
  const candidatos = [
    custoSobrenome(rx[rx.length - 1], ry[ry.length - 1], uso, pron),
    todasDentro(rx, ry, uso, pron),
    todasDentro(ry, rx, uso, inverso),
  ];
  return candidatos.filter((x): x is Custo => !!x).sort((a, b) => a.custo - b.custo)[0] ?? null;
}

/**
 * vinculo: posição a posição. Um sobrenome a mais só NO FIM e só quando não é prenome custa 1
 * ("Vinícius Vilela" × "Vinícius Vilela Rufini"); assim "Maria Silva" não liga a "Maria Clara Silva".
 */
function sobrenomesNaOrdem(rx: string[], ry: string[], pron: PronunciaBate): Custo | null {
  let a = rx;
  let b = ry;
  let aMais = false;
  if (Math.abs(a.length - b.length) === 1) {
    const longo = a.length > b.length ? a : b;
    if (ehPrenome(longo[longo.length - 1])) return null;
    aMais = true;
    const n = Math.min(a.length, b.length);
    a = a.slice(0, n);
    b = b.slice(0, n);
  } else if (a.length !== b.length) return null;
  const custos = a.map((w, i) => custoSobrenome(w, b[i], 'vinculo', pron));
  if (custos.some((x) => !x)) return null;
  const ok = custos as Custo[];
  const regras = ok.flatMap((x) => x.regras);
  return { custo: ok.reduce((s, x) => s + x.custo, 0) + (aMais ? 1 : 0), regras: aMais ? [...regras, 'sobrenome-a-mais-no-fim'] : regras };
}

/**
 * O nome dito casa com o do cadastro com NO MÁXIMO UM afrouxamento? Exige 2+ palavras nos dois (sem
 * partículas). morador/convite: último × último ou N1 nos dois sentidos; vinculo: posição a posição.
 * 'primeiro-ilegivel' (só convite) só com sobrenome exato de 5+ letras e nenhum outro afrouxamento.
 */
export function casarNomeFalado(dito: string, cadastro: string, uso: UsoTolerante): CasamentoFalado | null {
  const d = String(dito ?? '');
  const k = String(cadastro ?? '');
  if (familiaDiferente(d, k)) return null;
  // N4: o mesmo agnome dos dois lados fica fora da conta (como na estrita) — senão "Carlos Silva
  // Junior" × "Carlos Souza Junior" casaria pelo "junior" no lugar do sobrenome.
  const mesmoAgnome = !!agnomeDoNome(d) && agnomeDoNome(d) === agnomeDoNome(k);
  const x = mesmoAgnome ? palavrasSemAgnome(d) : palavrasDoNome(d);
  const y = mesmoAgnome ? palavrasSemAgnome(k) : palavrasDoNome(k);
  if (x.length < 2 || y.length < 2) return null;
  const primeiro = custoPrimeiro(x[0], y[0], uso);
  if (!primeiro) return null;
  const rx = x.slice(1);
  const ry = y.slice(1);
  const crua = originais(d, k);
  const pron: PronunciaBate = (a, b) => pronunciaBate(crua.get(a) ?? a, crua.get(b) ?? b, DICIONARIO_CRU);
  const resto = uso === 'vinculo' ? sobrenomesNaOrdem(rx, ry, pron) : sobrenomesLivres(rx, ry, uso, pron);
  if (!resto) return null;
  if (primeiro.regras[0] === 'primeiro-ilegivel' && !(resto.custo === 0 && rx.some((w) => w.length >= SOBRENOME_EXATO_MIN && ry.includes(w)))) return null;
  const custo = primeiro.custo + resto.custo;
  if (custo > 1) return null;
  return { custo: custo as 0 | 1, regras: [...primeiro.regras, ...resto.regras].filter((r) => r !== 'exato') };
}

/**
 * N4 (análise de 10/12): o que a regra estrita recusa como FAMÍLIA a tolerante não refaz — senão
 * "Ana Paula Souza" × "Ana Beatriz Souza" (2º nome contraditório) e "Carlos Silva Junior" × "Carlos
 * Souza Junior" voltariam pelo sobrenome igual. Agnomes presentes e diferentes: sempre. 2º nome: só
 * quando os dois são LEGÍVEIS (nome real do dicionário ou uma inicial) — um 2º nome que não é nome
 * nenhum ("vinícius de lézbo fini") é ouvido errado, não contradição.
 */
function familiaDiferente(dito: string, cadastro: string): boolean {
  const ad = agnomeDoNome(dito);
  const ac = agnomeDoNome(cadastro);
  if (ad && ac && ad !== ac) return true;
  const x = palavrasSemAgnome(dito);
  const y = palavrasSemAgnome(cadastro);
  const legivel = (p: string) => p.length === 1 || ehNomeReal(p);
  return segundoNomeContradiz(x, y) && legivel(x[1]) && legivel(y[1]);
}

/**
 * Os itens da lista que casam com o dito pela busca tolerante, quando são TODOS do mesmo nome (o
 * mesmo convidado em dois convites conta uma vez); dois nomes diferentes casando → nenhum. `regras`
 * descreve o primeiro casamento (auditoria, sem o nome).
 */
export function unicoPeloNomeFalado<T extends { nome: string }>(lista: readonly T[], dito: string, uso: UsoTolerante): { itens: T[]; regras: string[] } {
  const casados = lista.map((item) => ({ item, c: casarNomeFalado(dito, item.nome, uso) })).filter((h) => !!h.c);
  const nomes = new Set(casados.map((h) => palavrasDoNome(h.item.nome).join(' ')));
  if (nomes.size !== 1) return { itens: [], regras: [] };
  return { itens: casados.map((h) => h.item), regras: casados[0].c?.regras ?? [] };
}

/** Rótulo da regra para a auditoria e o log (nunca o nome): "homofono", "inicio-cortado", "grafia"... */
export function rotuloDaRegra(regras: readonly string[]): string {
  return regras.length ? regras.join('+') : 'grafia';
}
