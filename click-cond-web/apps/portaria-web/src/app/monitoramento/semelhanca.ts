import { Desvio, girar } from './alinhamento';
import { CameraCalibrada } from './cena';
import { MEIO_CAMPO } from './luz';

/** Desenha o local como a câmera o veria: vista quadrada, sem distorção, `MEIO_CAMPO` na borda, RGBA, 1ª linha embaixo. */
export type VerMolde = (c: CameraCalibrada, lado: number) => Uint8Array;

/** Imagem da câmera em RGBA, primeira linha em cima. Alfa 0 = não olhar (há uma pessoa ali). */
export interface ImagemDaCamera {
  px: Uint8Array | Uint8ClampedArray;
  larg: number;
  alt: number;
}

/** Tamanho em que a imagem é comparada. */
const L = 96;
const A = 54;
const LADO_VISTA = 128;
const MARGEM = 2;
/** Fração da imagem que precisa estar livre de gente para valer a comparação. */
const LIVRE_MIN = 0.35;
/** Variação mínima da claridade (em escala de log) para haver o que comparar: no escuro ou com a lente tampada, não há. */
const CONTRASTE_MIN = 0.06;
/** Peso de cada pista. A direção dos contornos é a que menos muda com a luz; a claridade e a cor desempatam. */
const PESO = { contorno: 0.6, claro: 0.2, cor: 0.2 };

/**
 * Quanto a imagem combina com o que a câmera veria naquele lugar, de -1 a 1, e a direção que combina melhor (procura
 * giros pequenos, com os `passos` dados em radianos). null = não dá para dizer: gente demais na frente, luz apagada ou lente tampada.
 */
export function compararComMolde(imagem: ImagemDaCamera, c: CameraCalibrada, ver: VerMolde, passos: number[] = []): { camera: CameraCalibrada; nota: number } | null {
  const viva = lidas.get(imagem) ?? pistas(reduzir(imagem), L, A);
  lidas.set(imagem, viva); // a procura compara a mesma imagem com centenas de lugares
  if (viva.vale.reduce((s, v) => s + v, 0) < L * A * LIVRE_MIN || contraste(viva) < CONTRASTE_MIN) return null;
  const { raioX, raioY } = raios(c);
  const vista = ver(c, LADO_VISTA);
  const tela = new Uint8Array(L * A * 4);
  const notaDe = ([a, b, t]: Desvio): number => {
    tela.fill(0);
    for (let i = 0; i < L * A; i++) {
      const [x, y] = [raioX[i], raioY[i]];
      // Do raio da câmera girada para a vista de antes do giro.
      const z = 1 - a * x - b * y;
      if (z < 0.2) continue;
      const px = Math.floor((((x + a + t * y) / z / MEIO_CAMPO + 1) / 2) * LADO_VISTA);
      const py = Math.floor((((y + b - t * x) / z / MEIO_CAMPO + 1) / 2) * LADO_VISTA);
      if (px < 0 || py < 0 || px >= LADO_VISTA || py >= LADO_VISTA) continue;
      const o = (py * LADO_VISTA + px) * 4;
      for (let k = 0; k < 4; k++) tela[i * 4 + k] = vista[o + k];
    }
    return combinar(viva, pistas(tela, L, A));
  };
  let [melhor, nota]: [Desvio, number] = [[0, 0, 0], notaDe([0, 0, 0])];
  for (const p of passos) for (let volta = 0, andou = true; andou && volta < 4; volta++) {
    andou = false;
    for (let e = 0; e < 3; e++) for (const s of [-p, p]) {
      const d: Desvio = [...melhor];
      d[e] += s;
      const n = notaDe(d);
      if (n > nota) [melhor, nota, andou] = [d, n, true];
    }
  }
  return { camera: girar(c, melhor), nota };
}

const lidas = new WeakMap<ImagemDaCamera, Pistas>();

const LADO_FINO = 512;
/** Lado do quadradinho em que a textura é medida, em pontos da imagem da câmera. */
const CELULA = 8;
const CELULAS_MIN = 60;

/**
 * A nota de `compararComMolde` com a da textura fina, meio a meio. Em 96 por 54 as ripas de uma janela somem e uma parede
 * lisa passa por ela; de perto, não. Medido em 27/12/2026, com 18 mil lugares errados sorteados: certo, 0,56 (terminal) e 0,80
 * (webcam); errado, até 0,35 e 0,44. Custa o desenho de uma vista grande: só para os finalistas.
 */
