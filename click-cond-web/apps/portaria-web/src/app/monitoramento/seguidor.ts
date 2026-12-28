import { Desvio, mover } from './alinhamento';
import { CameraCalibrada, Ponto, baseDaCamera } from './cena';

/** Imagem da câmera em RGBA no tamanho abaixo, primeira linha em cima. Alfa 0 = não olhar (há uma pessoa ali). */
export type Amostra = Uint8Array | Uint8ClampedArray;
export const LARG_SEGUE = 160;
export const ALT_SEGUE = 96;

export type Passo = { situacao: 'parada' } | { situacao: 'mexeu'; camera: CameraCalibrada } | { situacao: 'perdida' };

/** A imagem sem a claridade geral: só o desenho, que não muda quando a câmera se ajusta à luz. */
interface Nivel {
  larg: number;
  alt: number;
  v: Float32Array;
  gx: Float32Array;
  gy: Float32Array;
  vale: Uint8Array;
}
/** Pontos com contorno, já postos na cena: `p` guarda x, y, z e o valor de cada um. */
interface Pontos {
  p: Float64Array;
  sigma: number;
}

const NIVEIS = 3;
const CASA = 8;
const POR_CASA = 6;
const SEM_FUNDO_M = 3;
/** Fração do cenário que precisa casar para acreditar na posição. */
const CASA_BEM = 0.42;
/**
 * Só anda se a posição nova casar melhor que a atual (ruído não faz tremer) e se, dos pontos que mudaram de nota, quase
 * todos melhoraram: câmera girando leva o cenário inteiro; pessoa andando leva só o pedaço dela e estraga o resto.
 */
const MELHORA = 0.03;
const MAIORIA = 5;
/** Quando a posição atual já não explica a imagem e a nova explica bem, não é uma pessoa passando: basta a maioria simples. */
const MAIORIA_TRANCO = 1.5;
const CASA_CERTO = 0.55;
const MINIMO_RAD = 0.0012;
const MINIMO_M = 0.004;
/** O quanto a câmera pode se afastar da imagem de base antes de pedir outra. */
const LONGE = { rad: 0.1, m: 0.05, visivel: 0.75 };
/** Com poucos pontos na linha, não dá para saber se é faixa. */
const FAIXA_POUCOS = 4;
const PROCURA = { direita: 0.36, cima: 0.21, passo: 0.03 };

/**
 * Descobre, a cada imagem, para onde a câmera foi: compara com uma imagem de base dela mesma, cujos pontos têm lugar
 * conhecido na cena. Quem se mexe na frente é minoria que não combina com o resto e perde o voto. O erro que se acumula
 * é tirado pelo `Alinhador`, que compara com o molde.
 */
export class SeguidorDeCamera {
  private base: Pontos[] | null = null;
  private daBase: CameraCalibrada | null = null;
  private atual: CameraCalibrada | null = null;
  private longe = false;

  /** Hora de chamar `fixar` com a imagem de agora: a base já mostra pouco do que a câmera vê. */
  get pedeNovaBase(): boolean {
    return this.longe;
  }

  esquecer(): void {
    this.base = null;
  }

  /** `fundo` diz a que distância (para a frente da câmera) está o que ela vê na direção (direita, cima). 0 = não sabe. */
  fixar(px: Amostra, camera: CameraCalibrada, fundo: (direita: number, cima: number) => number): void {
    this.base = piramide(px).map((n) => escolher(n, camera, fundo));
    this.daBase = this.atual = camera;
    this.longe = false;
  }

