export type Cor3 = [number, number, number];

/** Vista sem distorção de cada câmera, usada para comparar com o molde: mais aberta que a dela, para cobrir a borda. */
export const CAMPO_VISTA = 100;
export const MEIO_CAMPO = Math.tan((CAMPO_VISTA * Math.PI) / 360);
/** Regiões da vista com correção de cor própria: a claridade da janela não é a do canto. */
export const REGIOES = 32;

const naOrdem = (v: number[], k: number) => v.sort((a, b) => a - b)[Math.floor((v.length - 1) * k + 0.5)];
const mediana = (v: number[]) => naOrdem(v, 0.5);
const PARES_MIN = 60;

const util = (a: number, b: number) => b > 24 && b < 245 && a > 4 && a < 250;

/**
 * Quanto a câmera clareia ou tinge cada cor em relação ao molde. `vista` e `molde` são pixels RGBA lado a lado; pixel
 * com alfa 0 em qualquer um não conta. Mediana: um objeto que não está no molde não muda o resultado.
 */
export function ganhoDaCamera(vista: Uint8Array, molde: Uint8Array, pixels?: number[]): Cor3 | null {
  const r: number[][] = [[], [], []];
  const n = pixels?.length ?? molde.length / 4;
  for (let j = 0; j < n; j++) {
    const i = (pixels ? pixels[j] : j) * 4;
    if (!molde[i + 3] || !vista[i + 3]) continue;
    for (let k = 0; k < 3; k++) if (util(vista[i + k], molde[i + k])) r[k].push(vista[i + k] / molde[i + k]);
  }
  const minimo = pixels ? pixels.length / 4 : PARES_MIN;
  if (r.some((l) => l.length < minimo)) return null;
  return r.map((l) => Math.min(3, Math.max(0.15, mediana(l)))) as Cor3;
}

/** O mesmo, região por região (grade de `REGIOES` por `REGIOES`), sem fugir muito do ganho geral. Imagem quadrada. */
export function ganhoPorRegiao(vista: Uint8Array, molde: Uint8Array, geral: Cor3): Cor3[] {
  const lado = Math.sqrt(molde.length / 4);
  const passo = lado / REGIOES;
  const bruto = Array.from({ length: REGIOES * REGIOES }, (_, c) => {
    const pixels: number[] = [];
    for (let y = 0; y < passo; y++) for (let x = 0; x < passo; x++) pixels.push((Math.floor(c / REGIOES) * passo + y) * lado + (c % REGIOES) * passo + x);
    const g = ganhoDaCamera(vista, molde, pixels);
    return g && (g.map((v, k) => Math.min(geral[k] * 2, Math.max(geral[k] * 0.5, v))) as Cor3);
  });
  // Espalha para onde não há medida e suaviza a passagem. A claridade muda de perto em perto; a cor da luz, devagar:
  // corrigida região por região, deixaria manchas rosadas e esverdeadas na parede.
  const cinza = (g: Cor3) => (Math.log(g[0]) + Math.log(g[1]) + Math.log(g[2])) / 3;
  const base = cinza(geral);
  const medidas = bruto.flatMap((g, j) => (g ? [{ x: j % REGIOES, y: Math.floor(j / REGIOES), claro: cinza(g), g }] : []));
  return bruto.map((_, c) => {
    const [cx, cy] = [c % REGIOES, Math.floor(c / REGIOES)];
    let [claro, peso, pesoCor] = [base * 0.02, 0.02, 1];
    const tom = geral.map((v) => Math.log(v) - base);
    for (const m of medidas) {
      const d2 = (cx - m.x) ** 2 + (cy - m.y) ** 2;
      if (d2 > 100) continue;
      const w = Math.exp(-d2 / 2);
      peso += w;
      claro += m.claro * w;
      const wc = Math.exp(-d2 / 40);
      pesoCor += wc;
      for (let k = 0; k < 3; k++) tom[k] += (Math.log(m.g[k]) - m.claro) * wc;
    }
    return tom.map((t) => Math.exp(claro / peso + t / pesoCor)) as Cor3;
  });
}

