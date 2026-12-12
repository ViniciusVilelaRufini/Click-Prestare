import { textoSimples } from './unidade-falada';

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
export function grafiaDeFala(palavra: string): string {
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

/**
 * Palavras do nome que contam, já normalizadas (sem acento, sem partículas, sem números). Exportada
 * para a busca tolerante (nome-tolerante.ts, análise de 10/12) usar a mesma normalização.
 */
export function palavrasDoNome(nome: string): string[] {
  return textoSimples(nome)
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p) && !/\d/.test(p))
    .map(grafiaDeFala);
}

/**
 * Agnomes (N4, análise de 10/12): Júnior/Jr, Filho, Neto, Sobrinho, II e III. Lidos na última
 * palavra, sem acento e ANTES da grafia de fala (que juntaria "ii" em "i"); jr e júnior são o mesmo.
 */
const AGNOMES = new Map<string, string>([
  ['junior', 'jr'],
  ['jr', 'jr'],
  ['filho', 'filho'],
  ['neto', 'neto'],
  ['sobrinho', 'sobrinho'],
  ['ii', 'ii'],
  ['iii', 'iii'],
]);

/** O nome lido uma vez: as palavras (grafia de fala) e o agnome. */
interface NomeLido {
  /** Todas as palavras que contam (como palavrasDoNome). */
  todas: string[];
  /** Sem o agnome, quando há um (3+ palavras). */
  semAgnome: string[];
  /** O agnome, só com 3+ palavras ("Ana Maria Neto": neto; "Ana Neto": nenhum — Neto é sobrenome). */
  agnome: string | null;
  /** A última palavra, se ela é um agnome, com qualquer número de palavras ("Ana Neto": neto). */
  agnomeFinal: string | null;
}

/**
 * Chave de variante de grafia (N7, análise de 10/12: a soletração lida pelo agente grava a grafia que a
 * pessoa soletrou, e a mesma pessoa pode sair "Kaique" numa visita e "Caique" noutra): jh→j, h mudo no
 * começo antes de vogal (Hellen/Elen), k→c, w no começo → u (Wellington/Uelinton) e ngt→nt, ANTES da
 * grafia de fala. Só entra como alternativa (OU) à regra de sempre, e só no bloqueio e na Pessoa achada
 * pelo documento: nunca estreita nada, e nunca libera nem liga a Pessoa só pelo nome.
 */
function variante(palavra: string): string {
  return palavra
    .replace(/jh/g, 'j')
    .replace(/^h(?=[aeiouy])/, '')
    .replace(/k/g, 'c')
    .replace(/^w/, 'u')
    .replace(/ngt/g, 'nt');
}

function lerNome(nome: string, transformar: (p: string) => string = (p) => p): NomeLido {
  const cru = textoSimples(String(nome ?? ''))
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p) && !/\d/.test(p));
  const agnomeFinal = cru.length >= 2 ? (AGNOMES.get(cru[cru.length - 1]) ?? null) : null;
  const agnome = cru.length >= 3 ? agnomeFinal : null;
  const todas = cru.map((p) => grafiaDeFala(transformar(p)));
  return { todas, semAgnome: agnome ? todas.slice(0, -1) : todas, agnome, agnomeFinal };
}

/** "Carlos Eduardo de Souza" → "carlos souza" (sem acento, grafia de fala, primeiro e último nome; sem o agnome). */
export function chaveDoNome(nome: string): string {
  const palavras = lerNome(nome).semAgnome;
  if (!palavras.length) return '';
  return palavras.length === 1 ? palavras[0] : `${palavras[0]} ${palavras[palavras.length - 1]}`;
}

/** Distância de edição (inserção, remoção, troca), parando cedo acima de `teto`. */
export function distancia(a: string, b: string, teto: number): number {
  if (Math.abs(a.length - b.length) > teto) return teto + 1;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    let menor = i;
    for (let j = 1; j <= b.length; j++) {
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      menor = Math.min(menor, atual[j]);
    }
    if (menor > teto) return teto + 1;
    anterior = atual;
  }
  return anterior[b.length];
}

/**
 * Chave fonética leve do PRIMEIRO nome (leva 2, N1): th→t ("thiago" × "tiago") e z final→s
 * ("luiz" × "luis"); ll→l e ph→f já vêm da grafia de fala. k→c fica de fora na liberação.
 */
function chavePrimeiro(palavra: string): string {
  return palavra.replace(/th/g, 't').replace(/z$/, 's');
}

