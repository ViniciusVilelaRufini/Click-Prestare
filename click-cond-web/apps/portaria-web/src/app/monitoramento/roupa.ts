import type { Corpo, PontoCorpo } from './corpo';
import type { Cor3 } from './luz';

/** Cores da roupa em luz neutra (linear, 0 a 1). Só a cor média de cada peça: nenhuma imagem da pessoa sai daqui. */
export interface Roupa {
  camisa: Cor3;
  calca: Cor3;
  /** 0 = manga curta, 1 = comprida. */
  manga: number;
}

const VISTO = 0.6;
const PONTOS_MIN = 12;
/** Peso de cada leitura nova: sombra passageira não troca a cor. */
const PESO = 0.15;
const CALCA_PADRAO: Cor3 = [0.05, 0.055, 0.07];
/** Pontos do detector: ombros, quadris, joelhos, cotovelos e punhos. */
const [OMBRO, COTOVELO, PUNHO, QUADRIL, JOELHO] = [11, 13, 15, 23, 25];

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
  const { luz, forca } = luzNaPessoa(face.every(v) ? cor(face.flatMap((a) => face.map((b) => meio(a, b)))) : null);
  // No escuro a câmera exagera a cor: parte dela volta para o cinza.
  const pronta = (c: Cor3) => {
    const clara = c.map((x, k) => x * luz[k]) as Cor3;
    const cinza = claro(clara);
    return clara.map((x) => Math.min(0.8, Math.max(0.02, x + (cinza - x) * forca))) as Cor3;
  };

  const r: Partial<Roupa> = {};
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
  const bracos = [0, 1].filter((s) => v(COTOVELO + s));
  // Punho fora do quadro (sentado à mesa): o cotovelo já diz se a manga é curta.
  const braco = cor(bracos.flatMap((s) => (v(PUNHO + s) ? faixa(COTOVELO + s, PUNHO + s, 0.2, 0.65) : faixa(OMBRO + s, COTOVELO + s, 0.85, 1))));
  if (braco && camisa) r.manga = longe(braco, camisa) < 0.22 ? 1 : 0;
  return r;
}

/** Diferença entre duas cores como o olho vê, na mesma claridade: no escuro, pele e camisa ficariam iguais. */
function longe(a: Cor3, b: Cor3): number {
  const clarear = Math.max(1, 0.75 / Math.max(0.001, ...a, ...b)) ** (1 / 2.2);
  return clarear * Math.hypot(...a.map((v, i) => v ** (1 / 2.2) - b[i] ** (1 / 2.2)));
}

/** Junta a leitura nova ao que já se sabia. Sem camisa vista ainda, continua sem roupa conhecida. */
export function juntarRoupa(antes: Roupa | undefined, nova: Partial<Roupa> | undefined): Roupa | undefined {
  if (!nova?.camisa) return antes;
  if (!antes) return { camisa: nova.camisa, calca: nova.calca ?? CALCA_PADRAO, manga: nova.manga ?? 0 };
  const rumo = (a: Cor3, b?: Cor3) => (b ? (a.map((v, i) => v + (b[i] - v) * PESO) as Cor3) : a);
  return { camisa: rumo(antes.camisa, nova.camisa), calca: rumo(antes.calca, nova.calca), manga: antes.manga + ((nova.manga ?? antes.manga) - antes.manga) * PESO };
}