/** A luz da cena: o molde acompanha a claridade que as câmeras veem agora. Sem câmera, fica como nas fotos. */
export function luzDaCena(ganhos: (Cor3 | null)[]): Cor3 {
  const ha = ganhos.filter((g): g is Cor3 => !!g);
  const molde: Cor3 = [1, 1, 1];
  if (ha.length) {
    const media = molde.map((_, k) => Math.exp(ha.reduce((s, g) => s + Math.log(g[k]), 0) / ha.length));
    const claro = Math.min(1.1, Math.max(0.35, (media[0] + media[1] + media[2]) / 3));
    const cinza = (media[0] + media[1] + media[2]) / 3;
    // Só metade da cor: o balanço de branco é da câmera, não da luz do cômodo.
    for (let k = 0; k < 3; k++) molde[k] = claro * (1 + 0.5 * (media[k] / cinza - 1));
  }
  return molde;
}

export const medianaDeCor = (l: Cor3[]) => [0, 1, 2].map((k) => mediana(l.map((c) => c[k]))) as Cor3;

/** Proporção entre as cores da pele em luz branca: muda pouco de uma pessoa para outra, clara ou escura. */
const TOM_DA_PELE: Cor3 = [1.23, 0.97, 0.8];

const media = (c: Cor3) => (c[0] + c[1] + c[2]) / 3;

/** 0 a 1: o quanto a cor puxa para o vermelho. Pele em luz branca fica perto de 0,35. */
export const vermelhidao = (c: Cor3) => (c[0] - c[2]) / Math.max(0.02, c[0]);

/** Mesma cor, mais clara ou mais escura. */
export const pareceCom = (a: Cor3, b: Cor3, folga = 0.12) => a.every((v, k) => Math.abs(v / Math.max(0.01, media(a)) / Math.max(0.01, b[k] / Math.max(0.01, media(b))) - 1) < folga);

/** Parte da leitura do cabelo cai na testa ou no fundo claro: fica a metade mais escura do que não é pele. */
export function soCabelo(amostras: Cor3[], pele: Cor3): Cor3[] {
  const ha = amostras.filter((c) => media(c) < media(pele) * 0.6 || !pareceCom(c, pele, 0.25)).sort((a, b) => media(a) - media(b));
  // Cabelo escuro reflete o céu e o teto: azulado ou esverdeado vira cinza.
  return ha.slice(0, Math.ceil(ha.length / 2)).map((c) => (Math.max(c[1], c[2]) > c[0] ? [media(c), media(c), media(c)] : c));
}

/**
 * Quanto corrigir a imagem da pessoa para a pele sair no tom natural: o rosto perto da tela chega avermelhado. Só metade
 * do desvio e sem clarear: o tom de cada um continua o dele.
 */
export function realceDaPele(pele: Cor3 | null): Cor3 {
  if (!pele || media(pele) <= 0.03) return [1, 1, 1];
  const forca = Math.min(1, Math.max(0, (vermelhidao(pele) - 0.45) / 0.2)); // bochecha corada não é luz avermelhada
  const f = pele.map((v, k) => 1 + forca * (1 / Math.sqrt(Math.max(0.1, v / media(pele) / TOM_DA_PELE[k])) - 1)) as Cor3;
  const igual = media(pele) / media(pele.map((v, k) => v * f[k]) as Cor3);
  return f.map((v) => v * igual) as Cor3;
}

/**
 * Cor de uma roupa a partir de amostras dela, descontando a cor da luz que o próprio rosto denuncia: iluminada pela
 * tela, a camiseta branca chega avermelhada e, vista de costas, pareceria pele.
 */
export function corDaRoupa(amostras: Cor3[], pele: Cor3 | null): Cor3 {
  const f = realceDaPele(pele);
  // Sem camisa: a cor é a do rosto e a mesma correção basta.
  const crua = medianaDeCor(amostras);
  if (pele && media(pele) > 0.03 && pareceCom(crua, pele)) return crua.map((v, k) => v * f[k]) as Cor3;
  // Um pouco acima do meio: dobra e sombra escurecem a leitura do tecido.
  const lida = [0, 1, 2].map((k) => naOrdem(amostras.map((x) => x[k]), 0.65)) as Cor3;
  // O que já chega neutro ou frio não está sob a luz avermelhada: corrigido, sairia esverdeado.
  const quente = Math.min(1, Math.max(0, (lida[0] - lida[2]) / Math.max(0.02, lida[0]) / 0.25));
  const c = lida.map((v, k) => v * (1 + (f[k] - 1) * quente)) as Cor3;
  const m = media(c);
  const vivo = Math.min(1, (Math.max(...c) - Math.min(...c)) / Math.max(0.05, Math.max(...c)) / 0.35);
  return c.map((v) => m + (v - m) * vivo ** 1.6) as Cor3;
}