/**
 * `agnome: 'estrito'` (N4, só onde há custo de identidade — o vínculo pelo CPF e a foto/rosto da Pessoa
 * reaproveitada, interfone-cadastro.service.ts): o agnome de UM lado só também separa ("José Carlos
 * Pereira" × "José Carlos Pereira Júnior" é outra pessoa). Padrão ('tolerante'): agnome de um lado só
 * conta como palavra comum (o entregador que não sabe que é Júnior; "Ana Neto" × "Ana Maria Neto").
 */
export interface OpcoesNomesBatem {
  agnome?: 'tolerante' | 'estrito';
}

/**
 * O nome dito é o mesmo do cadastro? Primeiro nome com a mesma chave (fonética leve) E:
 * - último nome com a mesma chave, ou a uma letra quando os dois têm 6 letras ou mais e a mesma
 *   inicial ("rufino" × "rufini"); ou
 * - (N1) o nome mais curto tem 2+ palavras e TODAS as outras palavras dele aparecem no mais longo,
 *   com a mesma tolerância ("Vinicius Vilela" × "Vinicius Vilela Rufini", "Maria de Fátima" ×
 *   "Maria de Fátima Souza").
 * N4 (análise de 10/12, família no mesmo condomínio): agnomes presentes e diferentes nunca batem
 * (Filho × Neto); com 3+ palavras dos dois lados, o 2º nome que contradiz (segundoNomeContradiz:
 * "Ana Paula" × "Ana Beatriz Souza") também não.
 * Nome de uma palavra só bate com nome de uma palavra só. Vazio nunca bate.
 */
export function nomesBatem(a: string, b: string, opcoes: OpcoesNomesBatem = {}): boolean {
  return nomesLidosBatem(lerNome(a), lerNome(b), opcoes);
}

/**
 * Família (N4): os agnomes presentes nos dois lados e diferentes, ou (estrito) presente de um lado e o
 * outro sem terminar nele. Depois, o 2º nome contraditório e a regra de sempre (palavrasBatem) — com os
 * agnomes iguais fora da conta; com agnome de um lado só, ele conta como palavra comum.
 */
function nomesLidosBatem(a: NomeLido, b: NomeLido, opcoes: OpcoesNomesBatem): boolean {
  if (a.agnome && b.agnome && a.agnome !== b.agnome) return false;
  if (opcoes.agnome === 'estrito' && (a.agnome || b.agnome) && a.agnomeFinal !== b.agnomeFinal) return false;
  if (segundoNomeContradiz(a.semAgnome, b.semAgnome)) return false;
  const ambos = !!a.agnome && !!b.agnome;
  return palavrasBatem(ambos ? a.semAgnome : a.todas, ambos ? b.semAgnome : b.todas);
}

/**
 * Fonética LARGA, só para achar contradição no 2º nome (nunca para liberar): h mudo (Heloísa/Eloísa,
 * Jhonatan), k/qu→c (Kaique, Karolina), ct→t (Victor), z→s (Luiza, Gomez), u inicial + vogal → v
 * (Uelinton/Wellington) e letras dobradas.
 */
function foneticaLarga(p: string): string {
  return p
    .replace(/^h/, '')
    .replace(/k/g, 'c')
    .replace(/ct/g, 't')
    .replace(/z/g, 's')
    .replace(/qu/g, 'c')
    .replace(/^u(?=[aeio])/, 'v')
    .replace(/h/g, '')
    .replace(/([a-z])\1+/g, '$1');
}

/**
 * Duas palavras "perto" (fonética larga): iguais, a 1 letra com 4+ letras, a 2 com 6+ (Parecida ×
 * Aparecida, a sílaba que o reconhecimento perdeu); uma inicial de 1 letra casa com a mesma inicial.
 */
function perto(p: string, q: string): boolean {
  if (p.length === 1 || q.length === 1) return p[0] === q[0];
  const a = foneticaLarga(p);
  const b = foneticaLarga(q);
  if (a === b) return true;
  const menor = Math.min(a.length, b.length);
  const d = distancia(a, b, 2);
  return (menor >= 4 && d <= 1) || (menor >= 6 && d <= 2);
}

/**
 * N4 (análise de 10/12): com 3+ palavras dos dois lados (sem partículas e sem agnome), o 2º nome
 * CONTRADIZ quando nenhum dos dois está perto de alguma palavra 2..n do outro lado ("Ana Paula Souza"
 * × "Ana Beatriz Souza", "Maria A. Silva" × "Maria Beatriz Silva"). Grafia variante e sílaba perdida
 * não contradizem (Vitor/Victor, Eloísa/Heloísa, Parecida/Aparecida). Exportada para a busca
 * tolerante (nome-tolerante.ts) não refazer o casamento que a estrita recusou.
 */