  seguir(px: Amostra): Passo {
    if (!this.base || !this.atual || !this.daBase) return { situacao: 'perdida' };
    const agora = piramide(px);
    const [fino] = agora;
    const antes = casa(this.base[0], fino, this.atual);
    // Quase no lugar: basta afinar. Longe dele: começa pela imagem pequena, onde o salto também é pequeno.
    let achada = this.descer(agora, this.atual, antes.nota > CASA_BEM ? 1 : NIVEIS - 1);
    let depois = casa(this.base[0], fino, achada);
    if (Math.max(antes.nota, depois.nota) < CASA_BEM) {
      for (const chute of this.procurar(agora[NIVEIS - 1], this.atual)) {
        const c = this.descer(agora, chute, NIVEIS - 1);
        const n = casa(this.base[0], fino, c);
        if (n.nota > depois.nota) [achada, depois] = [c, n];
        if (depois.nota > CASA_BEM + 0.15) break;
      }
    }
    if (Math.max(antes.nota, depois.nota) < CASA_BEM) return { situacao: 'perdida' };
    const [rad, m] = distancia(achada, this.atual);
    const exige = antes.nota < CASA_BEM && depois.nota > CASA_CERTO ? MAIORIA_TRANCO : MAIORIA;
    if (depois.nota < antes.nota + MELHORA || !maioria(antes.votos, depois.votos, exige) || (rad < MINIMO_RAD && m < MINIMO_M)) return { situacao: 'parada' };
    this.atual = achada;
    const [radBase, mBase] = distancia(achada, this.daBase);
    this.longe = radBase > LONGE.rad || mBase > LONGE.m || depois.visivel < LONGE.visivel;
    return { situacao: 'mexeu', camera: achada };
  }

  private descer(agora: Nivel[], de: CameraCalibrada, nivel: number): CameraCalibrada {
    let c = de;
    for (let n = nivel; n >= 0; n--) c = afinar(this.base![n], agora[n], c, de, n === NIVEIS - 1 ? 10 : 6, n < NIVEIS - 1);
    return c;
  }

  /** Tranco grande entre duas imagens: experimenta girar para todo lado na imagem pequena. */
  private procurar(pequena: Nivel, de: CameraCalibrada): CameraCalibrada[] {
    const chutes: { c: CameraCalibrada; n: number }[] = [];
    for (let a = -PROCURA.direita; a <= PROCURA.direita + 1e-6; a += PROCURA.passo) for (let b = -PROCURA.cima; b <= PROCURA.cima + 1e-6; b += PROCURA.passo) {
      const c = mover(de, [a, b, 0], [0, 0, 0]);
      const { nota, visivel } = casa(this.base![NIVEIS - 1], pequena, c);
      if (visivel > 0.35) chutes.push({ c, n: nota });
    }
    return chutes.sort((x, y) => y.n - x.n).slice(0, 5).map((k) => k.c);
  }
}

function distancia(a: CameraCalibrada, b: CameraCalibrada): [rad: number, m: number] {
  const [p, q] = [baseDaCamera(a), baseDaCamera(b)];
  const entre = (u: Ponto, v: Ponto) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]);
  return [Math.max(entre(p.frente, q.frente), entre(p.cima, q.cima)), entre(a.posicao, b.posicao)];
}

function piramide(px: Amostra): Nivel[] {
  let [larg, alt] = [LARG_SEGUE, ALT_SEGUE];
  let cinza: Float32Array = new Float32Array(larg * alt);
  let vale: Uint8Array = new Uint8Array(larg * alt);
  for (let i = 0; i < cinza.length; i++) {
    cinza[i] = Math.log(16 + px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11);
    vale[i] = px[i * 4 + 3] ? 1 : 0;
  }
  const niveis: Nivel[] = [];
  for (let n = 0; n < NIVEIS; n++) {
    if (n) {
      const [L, A] = [larg / 2, alt / 2];
      const [c, u] = [new Float32Array(L * A), new Uint8Array(L * A)];
      for (let y = 0; y < A; y++) for (let x = 0; x < L; x++) {
        const i = y * 2 * larg + x * 2;
        c[y * L + x] = (cinza[i] + cinza[i + 1] + cinza[i + larg] + cinza[i + larg + 1]) / 4;
        u[y * L + x] = vale[i] & vale[i + 1] & vale[i + larg] & vale[i + larg + 1];
      }
      [cinza, vale, larg, alt] = [c, u, L, A];
    }
    niveis.push(desenho(cinza, vale, larg, alt));
  }
  return niveis;
}

