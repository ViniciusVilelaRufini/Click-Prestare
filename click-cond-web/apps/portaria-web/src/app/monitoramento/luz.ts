export type Cor3 = [number, number, number];

/** Vista sem distorção de cada câmera, usada para comparar com o molde: mais aberta que a dela, para cobrir a borda. */
export const CAMPO_VISTA = 100;
export const MEIO_CAMPO = Math.tan((CAMPO_VISTA * Math.PI) / 360);
/** Regiões da vista com correção de cor própria: a claridade da janela não é a do canto. */
export const REGIOES = 16;

const mediana = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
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
    return g && (g.map((v, k) => Math.min(geral[k] * 1.6, Math.max(geral[k] * 0.62, v))) as Cor3);
  });
  // Espalha para onde não há medida e suaviza a passagem entre regiões.
  return bruto.map((_, c) => {
    const [cx, cy] = [c % REGIOES, Math.floor(c / REGIOES)];
    const soma: Cor3 = [0, 0, 0];
    let peso = 0;
    bruto.forEach((g, j) => {
      const d2 = (cx - (j % REGIOES)) ** 2 + (cy - Math.floor(j / REGIOES)) ** 2;
      if (!g || d2 > 6) return;
      const w = Math.exp(-d2 / 0.9);
      peso += w;
      for (let k = 0; k < 3; k++) soma[k] += Math.log(g[k]) * w;
    });
    const w0 = 0.05;
    return geral.map((v, k) => Math.exp((soma[k] + Math.log(v) * w0) / (peso + w0))) as Cor3;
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

/**
 * Cor de uma roupa a partir de amostras dela, descontando a cor da luz que o próprio rosto denuncia: iluminada pela
 * tela, a camiseta branca chega avermelhada e, vista de costas, pareceria pele.
 */
export function corDaRoupa(amostras: Cor3[], pele: Cor3 | null): Cor3 {
  const media = (c: Cor3) => (c[0] + c[1] + c[2]) / 3;
  let c = medianaDeCor(amostras);
  if (pele && media(pele) > 0.03) {
    const antes = media(c);
    c = c.map((v, k) => v / Math.sqrt(Math.max(0.1, pele[k] / media(pele) / TOM_DA_PELE[k]))) as Cor3;
    c = c.map((v) => (v * antes) / media(c)) as Cor3;
  }
  const m = media(c);
  const vivo = Math.min(1, (Math.max(...c) - Math.min(...c)) / Math.max(0.05, Math.max(...c)) / 0.35);
  return c.map((v) => m + (v - m) * vivo) as Cor3;
}
