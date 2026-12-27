export type Cor3 = [number, number, number];

/** Vista sem distorção de cada câmera, usada para comparar com o molde: mais aberta que a dela, para cobrir a borda. */
export const CAMPO_VISTA = 100;
export const MEIO_CAMPO = Math.tan((CAMPO_VISTA * Math.PI) / 360);
/** Regiões da vista com correção de cor própria: a claridade da janela não é a do canto. */
export const REGIOES = 32;

const mediana = (v: number[]) => v.sort((a, b) => a - b)[Math.floor((v.length - 1) * 0.5 + 0.5)];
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
  // Beira de móvel não mede luz: com 1 cm de erro a câmera vê o móvel onde o molde tem parede.
  const claro = (j: number) => molde[j * 4] + molde[j * 4 + 1] + molde[j * 4 + 2];
  const beira = (x: number, y: number) => {
    const aqui = claro(y * lado + x);
    return [[-2, 0], [2, 0], [0, -2], [0, 2]].some(([dx, dy]) => {
      const [u, v] = [x + dx, y + dy];
      return u >= 0 && v >= 0 && u < lado && v < lado && Math.abs(claro(v * lado + u) - aqui) > 120;
    });
  };
  const bruto = Array.from({ length: REGIOES * REGIOES }, (_, c) => {
    const pixels: number[] = [];
    for (let y = 0; y < passo; y++) {
      for (let x = 0; x < passo; x++) {
        const [px, py] = [(c % REGIOES) * passo + x, Math.floor(c / REGIOES) * passo + y];
        if (!beira(px, py)) pixels.push(py * lado + px);
      }
    }
    if (!pixels.length) return null;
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
    let [claridade, peso, pesoCor] = [base * 0.02, 0.02, 1];
    const tom = geral.map((v) => Math.log(v) - base);
    for (const m of medidas) {
      const d2 = (cx - m.x) ** 2 + (cy - m.y) ** 2;
      if (d2 > 100) continue;
      const w = Math.exp(-d2 / 2);
      peso += w;
      claridade += m.claro * w;
      const wc = Math.exp(-d2 / 40);
      pesoCor += wc;
      for (let k = 0; k < 3; k++) tom[k] += (Math.log(m.g[k]) - m.claro) * wc;
    }
    return tom.map((t) => Math.exp(claridade / peso + t / pesoCor)) as Cor3;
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