function desenho(cinza: Float32Array, vale: Uint8Array, larg: number, alt: number): Nivel {
  const liso = media(cinza, larg, alt, 1);
  const claridade = media(cinza, larg, alt, Math.round(larg / 12));
  const v = new Float32Array(larg * alt);
  for (let i = 0; i < v.length; i++) v[i] = liso[i] - claridade[i];
  const [gx, gy] = [new Float32Array(v.length), new Float32Array(v.length)];
  for (let y = 1; y < alt - 1; y++) for (let x = 1; x < larg - 1; x++) {
    const i = y * larg + x;
    gx[i] = (v[i + 1] - v[i - 1]) / 2;
    gy[i] = (v[i + larg] - v[i - larg]) / 2;
  }
  return { larg, alt, v, gx, gy, vale };
}

/** Média numa janela quadrada, em duas passadas de soma corrida. */
function media(f: Float32Array, larg: number, alt: number, raio: number): Float32Array {
  const t = new Float32Array(f.length);
  const s = new Float32Array(f.length);
  const passar = (de: Float32Array, para: Float32Array, n: number, passo: number, linhas: number, salto: number) => {
    for (let l = 0; l < linhas; l++) {
      const o = l * salto;
      let soma = 0;
      let quantos = 0;
      for (let k = 0; k < Math.min(raio, n); k++) (soma += de[o + k * passo]), quantos++;
      for (let k = 0; k < n; k++) {
        if (k + raio < n) (soma += de[o + (k + raio) * passo]), quantos++;
        if (k - raio - 1 >= 0) (soma -= de[o + (k - raio - 1) * passo]), quantos--;
        para[o + k * passo] = soma / quantos;
      }
    }
  };
  passar(f, t, larg, 1, alt, larg);
  passar(t, s, alt, larg, larg, 1);
  return s;
}

/** Os pontos de contorno mais fortes de cada pedaço da imagem, para o quadro todo opinar. */
function escolher(n: Nivel, c: CameraCalibrada, fundo: (direita: number, cima: number) => number): Pontos {
  const b = baseDaCamera(c);
  const [fx, fy] = [(c.foco / 1280) * n.larg, (c.foco / 720) * n.alt];
  const p: number[] = [];
  const forcas: number[] = [];
  for (let cy = 0; cy < n.alt; cy += CASA) for (let cx = 0; cx < n.larg; cx += CASA) {
    const daqui: { i: number; g: number }[] = [];
    for (let y = Math.max(2, cy); y < Math.min(n.alt - 2, cy + CASA); y++) for (let x = Math.max(2, cx); x < Math.min(n.larg - 2, cx + CASA); x++) {
      const i = y * n.larg + x;
      const g = Math.hypot(n.gx[i], n.gy[i]);
      if (n.vale[i] && g > 0.008) daqui.push({ i, g });
    }
    daqui.sort((x, y) => y.g - x.g);
    // Na imagem pequena sobram poucos: usa mais de cada pedaço.
    for (const { i } of daqui.slice(0, n.larg === LARG_SEGUE ? POR_CASA : POR_CASA * 3)) {
      const [u, v] = [((i % n.larg) + 0.5 - n.larg / 2) / fx, (n.alt / 2 - Math.floor(i / n.larg) - 0.5) / fy];
      let [x, y] = [u, v];
      for (let k = 0; k < 10; k++) {
        const l = 1 + c.distorcao * (x * x + y * y);
        [x, y] = [u / l, v / l];
      }
      if (!Number.isFinite(x + y) || Math.hypot(x, y) > 3) continue;
      const z = fundo(x, y) || SEM_FUNDO_M;
      for (let e = 0; e < 3; e++) p.push(c.posicao[e] + z * (b.frente[e] + x * b.direita[e] + y * b.cima[e]));
      p.push(n.v[i]);
      forcas.push(Math.abs(n.v[i]));
    }
  }
  forcas.sort((x, y) => x - y);
  return { p: Float64Array.from(p), sigma: Math.max(0.03, 0.6 * (forcas[forcas.length >> 1] ?? 0)) };
}