export function segundoNomeContradiz(x: readonly string[], y: readonly string[]): boolean {
  if (x.length < 3 || y.length < 3) return false;
  return !y.slice(1).some((q) => perto(x[1], q)) && !x.slice(1).some((q) => perto(y[1], q));
}

/** O agnome do nome (só com 3+ palavras; jr e júnior iguais), ou null. */
export function agnomeDoNome(nome: string): string | null {
  return lerNome(nome).agnome;
}

/** As palavras do nome sem o agnome (3+ palavras), na grafia de fala. */
export function palavrasSemAgnome(nome: string): string[] {
  return lerNome(nome).semAgnome;
}

function palavrasBatem(x: string[], y: string[]): boolean {
  if (!x.length || !y.length || chavePrimeiro(x[0]) !== chavePrimeiro(y[0])) return false;
  if (x.length === 1 || y.length === 1) return x.length === y.length;
  if (sobrenomesParecidos(x[x.length - 1], y[y.length - 1])) return true;
  const [curto, longo] = x.length <= y.length ? [x, y] : [y, x];
  const restoLongo = longo.slice(1);
  return curto.slice(1).every((p) => restoLongo.some((q) => sobrenomesParecidos(p, q)));
}

/**
 * Uma letra de diferença, só com 6+ letras nos dois e a mesma primeira letra (I2). Exportada para a
 * busca tolerante (nome-tolerante.ts) usar a mesma regra no sobrenome.
 */
export function sobrenomesParecidos(a: string, b: string): boolean {
  if (a === b) return true;
  return Math.min(a.length, b.length) >= SOBRENOME_TOLERANTE_MIN && a[0] === b[0] && distancia(a, b, 1) <= 1;
}

/** Só o primeiro nome, com a mesma chave (sem acento, grafia de fala, fonética leve). Vazio nunca bate. */
export function primeirosNomesBatem(a: string, b: string): boolean {
  const x = palavrasDoNome(a)[0];
  const y = palavrasDoNome(b)[0];
  return !!x && !!y && chavePrimeiro(x) === chavePrimeiro(y);
}

/** k→c no primeiro nome ("Karlos" × "Carlos"): a única fonética a mais do bloqueio. */
function comKC(palavras: string[]): string[] {
  return palavras.length ? [palavras[0].replace(/k/g, 'c'), ...palavras.slice(1)] : palavras;
}

function nomeComKC(n: NomeLido): NomeLido {
  return { ...n, todas: comKC(n.todas), semAgnome: comKC(n.semAgnome) };
}

/**
 * O nome dito PODE ser o de uma pessoa bloqueada? Revisão final I7: a mesma tolerância da liberação
 * (nomesBatem: palavras do mais curto dentro do mais longo, 1 letra só com 6+ letras e a mesma
 * inicial) mais k→c no primeiro nome. A tolerância mais larga da leva 2 (1–2 letras em qualquer
 * palavra) barrava gente diferente: "José Ferreira" × "José Pereira", "Daniela" × "Daniel".
 * N4 (análise de 10/12): o 2º nome contraditório e os agnomes presentes e diferentes também valem aqui
 * (a irmã ou o filho do bloqueado não tem o Autorizar negado); o agnome de um lado só continua
 * tolerante ("José Carlos Pereira" × "José Carlos Pereira Júnior" bloqueado: parecido).
 * Nome de uma palavra só só bate com nome de uma palavra só. Vazio nunca bate.
 */
export function nomeParecidoComBloqueado(dito: string, bloqueado: string): boolean {
  // N7 (10/12): também com a chave de variante (Jonathan × Jhonatan, Wellington × Uelinton, Hellen ×
  // Elen) — só amplia: o que já era parecido continua (OU).
  return (
    nomesLidosBatem(nomeComKC(lerNome(dito)), nomeComKC(lerNome(bloqueado)), {}) ||
    nomesLidosBatem(lerNome(dito, variante), lerNome(bloqueado, variante), {})
  );
}

/**
 * N7 (10/12): nomesBatem OU a mesma regra com a chave de variante (Kaique × Caique, Jhonatan ×
 * Jonathan). Só para a Pessoa já achada pelo DOCUMENTO desta chamada (o documento identifica; o nome
 * só confere), nunca para achar ou liberar alguém pelo nome.
 */
