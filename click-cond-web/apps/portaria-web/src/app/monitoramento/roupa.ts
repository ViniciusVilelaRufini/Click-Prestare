import type { Corpo, PontoCorpo } from './corpo';
import type { Cor3 } from './luz';

/** Cores da pessoa em luz neutra (linear, 0 a 1). Só a cor média de cada parte: nenhuma imagem dela sai daqui. */
export interface Roupa {
  pele: Cor3;
  cabelo: Cor3;
  camisa: Cor3;
  calca: Cor3;
  /** 0 = manga curta, 1 = comprida. */
  manga: number;
  /** 0 = bermuda, 1 = calça comprida. */
  perna: number;
}

const VISTO = 0.6;
const PONTOS_MIN = 12;
/** Peso de cada leitura nova: sombra passageira não troca a cor. */
const PESO = 0.15;
/** Enquanto a câmera não viu a pessoa: nem clara nem escura. */
export const ROUPA_NEUTRA: Roupa = { pele: [0.56, 0.43, 0.345], cabelo: [0.03, 0.024, 0.02], camisa: [0.3, 0.32, 0.35], calca: [0.05, 0.055, 0.07], manga: 0, perna: 1 };
const CALCA_PADRAO: Cor3 = [0.05, 0.055, 0.07];
/** Quem está sem camisa aparece com esta: o boneco está sempre vestido. */
const CAMISETA_CLARA: Cor3 = [0.66, 0.66, 0.64];
/** Pontos do detector: ombros, quadris, joelhos, tornozelos, cotovelos e punhos. */
const [OMBRO, COTOVELO, PUNHO, QUADRIL, JOELHO, TORNOZELO] = [11, 13, 15, 23, 25, 27];

/** Um rosto em luz normal, bem no meio dos tons de pele, e até quantas vezes mais escuro ele pode ser sem que falte luz. */
const ROSTO: Cor3 = [0.4, 0.22, 0.16];
const FAIXA_DE_PELE = 5;

/**
 * Contra a janela, a câmera escurece e alaranja a pessoa: a camisa branca chega marrom. O rosto diz quanta luz falta.
 * Só corrige além da variação natural da pele; em luz normal não muda nada.
 */
const claro = (c: Cor3) => 0.21 * c[0] + 0.72 * c[1] + 0.07 * c[2];
function luzNaPessoa(rosto: Cor3 | null): { luz: Cor3; forca: number } {
  if (!rosto) return { luz: [1, 1, 1], forca: 0 };
  const falta = claro(ROSTO) / Math.max(0.001, claro(rosto)) / FAIXA_DE_PELE;
  if (falta <= 1) return { luz: [1, 1, 1], forca: 0 };
  const forca = 0.6 * Math.min(1, Math.log(falta) / Math.log(4));
  const tinta = ROSTO.map((v, k) => (v / claro(ROSTO) / (Math.max(0.001, rosto[k]) / Math.max(0.001, claro(rosto)))) ** forca);
  return { luz: tinta.map((t) => Math.min(8, falta ** 0.8) * t) as Cor3, forca };
}

/** A cor é a da pele desta pessoa, no claro ou na sombra? Compara o tom, com pouca folga na claridade. */
function ehPele(c: Cor3, pele: Cor3, folga = 0.38): boolean {
  const [a, b] = [claro(c), claro(pele)].map((v) => Math.max(0.001, v));
  const tom = Math.hypot(...c.map((v, k) => v / a - pele[k] / b));
  return c[0] > 1.15 * c[1] && a / b > 0.3 && a / b < 1.9 && tom < folga;
}

/** Peito e rosto pegam luz diferente: na dúvida, camiseta clara. Trocar uma camisa marrom é melhor que mostrar um peito nu. */
const FOLGA_NO_PEITO = 0.6;

/** Peça da cor da pele é pele à mostra: entra uma roupa neutra no lugar. */
function vestir(r: Partial<Roupa>, pele: Cor3): Partial<Roupa> {
  return {
    ...r,
    ...(r.camisa && ehPele(r.camisa, pele, FOLGA_NO_PEITO) && { camisa: CAMISETA_CLARA, manga: 0 }),
    ...(r.calca && ehPele(r.calca, pele) && { calca: CALCA_PADRAO, perna: 0 }),
  };
}

type Lugar = readonly [number, number];
const entre = (a: Lugar, b: Lugar, k: number): Lugar => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

/**
 * Lê a roupa na imagem RGBA da câmera. Só devolve a peça que está à vista. `ganho` é o quanto a câmera puxa cada cor em
 * relação ao molde: sem ele, a mesma camisa mudaria de cor de uma câmera para a outra.
 */
