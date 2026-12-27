import { CameraCalibrada, Ponto, baseDaCamera, cruz } from './cena';

/** Contornos de uma imagem: o que não muda com a luz do dia nem com o balanço de branco. `vale` 0 = não comparar. */
export interface Relevo {
  larg: number;
  alt: number;
  forca: Float32Array;
  vale: Uint8Array;
}

/** `px` em RGBA; pixel com alfa 0 fica fora da comparação, com a vizinhança. */
export function relevo(px: Uint8Array | Uint8ClampedArray, larg: number, alt: number): Relevo {
  const cinza = new Float32Array(larg * alt);
  for (let i = 0; i < cinza.length; i++) cinza[i] = Math.log(16 + px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11);
  const forca = new Float32Array(larg * alt);
  const vale = new Uint8Array(larg * alt);
  for (let y = 1; y < alt - 1; y++) for (let x = 1; x < larg - 1; x++) {
    const i = y * larg + x;
    let ok = 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!px[(i + dy * larg + dx) * 4 + 3]) ok = 0;
    vale[i] = ok;
    // Contorno muito forte (janela estourada) não pode decidir sozinho.
    if (ok) forca[i] = Math.min(0.5, Math.hypot(cinza[i + 1] - cinza[i - 1], cinza[i + larg] - cinza[i - larg]));
  }
  return { larg, alt, forca: borrar(borrar(forca, larg, alt), larg, alt), vale };
}

function borrar(f: Float32Array, larg: number, alt: number): Float32Array {
  const s = new Float32Array(f.length);
  for (let y = 1; y < alt - 1; y++) for (let x = 1; x < larg - 1; x++) {
    const i = y * larg + x;
    s[i] = (4 * f[i] + 2 * (f[i - 1] + f[i + 1] + f[i - larg] + f[i + larg]) + f[i - larg - 1] + f[i - larg + 1] + f[i + larg - 1] + f[i + larg + 1]) / 16;
  }
  return s;
}

/** Giros pequenos da câmera em torno dos eixos dela, em radianos: para a direita, para cima e tombando. */
export type Desvio = [number, number, number];

const PARES_MIN = 400;
const PASSO_FINO = 0.0004;
/** Alcance da procura ampla, quando a câmera foi empurrada para valer. */
const AMPLO = { direita: 0.4, cima: 0.2, passo: 0.04 };
/** Abaixo disto a câmera não está vendo o que o molde diz que ela veria. */
export const NOTA_BOA = 0.45;

/**
 * Quanto a câmera girou desde a calibração. `molde` é o que ela deveria ver (vista sem distorção, quadrada, com
 * tangente `meioCampo` na borda, primeira linha embaixo) e `vivo`, o que ela vê agora (primeira linha em cima).
 * A nota vai de -1 a 1. `ampla` procura longe quando perto nada casa: custa mais.
 */
export function medirDesvio(molde: Relevo, meioCampo: number, vivo: Relevo, c: CameraCalibrada, ampla = true): { desvio: Desvio; nota: number; antes: number } | null {
  const raios: number[] = [];
  const passo = 2 / molde.larg;
  for (let y = 0; y < molde.alt; y++) for (let x = 0; x < molde.larg; x++) {
    const i = y * molde.larg + x;
    if (molde.vale[i]) raios.push(((x + 0.5) * passo - 1) * meioCampo, ((y + 0.5) * passo - 1) * meioCampo, molde.forca[i]);
  }
  const limite = c.distorcao < 0 ? -1 / (3 * c.distorcao) : Infinity;
  const [fx, fy] = [(c.foco / 1280) * vivo.larg, (c.foco / 720) * vivo.alt];
  const nota = ([a, b, t]: Desvio, salto = 1): number => {
    let [n, sm, sv, mm, vv, mv] = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < raios.length; k += 3 * salto) {
      const [x0, y0] = [raios[k], raios[k + 1]];
      // O mesmo ponto visto por uma câmera girada de (a, b, t).
      const z = 1 + a * x0 + b * y0;
      if (z < 0.2) continue;
      const x = (x0 - a - t * y0) / z;
      const y = (y0 - b + t * x0) / z;
      const r2 = x * x + y * y;
      if (r2 > limite) continue;
      const l = 1 + c.distorcao * r2;
      const px = vivo.larg / 2 + fx * x * l - 0.5;
      const py = vivo.alt / 2 - fy * y * l - 0.5;
      const [ix, iy] = [Math.floor(px), Math.floor(py)];
      if (ix < 1 || iy < 1 || ix >= vivo.larg - 2 || iy >= vivo.alt - 2) continue;
      const i = iy * vivo.larg + ix;
      if (!vivo.vale[i]) continue;
      const [u, w] = [px - ix, py - iy];
      const v = (vivo.forca[i] * (1 - u) + vivo.forca[i + 1] * u) * (1 - w) + (vivo.forca[i + vivo.larg] * (1 - u) + vivo.forca[i + vivo.larg + 1] * u) * w;
      const m = raios[k + 2];
      n++;
      sm += m;
      sv += v;
      mm += m * m;
      vv += v * v;
      mv += m * v;
    }
    if (n < PARES_MIN / salto) return -1;
    const d = (mm - (sm * sm) / n) * (vv - (sv * sv) / n);
    return d > 1e-9 ? (mv - (sm * sv) / n) / Math.sqrt(d) : -1;
  };

  const afinar = (de: Desvio, passo0: number, fim = PASSO_FINO, salto = 1): { desvio: Desvio; nota: number } => {
    let melhor = { desvio: de, nota: nota(de, salto) };
    for (let p = passo0; p >= fim; p /= 2) {
      for (let volta = 0, andou = true; andou && volta < 12; volta++) {
        andou = false;
        for (let e = 0; e < 3; e++) for (const s of [-p, p]) {
          const d: Desvio = [...melhor.desvio];
          d[e] += s;
          const v = nota(d, salto);
          if (v > melhor.nota) [melhor, andou] = [{ desvio: d, nota: v }, true];
        }
      }
    }
    return melhor;
  };

  const antes = nota([0, 0, 0]);
  let r = afinar([0, 0, 0], 0.016);
  if (ampla && r.nota < NOTA_BOA) {
    const chutes: { d: Desvio; n: number }[] = [];
    for (let a = -AMPLO.direita; a <= AMPLO.direita + 1e-6; a += AMPLO.passo) for (let b = -AMPLO.cima; b <= AMPLO.cima + 1e-6; b += AMPLO.passo) chutes.push({ d: [a, b, 0], n: nota([a, b, 0], 3) });
    chutes.sort((x, y) => y.n - x.n);
    const perto = chutes.slice(0, 6).map(({ d }) => afinar(d, 0.02, 0.005, 3)).sort((x, y) => y.nota - x.nota)[0];
    const t = afinar(perto.desvio, 0.004);
    if (t.nota > r.nota) r = t;
  }
  return r.nota > -1 ? { ...r, antes } : null;
}