export function nomesBatemComDocumento(a: string, b: string, opcoes: OpcoesNomesBatem = {}): boolean {
  return nomesBatem(a, b, opcoes) || nomesLidosBatem(lerNome(a, variante), lerNome(b, variante), opcoes);
}

/** N7: primeirosNomesBatem OU a chave de variante — só com o documento batendo (pessoaPeloDocumento). */
export function primeirosNomesBatemComDocumento(a: string, b: string): boolean {
  if (primeirosNomesBatem(a, b)) return true;
  const x = lerNome(a, variante).todas[0];
  const y = lerNome(b, variante).todas[0];
  return !!x && !!y && chavePrimeiro(x) === chavePrimeiro(y);
}

/**
 * Desencontros 12/12 (caçador nome#2, #3 e prompt-x-codigo#14): o que vem ANTES do nome e não é o nome — a
 * apresentação ("meu nome é", "me chamo", "aqui é o", "sou o", um "é" ou artigo solto que o corte deixou), o
 * destino ("pra", "pro") e o tratamento ("Dona", "Seu", "Sr.", "Sra.", "Dr.", "Dra.", "Professor", "Pastor").
 * A IA às vezes repassa como ouviu, e a API procurava um morador chamado "Dona", não achava o convite de
 * "Dona Maria…", o bloqueio não pegava "Seu João Batista Lima" e o pedido saía "Meu Nome É …".
 */
const ANTES_DO_NOME: readonly RegExp[] = [
  /^(?:o\s+)?meu\s+nome\s+(?:é|e)\s+/iu,
  /^nome\s+(?:é|e)\s+/iu,
  /^(?:eu\s+)?me\s+chamo\s+/iu,
  /^aqui\s+(?:é|e)\s+/iu,
  /^quem\s+fala\s+(?:é|e)\s+/iu,
  /^(?:eu\s+)?sou\s+/iu,
  /^(?:é|e)\s+/iu,
  /^(?:para|pra|pro)\s+/iu,
  /^(?:o|a)\s+/iu,
  /^(?:dona|seu|seo|sr|sra|srta|senhor|senhora|senhorita|dr|dra|doutor|doutora|prof|profa|professor|professora|pastor|pastora)\.?\s+/iu,
  // "D. Maria": só com o ponto (o "D" solto pode ser o começo de "D'Ávila" cortado).
  /^d\.\s*/iu,
];

/**
 * O nome sem a apresentação e sem o tratamento do começo ("Aqui é o Seu João Batista Lima" → "João Batista
 * Lima"). Só tira com uma palavra depois (o "Dona" sozinho fica); nome que só se parece ("Sousa", "Donato",
 * "Ester") fica como veio.
 */
export function semTratamento(nome: string): string {
  let t = String(nome ?? '').replace(/\s+/g, ' ').trim();
  for (let mudou = true; mudou; ) {
    mudou = false;
    for (const re of ANTES_DO_NOME) {
      const resto = t.replace(re, '');
      if (resto !== t && /\p{L}/u.test(resto)) {
        t = resto;
        mudou = true;
      }
    }
  }
  return t;
}

/**
 * Nome como nome próprio (bancada 29/11 tarde: o pedido e a Pessoa nova saíam "nisio villela
 * ruffini"): cada palavra com a primeira letra maiúscula (também depois de hífen ou apóstrofo), o
 * resto minúsculo, acentos preservados, espaços colapsados. As partículas de/da/do/das/dos/e ficam
 * minúsculas fora da primeira palavra.
 */
export function nomeProprio(texto: string): string {
  return String(texto ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((palavra, i) => {
      const baixa = palavra.toLocaleLowerCase('pt-BR');
      if (i > 0 && PARTICULAS.has(baixa)) return baixa;
      return baixa.replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, letra: string) => sep + letra.toLocaleUpperCase('pt-BR'));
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
export function sobrenomesBatem(dito: string, cadastro: string): boolean {
  const x = palavrasDoNome(dito).slice(1);
  const y = palavrasDoNome(cadastro).slice(1);
  if (x.length < SOBRENOMES_MIN_VINCULO || y.length < SOBRENOMES_MIN_VINCULO) return false;
  if (!y.every((q) => x.some((p) => sobrenomesParecidos(p, q)))) return false;
  return x.filter((p) => y.some((q) => sobrenomesParecidos(p, q))).length >= SOBRENOMES_MIN_VINCULO;
}