export function lerRoupa(px: Uint8ClampedArray, larg: number, alt: number, { pontos }: Pick<Corpo, 'pontos'>, ganho: Cor3 | null): Partial<Roupa> {
  const v = (i: number) => (pontos[i]?.visivel ?? 0) >= VISTO;
  const em = (i: number): Lugar => [(pontos[i] as PontoCorpo).x, (pontos[i] as PontoCorpo).y];
  const cor = (lugares: Lugar[]): Cor3 | null => {
    const canais: number[][] = [[], [], []];
    for (const [x, y] of lugares) {
      if (x < 0.01 || x > 0.99 || y < 0.01 || y > 0.99) continue;
      const i = (Math.floor(y * alt) * larg + Math.floor(x * larg)) * 4;
      canais.forEach((c, k) => c.push(px[i + k]));
    }
    if (canais[0].length < PONTOS_MIN) return null;
    // Mediana: estampa, alça ou mão na frente são minoria.
    return canais.map((c, k) => {
      const meio = c.sort((a, b) => a - b)[c.length >> 1] / 255 / (ganho?.[k] ?? 1);
      return meio ** 2.2;
    }) as Cor3;
  };
  const faixa = (a: number, b: number, de: number, ate: number): Lugar[] =>
    Array.from({ length: 16 }, (_, k) => entre(em(a), em(b), de + ((ate - de) * k) / 15));

  const meio = (a: number, b: number) => entre(em(a), em(b), 0.5);
  const [NARIZ, OLHO_E, OLHO_D, BOCA_E, BOCA_D] = [0, 2, 5, 9, 10];
  const face = [NARIZ, OLHO_E, OLHO_D, BOCA_E, BOCA_D];
  const rosto = face.every(v) ? cor(face.flatMap((a) => face.map((b) => meio(a, b)))) : null;
  const { luz, forca } = luzNaPessoa(rosto);
  // No escuro a câmera exagera a cor: parte dela volta para o cinza.
  const pronta = (c: Cor3) => {
    const clara = c.map((x, k) => x * luz[k]) as Cor3;
    const cinza = claro(clara);
    return clara.map((x) => Math.min(0.8, Math.max(0.02, x + (cinza - x) * forca))) as Cor3;
  };

  const r: Partial<Roupa> = {};
  if (rosto) {
    // Com pouca luz a cor lida não é a da pessoa: vale mais a neutra do que uma errada.
    const certa = (c: Cor3, neutra: Cor3) => pronta(c).map((x, k) => x + (neutra[k] - x) * Math.min(1, forca / 0.4)) as Cor3;
    r.pele = certa(rosto, ROUPA_NEUTRA.pele);
    // Logo acima da testa, na direção em que a cabeça está. Careca ou de boné: a cor é a de lá.
    const [olhos, boca] = [meio(OLHO_E, OLHO_D), meio(BOCA_E, BOCA_D)];
    const [sx, sy] = [olhos[0] - boca[0], olhos[1] - boca[1]];
    const lado = [em(OLHO_E)[0] - em(OLHO_D)[0], em(OLHO_E)[1] - em(OLHO_D)[1]];
    const alto = cor([1.15, 1.3, 1.45].flatMap((k) => [-0.4, -0.2, 0, 0.2, 0.4].map((l): Lugar => [olhos[0] + sx * k + lado[0] * l, olhos[1] + sy * k + lado[1] * l])));
    if (alto) r.cabelo = certa(alto, ROUPA_NEUTRA.cabelo);
  }
  let camisa: Cor3 | null = null;
  if (v(OMBRO) && v(OMBRO + 1)) {
    const peito: Lugar[] = [];
    for (let a = 1; a < 8; a++) for (let b = 2; b < 9; b++) {
      const [x, y] = [0.22 + (0.56 * a) / 8, 0.12 + (0.6 * b) / 9];
      peito.push(entre(entre(em(OMBRO), em(OMBRO + 1), x), entre(em(QUADRIL), em(QUADRIL + 1), x), y));
    }
    camisa = cor(peito);
    if (camisa) r.camisa = pronta(camisa);
  }
  const pernas = [0, 1].filter((s) => v(QUADRIL + s) && v(JOELHO + s));
  const calca = cor(pernas.flatMap((s) => faixa(QUADRIL + s, JOELHO + s, 0.35, 0.85)));
  if (calca) r.calca = pronta(calca);
  const canelas = pernas.filter((s) => v(TORNOZELO + s));
  const canela = cor(canelas.flatMap((s) => faixa(JOELHO + s, TORNOZELO + s, 0.3, 0.7)));
  // Bota ou meia também muda a cor da canela: bermuda, só se ela lembra mais a pele que a calça.
  if (canela && calca) r.perna = longe(canela, calca) > 0.22 && (!rosto || longe(canela, rosto) < longe(canela, calca)) ? 0 : 1;
  const bracos = [0, 1].filter((s) => v(COTOVELO + s));
  // Punho fora do quadro (sentado à mesa): o cotovelo já diz se a manga é curta.
  const braco = cor(bracos.flatMap((s) => (v(PUNHO + s) ? faixa(COTOVELO + s, PUNHO + s, 0.2, 0.65) : faixa(OMBRO + s, COTOVELO + s, 0.85, 1))));
  if (braco && camisa) r.manga = longe(braco, camisa) < 0.22 ? 1 : 0;
  // Compara antes da correção de luz: rosto e peito estão na mesma luz.
  const nu = rosto && vestir({ ...(camisa && { camisa }), ...(calca && { calca }) }, rosto);
  if (nu?.camisa === CAMISETA_CLARA) Object.assign(r, { camisa: CAMISETA_CLARA, manga: 0 });
  if (nu?.calca === CALCA_PADRAO) Object.assign(r, { calca: CALCA_PADRAO, perna: 0 });
  return r;
}