/** A câmera calibrada depois de girar `desvio`. */
export const girar = (c: CameraCalibrada, desvio: Desvio): CameraCalibrada => mover(c, desvio, [0, 0, 0]);

/** Gira e desloca a câmera. `passo` em metros nos eixos dela: para a direita, para cima e para a frente. */
export function mover(c: CameraCalibrada, [a, b, t]: Desvio, passo: Ponto): CameraCalibrada {
  const o = baseDaCamera(c);
  const soma = (p: Ponto, q: Ponto, k: number, r: Ponto, l: number) => [0, 1, 2].map((i) => p[i] + q[i] * k + r[i] * l) as Ponto;
  const unidade = (v: Ponto) => v.map((x) => x / Math.hypot(...v)) as Ponto;
  const frente = unidade(soma(o.frente, o.direita, a, o.cima, b));
  const cima = soma(o.cima, o.frente, -b, o.direita, t);
  const direita = unidade(cruz(frente, cima));
  const giro = Math.atan2(frente[2], frente[0]);
  const plana: Ponto = [-Math.sin(giro), 0, Math.cos(giro)];
  const alto = cruz(plana, frente);
  const em = (p: Ponto) => direita[0] * p[0] + direita[1] * p[1] + direita[2] * p[2];
  const posicao = soma(soma(c.posicao, o.direita, passo[0], o.cima, passo[1]), o.frente, passo[2], o.frente, 0);
  return { ...c, posicao, giro, inclinacao: Math.asin(Math.max(-1, Math.min(1, frente[1]))), rolagem: Math.atan2(em(alto), em(plana)) };
}

/** Nota de quem não vê nada do que o molde diz. Entre ela e a NOTA_BOA, a dúvida é do cenário mudado, não da câmera. */
const NOTA_RUIM = 0.3;
const DUVIDAS = 3;
const MELHOR_QUE_AQUI = 0.12;
/** Quando o lugar da calibração casa bem, basta ganhar por pouco. */
const MELHOR_CASANDO_BEM = 0.04;

/**
 * Sabe se dá para acreditar no lugar da câmera. Quem segue a câmera imagem a imagem pode se perder (alguém a leva na
 * mão, tapa a lente): sem casar com o molde por várias conferências, a imagem dela não é projetada.
 */
export class Confianca {
  private ruins = 0;

  get perdida(): boolean {
    return this.ruins >= DUVIDAS;
  }

  ler(nota: number): void {
    this.ruins = nota < NOTA_RUIM ? this.ruins + 1 : 0;
  }

  /** O lugar em que ela foi calibrada explica a imagem bem melhor do que o de agora? */
  volta(daqui: number, daCasa: number): boolean {
    const sim = daCasa >= NOTA_RUIM && daCasa >= daqui + (daCasa >= NOTA_BOA ? MELHOR_CASANDO_BEM : MELHOR_QUE_AQUI);
    if (sim) this.ruins = 0;
    return sim;
  }
}

const SEGUIDAS = 3;
const PARECIDO_RAD = 0.006;
/** Menos que isto não se nota: mexer só faria a imagem tremer. */
const MINIMO_RAD = 0.0025;
const GANHO_MIN = 0.02;

/** Só acredita no desvio que se repete: alguém passando na frente não tira a câmera do lugar. */
export class Alinhador {
  private antes: Desvio | null = null;
  private vezes = 0;

  /** Devolve o giro a aplicar, ou null se a câmera está no lugar ou ainda não há certeza. */
  conferir(m: { desvio: Desvio; nota: number; antes: number } | null): Desvio | null {
    if (!m || m.nota < NOTA_BOA || m.nota - m.antes < GANHO_MIN || Math.hypot(...m.desvio) < MINIMO_RAD) {
      this.antes = null;
      this.vezes = 0;
      return null;
    }
    const igual = this.antes && Math.hypot(...m.desvio.map((v, i) => v - this.antes![i])) < PARECIDO_RAD;
    this.vezes = igual ? this.vezes + 1 : 1;
    this.antes = m.desvio;
    if (this.vezes < SEGUIDAS) return null;
    this.antes = null;
    this.vezes = 0;
    return m.desvio;
  }
}
