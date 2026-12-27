/** x, z, giro (para onde aponta), velocidade para a frente, curvatura do caminho (1/raio) e escala. */
export type Estado = [number, number, number, number, number, number];

const N = 6;
/** Raio da curva mais fechada: 3,3 m. */
const CURVA_MAX = 0.3;

/**
 * Filtro de Kalman de um veículo. Ele anda para onde aponta e só vira andando; cada imagem corrige a conta no instante
 * em que foi feita, na medida em que as duas são confiáveis. Assim câmeras fora de hora uma com a outra se somam.
 */
export class Rumo {
  private p: number[][];

  constructor(public e: Estado, incerteza: Estado = [0.7, 0.7, 0.3, 1, 0.1, 0.06]) {
    this.p = incerteza.map((d, i) => Array.from({ length: N }, (_, j) => (i === j ? d * d : 0)));
  }

  /** `solto` = o quanto ele pode ter acelerado ou virado: pouco para quem está parado. */
  prever(dt: number, solto = 1): void {
    if (dt <= 0) return;
    const [x, z, g, v, k, e] = this.e;
    const meio = g + (v * k * dt) / 2;
    const [c, s] = [Math.cos(meio), Math.sin(meio)];
    this.e = [x + v * c * dt, z + v * s * dt, g + v * k * dt, v, k, e];
    const f = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j): number => (i === j ? 1 : 0)));
    [f[0][2], f[0][3], f[1][2], f[1][3], f[2][3], f[2][4]] = [-v * s * dt, c * dt, v * c * dt, s * dt, k * dt, v * dt];
    const fp = f.map((l) => this.p[0].map((_, j) => l.reduce((t, a, m) => t + a * this.p[m][j], 0)));
    this.p = fp.map((l) => f.map((g2) => l.reduce((t, a, m) => t + a * g2[m], 0)));
    [0.01, 0.01, 0.005, 6 * solto, 0.03 * solto, 0].forEach((q, i) => (this.p[i][i] += q * dt));
  }

  /**
   * Corrige com o que foi visto (null = esse número não se sabe). `olhar` diz o que se veria num estado. Devolve o quanto a imagem contraria a conta
   * (em média 1 por número medido); acima de `limite` nada muda.
   */
  medir(olhar: (e: Estado) => number[] | null, visto: (number | null)[], desvio: number[], limite: number): number {
    let e = [...this.e] as Estado;
    const p = this.p.map((l) => [...l]);
    let contra = 0;
    let medidos = 0;
    for (let m = 0; m < visto.length; m++) {
      const viu = visto[m];
      if (viu === null) continue;
      medidos++;
      const aqui = olhar(e);
      if (!aqui) return Infinity;
      const h = e.map((_, i) => {
        const passo = i < 2 ? 0.02 : 0.005;
        if (i === 3 || i === 4) return 0;
        const [a, b] = [-1, 1].map((s) => olhar(e.map((v, j) => (j === i ? v + s * passo : v)) as Estado));
        return a && b ? (b[m] - a[m]) / (2 * passo) : 0;
      });
      const ph = p.map((l) => l.reduce((t, a, j) => t + a * h[j], 0));
      const s = ph.reduce((t, a, i) => t + a * h[i], 0) + desvio[m] ** 2;
      const falta = viu - aqui[m];
      contra += falta ** 2 / s;
      e = e.map((v, i) => v + (ph[i] / s) * falta) as Estado;
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) p[i][j] -= (ph[i] * ph[j]) / s;
    }
    contra /= Math.max(1, medidos);
    if (contra > limite) return contra;
    e[4] = Math.min(CURVA_MAX, Math.max(-CURVA_MAX, e[4]));
    e[5] = Math.min(1.25, Math.max(0.8, e[5]));
    [this.e, this.p] = [e, p];
    return contra;
  }
}