/** Quanto do cenário casa com a câmera em `c` (0 a 1) e quanto dele ainda está no quadro. */
function casa(b: Pontos, n: Nivel, c: CameraCalibrada): { nota: number; visivel: number; votos: Float32Array } {
  let [soma, vistos] = [0, 0];
  const votos = new Float32Array(b.p.length / 4).fill(-1);
  percorrer(b, n, c, (r, _x, _y, _z, _gu, _gv, _l, qual) => {
    vistos++;
    const q = r / b.sigma;
    soma += votos[qual] = 1 / (1 + q * q * q * q);
  });
  const total = votos.length;
  return vistos < 60 ? { nota: 0, visivel: 0, votos } : { nota: soma / vistos, visivel: vistos / total, votos };
}

function maioria(antes: Float32Array, depois: Float32Array, exige: number): boolean {
  let [melhor, pior] = [0, 0];
  for (let i = 0; i < antes.length; i++) {
    if (antes[i] < 0 || depois[i] < 0) continue;
    if (depois[i] > antes[i] + 0.1) melhor++;
    else if (depois[i] < antes[i] - 0.1) pior++;
  }
  return melhor > exige * pior;
}

/** Faixas claras e escuras da lâmpada, que rolam na imagem: diferença que a linha inteira tem em comum não é o cenário andando. */
function semFaixas(r: Float64Array, linha: Int32Array, n: number, alt: number, sigma: number): void {
  const vizinhas = Math.max(1, Math.round(alt / 48));
  const faixa = new Float64Array(alt);
  // Começa tolerante: a faixa pode ser bem mais forte que o cenário de uma parede lisa.
  for (const folga of [8, 3, 1]) {
    const [soma, peso] = [new Float64Array(alt), new Float64Array(alt)];
    for (let k = 0; k < n; k++) {
      const q = (r[k] - faixa[linha[k]]) / (sigma * folga);
      const w = 1 / (1 + q * q) ** 2;
      soma[linha[k]] += w * r[k];
      peso[linha[k]] += w;
    }
    for (let y = 0; y < alt; y++) {
      let [s, p] = [0, FAIXA_POUCOS];
      for (let v = Math.max(0, y - vizinhas); v <= Math.min(alt - 1, y + vizinhas); v++) (s += soma[v]), (p += peso[v]);
      faixa[y] = s / p;
    }
  }
  for (let k = 0; k < n; k++) r[k] -= faixa[linha[k]];
}

type Visita = (r: number, x: number, y: number, z: number, gu: number, gv: number, l: number, qual: number) => void;

function percorrer({ p, sigma }: Pontos, n: Nivel, c: CameraCalibrada, visitar: Visita): void {
  const { frente: f, direita: d, cima: u } = baseDaCamera(c);
  const [px, py, pz] = c.posicao;
  const [fx, fy] = [(c.foco / 1280) * n.larg, (c.foco / 720) * n.alt];
  const limite = c.distorcao < 0 ? -1 / (3 * c.distorcao) : Infinity;
  const total = p.length / 4;
  const [resto, linha] = [new Float64Array(total), new Int32Array(total)];
  const vista = new Float64Array(total * 7);
  let vistos = 0;
  for (let k = 0; k < p.length; k += 4) {
    const [a, b, e] = [p[k] - px, p[k + 1] - py, p[k + 2] - pz];
    const z = a * f[0] + b * f[1] + e * f[2];
    if (z < 0.05) continue;
    const x = (a * d[0] + b * d[1] + e * d[2]) / z;
    const y = (a * u[0] + b * u[1] + e * u[2]) / z;
    const r2 = x * x + y * y;
    if (r2 > limite) continue;
    const l = 1 + c.distorcao * r2;
    const qx = n.larg / 2 + fx * x * l - 0.5;
    const qy = n.alt / 2 - fy * y * l - 0.5;
    const [ix, iy] = [Math.floor(qx), Math.floor(qy)];
    if (ix < 1 || iy < 1 || ix >= n.larg - 2 || iy >= n.alt - 2) continue;
    const i = iy * n.larg + ix;
    if (!n.vale[i]) continue;
    const [s, t] = [qx - ix, qy - iy];
    const em = (m: Float32Array) => (m[i] * (1 - s) + m[i + 1] * s) * (1 - t) + (m[i + n.larg] * (1 - s) + m[i + n.larg + 1] * s) * t;
    resto[vistos] = em(n.v) - p[k + 3];
    linha[vistos] = iy;
    vista.set([x, y, z, em(n.gx) * fx, -em(n.gy) * fy, l, k / 4], vistos++ * 7);
  }
  semFaixas(resto, linha, vistos, n.alt, sigma);
  for (let k = 0, o = 0; k < vistos; k++, o += 7) visitar(resto[k], vista[o], vista[o + 1], vista[o + 2], vista[o + 3], vista[o + 4], vista[o + 5], vista[o + 6]);
}