export function compararDePerto(imagem: ImagemDaCamera, c: CameraCalibrada, ver: VerMolde): number | null {
  const r = compararComMolde(imagem, c, ver);
  if (!r) return null;
  const { larg, alt } = imagem;
  const { raioX, raioY } = raios(c, larg, alt);
  const vista = ver(c, LADO_FINO);
  const tela = new Uint8Array(larg * alt * 4);
  for (let i = 0; i < larg * alt; i++) {
    const px = Math.floor(((raioX[i] / MEIO_CAMPO + 1) / 2) * LADO_FINO);
    const py = Math.floor(((raioY[i] / MEIO_CAMPO + 1) / 2) * LADO_FINO);
    if (px < 0 || py < 0 || px >= LADO_FINO || py >= LADO_FINO) continue;
    const o = (py * LADO_FINO + px) * 4;
    for (let k = 0; k < 4; k++) tela[i * 4 + k] = vista[o + k];
  }
  const viva = texturas.get(imagem) ?? textura(imagem.px, larg, alt);
  texturas.set(imagem, viva);
  const molde = textura(tela, larg, alt);
  const [deitado, empe] = [new Par(), new Par()];
  viva.forEach((v, i) => v && molde[i] && (deitado.soma(v[0], molde[i]![0]), empe.soma(v[1], molde[i]![1])));
  return (r.nota + (deitado.n < CELULAS_MIN ? 0 : (deitado.nota() + empe.nota()) / 2)) / 2;
}

type Textura = ([number, number] | null)[];
const texturas = new WeakMap<ImagemDaCamera, Textura>();

/** Quanto cada quadradinho varia para o lado e para baixo: a ripa e a grade aparecem mesmo alguns pontos fora do lugar. */
function textura(px: Uint8Array | Uint8ClampedArray, larg: number, alt: number): Textura {
  const luz = new Float32Array(larg * alt);
  for (let i = 0; i < luz.length; i++) luz[i] = Math.log(12 + 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]);
  const vale = (i: number) => px[i * 4 + 3] > 0;
  const saida: Textura = [];
  for (let gy = 0; gy + CELULA <= alt; gy += CELULA) for (let gx = 0; gx + CELULA <= larg; gx += CELULA) {
    let [n, lado, baixo] = [0, 0, 0];
    for (let y = Math.max(1, gy); y < Math.min(alt - 1, gy + CELULA); y++) for (let x = Math.max(1, gx); x < Math.min(larg - 1, gx + CELULA); x++) {
      const i = y * larg + x;
      if (!vale(i) || !vale(i - 1) || !vale(i + 1) || !vale(i - larg) || !vale(i + larg)) continue;
      n++;
      lado += Math.min(0.5, Math.abs(luz[i + 1] - luz[i - 1]));
      baixo += Math.min(0.5, Math.abs(luz[i + larg] - luz[i - larg]));
    }
    saida.push(n > (CELULA * CELULA) / 2 ? [Math.log(0.01 + lado / n), Math.log(0.01 + baixo / n)] : null);
  }
  return saida;
}

function contraste({ claro, vale }: Pistas): number {
  let [n, s, ss] = [0, 0, 0];
  claro.forEach((v, i) => vale[i] && (n++, (s += v), (ss += v * v)));
  return Math.sqrt(Math.max(0, ss / n - (s / n) ** 2));
}

const lentes = new Map<string, { raioX: Float32Array; raioY: Float32Array }>();

/** Direção (direita, cima) de cada ponto da imagem, já sem a distorção da lente. */
function raios(c: CameraCalibrada, larg = L, alt = A): { raioX: Float32Array; raioY: Float32Array } {
  const lente = `${c.foco} ${c.distorcao} ${c.alto} ${larg}`;
  const pronto = lentes.get(lente);
  if (pronto) return pronto;
  const [raioX, raioY] = [new Float32Array(larg * alt), new Float32Array(larg * alt)];
  for (let y = 0; y < alt; y++) for (let x = 0; x < larg; x++) {
    const [u, v] = [(((x + 0.5) / larg) * 1280 - 640) / c.foco, ((0.5 - (y + 0.5) / alt) * (c.alto ?? 720)) / c.foco];
    let [p, q] = [u, v];
    for (let k = 0; k < 10; k++) {
      const l = Math.max(0.3, 1 + c.distorcao * (p * p + q * q));
      [p, q] = [u / l, v / l];
    }
    raioX[y * larg + x] = p;
    raioY[y * larg + x] = q;
  }
  const r = { raioX, raioY };
  if (lentes.size > 8) lentes.clear();
  lentes.set(lente, r);
  return r;
}

/** Pistas de uma imagem. Contorno em ângulo dobrado: a mesma quina vale igual, seja clara no escuro ou o contrário. */
interface Pistas {
  c2: Float32Array;
  s2: Float32Array;
  claro: Float32Array;
  ra: Float32Array;
  az: Float32Array;
  vale: Uint8Array;
}