/** Diferença entre duas cores como o olho vê, na mesma claridade: no escuro, pele e camisa ficariam iguais. */
function longe(a: Cor3, b: Cor3): number {
  const clarear = Math.max(1, 0.75 / Math.max(0.001, ...a, ...b)) ** (1 / 2.2);
  return clarear * Math.hypot(...a.map((v, i) => v ** (1 / 2.2) - b[i] ** (1 / 2.2)));
}

/** Junta a leitura nova ao que já se sabia. Sem camisa vista ainda, continua sem roupa conhecida. */
export function juntarRoupa(antes: Roupa | undefined, nova: Partial<Roupa> | undefined): Roupa | undefined {
  if (!nova || (!antes && !nova.camisa)) return antes;
  // De costas não se vê o rosto: vale a pele que já se conhecia dela.
  if (antes && !nova.pele && longe(antes.pele, ROUPA_NEUTRA.pele) > 0.02) nova = vestir(nova, antes.pele);
  if (!antes) return { ...ROUPA_NEUTRA, calca: CALCA_PADRAO, ...nova };
  // Visto pela primeira vez, vai aos poucos do neutro para a cor certa.
  const rumo = (a: Cor3, b?: Cor3) => (b ? (a.map((v, i) => v + (b[i] - v) * PESO) as Cor3) : a);
  const numero = (a: number, b?: number) => a + ((b ?? a) - a) * PESO;
  const pele = rumo(antes.pele, nova.pele);
  const camisa = rumo(antes.camisa, nova.camisa);
  return {
    pele,
    cabelo: rumo(antes.cabelo, nova.cabelo),
    // A mistura de leituras de luzes diferentes também não pode acabar na cor da pele.
    camisa: longe(pele, ROUPA_NEUTRA.pele) > 0.02 && ehPele(camisa, pele, FOLGA_NO_PEITO) ? CAMISETA_CLARA : camisa,
    calca: rumo(antes.calca, nova.calca),
    manga: numero(antes.manga, nova.manga),
    perna: numero(antes.perna, nova.perna),
  };
}

/** De longe, só o movimento: a cor do alto do corpo é a camisa; a do meio para baixo, a calça. `m` vai de 0 a 1 no quadro. */
export function lerRoupaDeLonge(px: Uint8ClampedArray, larg: number, alt: number, m: { esq: number; topo: number; dir: number; base: number }): Partial<Roupa> {
  const cor = (de: number, ate: number): Cor3 | undefined => {
    const canais: number[][] = [[], [], []];
    const faixa = (a: number, b: number, k: number) => a + (b - a) * k;
    for (let y = Math.floor(faixa(m.topo, m.base, de) * alt); y < faixa(m.topo, m.base, ate) * alt; y++)
      for (let x = Math.floor(faixa(m.esq, m.dir, 0.35) * larg); x < faixa(m.esq, m.dir, 0.65) * larg; x++) {
        const i = (y * larg + x) * 4;
        if (x >= 0 && y >= 0 && x < larg && y < alt) canais.forEach((c, k) => c.push(px[i + k]));
      }
    if (canais[0].length < 4) return undefined;
    return canais.map((c) => Math.min(0.8, Math.max(0.02, (c.sort((a, b) => a - b)[c.length >> 1] / 255) ** 2.2))) as Cor3;
  };
  const [camisa, calca] = [cor(0.22, 0.42), cor(0.55, 0.78)];
  return { ...(camisa && { camisa }), ...(calca && { calca }) };
}