/** Gauss-Newton com voto: quem não combina com a maioria pesa pouco. Deslocar só vence se girar não explicar. */
function afinar(b: Pontos, n: Nivel, de: CameraCalibrada, partida: CameraCalibrada, vezes: number, desloca: boolean): CameraCalibrada {
  let c = de;
  const G = desloca ? 6 : 3;
  const j = new Float64Array(6);
  for (let volta = 0; volta < vezes; volta++) {
    const h = Array.from({ length: G }, () => new Float64Array(G + 1));
    let peso = 0;
    percorrer(b, n, c, (r, x, y, z, gu, gv, l) => {
      const q = r / b.sigma;
      const w = 1 / (1 + q * q) ** 2;
      const k = 2 * c.distorcao;
      const jx = gu * (l + k * x * x) + gv * k * x * y;
      const jy = gu * k * x * y + gv * (l + k * y * y);
      j[0] = -jx * (1 + x * x) - jy * x * y;
      j[1] = -jx * x * y - jy * (1 + y * y);
      j[2] = -jx * y + jy * x;
      j[3] = -jx / z;
      j[4] = -jy / z;
      j[5] = (jx * x + jy * y) / z;
      peso += w;
      for (let e = 0; e < G; e++) {
        for (let o = e; o < G; o++) h[e][o] += w * j[e] * j[o];
        h[e][G] -= w * j[e] * r;
      }
    });
    if (peso < 30) return c;
    const freio = peso * b.sigma * b.sigma;
    const { frente, direita, cima } = baseDaCamera(c);
    const andou = [0, 1, 2].map((e) => c.posicao[e] - partida.posicao[e]);
    const jaFoi = [direita, cima, frente].map((eixo) => andou[0] * eixo[0] + andou[1] * eixo[1] + andou[2] * eixo[2]);
    for (let e = 0; e < G; e++) {
      for (let o = 0; o < e; o++) h[e][o] = h[o][e];
      h[e][e] += e < 3 ? freio * 0.5 : freio * 8;
      if (e >= 3) h[e][G] -= freio * 8 * jaFoi[e - 3];
    }
    const s = resolver(h);
    if (!s) return c;
    const corta = (v: number, max: number) => Math.max(-max, Math.min(max, v));
    const giro = [0, 1, 2].map((e) => corta(s[e], 0.12)) as Desvio;
    const passo = (desloca ? [3, 4, 5].map((e) => corta(s[e], 0.05)) : [0, 0, 0]) as Ponto;
    c = mover(c, giro, passo);
    if (Math.hypot(...giro) < 1e-4 && Math.hypot(...passo) < 2e-4) break;
  }
  return c;
}

/** Sistema linear pequeno, por eliminação com troca de linha. A última coluna é o lado direito. */
function resolver(m: Float64Array[]): number[] | null {
  const n = m.length;
  for (let i = 0; i < n; i++) {
    let maior = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(m[k][i]) > Math.abs(m[maior][i])) maior = k;
    if (Math.abs(m[maior][i]) < 1e-12) return null;
    [m[i], m[maior]] = [m[maior], m[i]];
    for (let k = i + 1; k < n; k++) {
      const f = m[k][i] / m[i][i];
      for (let e = i; e <= n; e++) m[k][e] -= f * m[i][e];
    }
  }
  const x = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = m[i][n];
    for (let e = i + 1; e < n; e++) s -= m[i][e] * x[e];
    x[i] = s / m[i][i];
  }
  return x;
}