/** Correlação de duas séries. */
class Par {
  n = 0;
  private a = 0;
  private b = 0;
  private aa = 0;
  private bb = 0;
  private ab = 0;

  soma(x: number, y: number): void {
    this.n++;
    this.a += x;
    this.b += y;
    this.aa += x * x;
    this.bb += y * y;
    this.ab += x * y;
  }

  nota(): number {
    const d = (this.aa - (this.a * this.a) / this.n) * (this.bb - (this.b * this.b) / this.n);
    return d > 1e-9 ? (this.ab - (this.a * this.b) / this.n) / Math.sqrt(d) : 0;
  }
}

function combinar(a: Pistas, b: Pistas): number {
  const [claro, ra, az] = [new Par(), new Par(), new Par()];
  let [junto, aa, bb, uteis] = [0, 0, 0, 0];
  for (let i = 0; i < a.vale.length; i++) {
    if (!a.vale[i]) continue;
    uteis++;
    if (!b.vale[i]) continue;
    junto += a.c2[i] * b.c2[i] + a.s2[i] * b.s2[i];
    aa += a.c2[i] ** 2 + a.s2[i] ** 2;
    bb += b.c2[i] ** 2 + b.s2[i] ** 2;
    claro.soma(a.claro[i], b.claro[i]);
    ra.soma(a.ra[i], b.ra[i]);
    az.soma(a.az[i], b.az[i]);
  }
  if (claro.n < uteis * 0.6) return -1;
  return (PESO.contorno * junto) / Math.sqrt(aa * bb + 1e-12) + PESO.claro * claro.nota() + (PESO.cor * (ra.nota() + az.nota())) / 2;
}

function pistas(px: Uint8Array, larg: number, alt: number): Pistas {
  const n = larg * alt;
  const novo = () => new Float32Array(n);
  const [luz, ra, az, c2, s2] = [novo(), novo(), novo(), novo(), novo()];
  const vale = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]].map((v) => Math.log(12 + v));
    luz[i] = 0.3 * r + 0.59 * g + 0.11 * b;
    ra[i] = r - g;
    az[i] = b - g;
  }
  for (let y = MARGEM; y < alt - MARGEM; y++) for (let x = MARGEM; x < larg - MARGEM; x++) {
    const i = y * larg + x;
    let ok = 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!px[(i + dy * larg + dx) * 4 + 3]) ok = 0;
    vale[i] = ok;
    if (!ok) continue;
    const [gx, gy] = [luz[i + 1] - luz[i - 1], luz[i + larg] - luz[i - larg]];
    const g = Math.hypot(gx, gy);
    const corta = Math.min(0.5, g); // contorno muito forte (janela estourada) não pode decidir sozinho
    if (g > 1e-6) {
      c2[i] = (corta * (gx * gx - gy * gy)) / (g * g);
      s2[i] = (corta * 2 * gx * gy) / (g * g);
    }
  }
  const b2 = (f: Float32Array) => borrar(borrar(f, larg, alt), larg, alt);
  return { c2: b2(c2), s2: b2(s2), claro: b2(luz), ra: b2(ra), az: b2(az), vale };
}

function borrar(f: Float32Array, larg: number, alt: number): Float32Array {
  const s = Float32Array.from(f);
  for (let y = 1; y < alt - 1; y++) for (let x = 1; x < larg - 1; x++) {
    const i = y * larg + x;
    s[i] = (4 * f[i] + 2 * (f[i - 1] + f[i + 1] + f[i - larg] + f[i + larg]) + f[i - larg - 1] + f[i - larg + 1] + f[i + larg - 1] + f[i + larg + 1]) / 16;
  }
  return s;
}

function reduzir({ px, larg, alt }: ImagemDaCamera): Uint8Array {
  const s = new Uint8Array(L * A * 4);
  for (let y = 0; y < A; y++) for (let x = 0; x < L; x++) {
    const [x0, y0] = [Math.floor((x * larg) / L), Math.floor((y * alt) / A)];
    const [x1, y1] = [Math.max(x0 + 1, Math.floor(((x + 1) * larg) / L)), Math.max(y0 + 1, Math.floor(((y + 1) * alt) / A))];
    const c = [0, 0, 0];
    let vale = 255;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
      const o = (j * larg + i) * 4;
      if (!px[o + 3]) vale = 0;
      for (let k = 0; k < 3; k++) c[k] += px[o + k];
    }
    const n = (x1 - x0) * (y1 - y0);
    s.set([c[0] / n, c[1] / n, c[2] / n, vale], (y * L + x) * 4);
  }
  return s;
}
