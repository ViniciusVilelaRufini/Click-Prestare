/** Algo diferente do normal num pedaço da vista de uma câmera. */
export interface Mudanca {
  camera: string;
  /** Quando deixou de ser como era. */
  desde: number;
  /** Posições na grade de `GRADE` por `GRADE`, linha a linha a partir da primeira da vista. */
  celulas: number[];
  /** De 0 a 1, na mesma ordem da vista (x para a direita, y a partir da primeira linha). */
  centro: { x: number; y: number };
}

/** O que se guarda de um dia para o outro: só números por célula, nenhuma imagem. null = célula nunca vista. */
export interface MemoriaDeMudancas {
  v: 1;
  molde: string;
  cameras: Record<string, ([media: number[], variacao: number[]] | null)[]>;
}

export const GRADE = 16;
const N = GRADE * GRADE;
/** Medidas por célula: duas de cor e três de contorno (direção em ângulo dobrado, 2, e força). A claridade fica de fora: é o que a sombra muda. */
const F = 5;
/** Leituras (uma por segundo) para conhecer uma célula antes de acusar. */
const APRENDE = 30;
/** Peso de cada leitura no normal depois de aprendido: acompanha o sol ao longo do dia. */
const RITMO = 0.01;
/** Quanto uma saída que se desfaz sozinha alarga o normal da célula. */
const COSTUME = 0.05;
/** Afastamento do normal, em variações, para sair dele e para voltar. */
const SAI = 5;
const VOLTA = 3;
/** Por menos que a célula varie, a variação não fica abaixo disto. */
const PISO = [0.02, 0.02, 0.01, 0.01, 0.01];
const TETO = 0.3;
export const CONFIRMA_MS = 10_000;
/** Sem ninguém tratar, o que mudou passa a ser o normal. */
export const VIRA_NORMAL_MS = 20 * 60_000;
/** Mais que isto da vista mudando junto é luz ou câmera, não objeto. */
const GERAL = 0.4;
const GERAL_MS = 60_000;
/** Uma célula só pode ser engano. */
const CELULAS_MIN = 2;
/** Contorno mais fraco que isto é ruído ou borda de sombra. */
const CONTORNO = 0.15;
const ESCALA = 1e4;

class Local {
  readonly media = new Float32Array(N * F);
  readonly variancia = new Float32Array(N * F);
  /** Como a célula está enquanto fora do normal. */
  readonly nova = new Float32Array(N * F);
  readonly novaVariancia = new Float32Array(N * F);
  readonly leituras = new Uint32Array(N);
  /** Pontos à vista quando não há ninguém na frente. */
  readonly inteira = new Uint8Array(N);
  /** Tempo fora do normal, sem contar o de gente na frente. */
  readonly fora = new Float64Array(N);
  readonly desde = new Float64Array(N);
  geralDesde: number | null = null;
  ultima: number | null = null;
}

interface Medidas {
  f: Float32Array;
  pontos: Uint8Array;
}

/** Percebe o que mudou em cada câmera, contra o normal que ela mesma aprendeu. Quem chama guarda a memória, uma por condomínio. */
export class Mudancas {
  private readonly locais = new Map<string, Local>();
  /** O molde é o mesmo por muitas leituras. */
  private readonly moldes = new WeakMap<Uint8Array, Medidas>();

  /** `memoria`: o que `exportar` devolveu. De outro molde, ou estragada, começa do zero. */
  constructor(private readonly versaoDoMolde: string, memoria?: unknown) {
    const m = memoria as Partial<MemoriaDeMudancas> | null | undefined;
    if (m?.v !== 1 || m.molde !== versaoDoMolde || !m.cameras || typeof m.cameras !== 'object') return;
    for (const [camera, celulas] of Object.entries(m.cameras)) {
      const l = importar(celulas);
      if (l) this.locais.set(camera, l);
    }
  }

  /** Uma leitura: `vista` é o que a câmera vê e `molde`, o esperado. Quadradas, do mesmo tamanho, RGBA; alfa 0 = não olhar. */
  ler(camera: string, vista: Uint8Array, molde: Uint8Array, agora: number): Mudanca[] {
    const l = this.locais.get(camera) ?? new Local();
    this.locais.set(camera, l);
    let esperado = this.moldes.get(molde);
    if (!esperado) this.moldes.set(molde, (esperado = medir(molde, [1, 1, 1])));
    const { f, pontos } = medir(vista, ganho(vista, molde));
    for (let i = 0; i < f.length; i++) f[i] -= esperado.f[i];
    const minimo = vista.length / 4 / N / 2;
    const livres: number[] = [];
    for (let c = 0; c < N; c++) {
      l.inteira[c] = Math.max(l.inteira[c], pontos[c]);
      if (pontos[c] >= minimo && pontos[c] >= l.inteira[c] * 0.9) livres.push(c);
    }
    tirarCorGeral(f, livres);
    const passou = l.ultima === null ? 0 : Math.max(0, Math.min(3_000, agora - l.ultima));
    l.ultima = agora;

    const longe = new Float32Array(N);
    const [conhecidas, fora] = [livres.filter((c) => l.leituras[c] >= APRENDE), new Set<number>()];
    for (const c of conhecidas) if ((longe[c] = afastamento(l, f, c)) > (l.fora[c] ? VOLTA : SAI)) fora.add(c);
    if (fora.size > conhecidas.length * GERAL) {
      l.geralDesde ??= agora;
      if (agora - l.geralDesde < GERAL_MS) return this.lista(camera, l);
      this.recomecar(camera); // a luz é outra, e vai ficar: aprende de novo
      return [];
    }
    l.geralDesde = null;

    for (const c of livres) {
      if (!fora.has(c)) {
        if (l.fora[c]) voltou(l, c);
        aprender(l, f, c);
        continue;
      }
      const saiuAgora = !l.fora[c];
      if (saiuAgora) l.desde[c] = agora;
      l.fora[c] += saiuAgora ? 1 : passou; // 1 ms: marca que saiu
      for (let i = c * F; i < c * F + F; i++) {
        const d = saiuAgora ? 0 : f[i] - l.nova[i];
        l.nova[i] = saiuAgora ? f[i] : l.nova[i] + d * 0.1;
        l.novaVariancia[i] = saiuAgora ? 0 : l.novaVariancia[i] + (d * d - l.novaVariancia[i]) * 0.02;
      }
    }
    const lista = this.lista(camera, l);
    const velhas = lista.filter((m) => agora - m.desde >= VIRA_NORMAL_MS);
    velhas.forEach((m) => this.tratar(m));
    return lista.filter((m) => !velhas.includes(m));
  }

  /** Alguém viu, ou o 3D já foi corrigido: como está agora é o normal. */
  tratar(m: Mudanca): void {
    const l = this.locais.get(m.camera);
    if (!l) return;
    for (const c of m.celulas) {
      if (!l.fora[c]) continue;
      for (let i = c * F; i < c * F + F; i++) {
        l.media[i] = l.nova[i];
        l.variancia[i] = Math.max(l.variancia[i], l.novaVariancia[i]);
      }
      l.fora[c] = 0;
    }
  }

  /** A câmera mudou de lugar: nada do que ela sabia vale. */
  recomecar(camera: string): void {
    this.locais.delete(camera);
  }

  exportar(): MemoriaDeMudancas {
    const cameras: MemoriaDeMudancas['cameras'] = {};
    const inteiros = (v: Float32Array, c: number, de: (x: number) => number) => Array.from(v.subarray(c * F, c * F + F), (x) => Math.round(de(x) * ESCALA));
    for (const [camera, l] of this.locais)
      cameras[camera] = Array.from({ length: N }, (_, c) => (l.leituras[c] < APRENDE ? null : [inteiros(l.media, c, (x) => x), inteiros(l.variancia, c, Math.sqrt)]));
    return { v: 1, molde: this.versaoDoMolde, cameras };
  }

  /** Junta as células vizinhas confirmadas. */
  private lista(camera: string, l: Local): Mudanca[] {
    const faltam = new Set<number>();
    for (let c = 0; c < N; c++) if (l.fora[c] >= CONFIRMA_MS) faltam.add(c);
    const r: Mudanca[] = [];
    for (const primeira of faltam) {
      const celulas = [primeira];
      faltam.delete(primeira);
      for (const c of celulas) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const [x, y] = [(c % GRADE) + dx, Math.floor(c / GRADE) + dy];
        if (x >= 0 && x < GRADE && y >= 0 && y < GRADE && faltam.delete(y * GRADE + x)) celulas.push(y * GRADE + x);
      }
      if (celulas.length < CELULAS_MIN) continue;
      const media = (v: (c: number) => number) => (celulas.reduce((s, c) => s + v(c), 0) / celulas.length + 0.5) / GRADE;
      r.push({ camera, desde: Math.min(...celulas.map((c) => l.desde[c])), celulas, centro: { x: media((c) => c % GRADE), y: media((c) => Math.floor(c / GRADE)) } });
    }
    return r;
  }
}

function afastamento(l: Local, f: Float32Array, c: number): number {
  let s = 0;
  for (let k = 0; k < F; k++) {
    const i = c * F + k;
    s += (f[i] - l.media[i]) ** 2 / Math.max(PISO[k] ** 2, l.variancia[i]);
  }
  return Math.sqrt(s);
}

function aprender(l: Local, f: Float32Array, c: number): void {
  const peso = Math.max(RITMO, 1 / ++l.leituras[c]);
  for (let i = c * F; i < c * F + F; i++) {
    const d = f[i] - l.media[i];
    l.media[i] += d * peso;
    l.variancia[i] += (d * (f[i] - l.media[i]) - l.variancia[i]) * peso;
  }
}

/** Saiu e voltou sozinha (tela ligada, cortina, árvore na janela): isso também é o normal dela, e pesa um pouco mais a cada vez. */
function voltou(l: Local, c: number): void {
  l.fora[c] = 0;
  for (let i = c * F; i < c * F + F; i++) l.variancia[i] = Math.min(TETO ** 2, l.variancia[i] + (l.nova[i] - l.media[i]) ** 2 * COSTUME);
}

/** A cor da luz muda a vista toda: tira de cada célula o que é comum a todas. */
function tirarCorGeral(f: Float32Array, livres: number[]): void {
  if (!livres.length) return;
  for (const k of [0, 1]) {
    const meio = livres.map((c) => f[c * F + k]).sort((a, b) => a - b)[livres.length >> 1];
    for (const c of livres) f[c * F + k] -= meio;
  }
}

/** A célula de cada ponto, por tamanho de vista. */
const celulas = new Map<number, Uint8Array>();
function celulaDosPontos(lado: number): Uint8Array {
  const em = (v: number) => Math.floor((v * GRADE) / lado);
  const r = celulas.get(lado) ?? Uint8Array.from({ length: lado * lado }, (_, i) => em(Math.floor(i / lado)) * GRADE + em(i % lado));
  celulas.set(lado, r);
  return r;
}

/** Quanto a câmera está mais clara que o molde, em cada cor: a mediana das células, para um objeto não decidir. */
function ganho(vista: Uint8Array, molde: Uint8Array): number[] {
  const [v, m] = [new Float64Array(N * 3), new Float64Array(N * 3)];
  const celula = celulaDosPontos(Math.sqrt(vista.length / 4));
  for (let i = 0; i < celula.length; i++) {
    const [o, c] = [i * 4, celula[i] * 3];
    if (!vista[o + 3] || !molde[o + 3]) continue;
    for (let k = 0; k < 3; k++) {
      v[c + k] += vista[o + k];
      m[c + k] += molde[o + k];
    }
  }
  return [0, 1, 2].map((k) => {
    const razoes: number[] = [];
    for (let c = k; c < N * 3; c += 3) if (m[c] && v[c]) razoes.push(v[c] / m[c]);
    return razoes.length ? Math.min(3, Math.max(0.25, razoes.sort((a, b) => a - b)[razoes.length >> 1])) : 1;
  });
}

/** Médias de cor e de contorno em cada célula. Em logaritmo e com a claridade descontada: a luz geral não muda nada. */
function medir(px: Uint8Array, claro: number[]): Medidas {
  const LOG = claro.map((g) => Float32Array.from({ length: 256 }, (_, v) => Math.log(12 + v / g)));
  const lado = Math.sqrt(px.length / 4);
  const n = lado * lado;
  const luz = new Float32Array(n);
  const [f, pontos, bordas] = [new Float32Array(N * F), new Uint8Array(N), new Uint16Array(N)];
  const celula = celulaDosPontos(lado);
  for (let i = 0; i < n; i++) {
    if (!px[i * 4 + 3]) continue;
    const [r, g, b] = [LOG[0][px[i * 4]], LOG[1][px[i * 4 + 1]], LOG[2][px[i * 4 + 2]]];
    luz[i] = 0.3 * r + 0.59 * g + 0.11 * b; // nunca 0: serve também de "tem imagem"
    const c = celula[i];
    pontos[c]++;
    f[c * F] += r - g;
    f[c * F + 1] += b - g;
  }
  for (let y = 1; y < lado - 1; y++) for (let x = 1; x < lado - 1; x++) {
    const i = y * lado + x;
    const [ae, a, ad] = [luz[i - lado - 1], luz[i - lado], luz[i - lado + 1]];
    const [be, b, bd] = [luz[i + lado - 1], luz[i + lado], luz[i + lado + 1]];
    const [e, d] = [luz[i - 1], luz[i + 1]];
    if (!luz[i] || !ae || !a || !ad || !e || !d || !be || !b || !bd) continue;
    const c = celula[i];
    bordas[c]++;
    // Com os vizinhos: com pouca luz o ruído de um ponto só pareceria contorno.
    const [gx, gy] = [(ad + 2 * d + bd - ae - 2 * e - be) / 4, (be + 2 * b + bd - ae - 2 * a - ad) / 4];
    if (gx * gx + gy * gy <= CONTORNO * CONTORNO) continue;
    const g = Math.sqrt(gx * gx + gy * gy);
    const forca = Math.min(0.5, g) - CONTORNO;
    f[c * F + 2] += (forca * (gx * gx - gy * gy)) / (g * g);
    f[c * F + 3] += (forca * 2 * gx * gy) / (g * g);
    f[c * F + 4] += forca;
  }
  for (let c = 0; c < N; c++) for (let k = 0; k < F; k++) f[c * F + k] /= Math.max(1, k < 2 ? pontos[c] : bordas[c]);
  return { f, pontos };
}

function importar(celulas: unknown): Local | null {
  if (!Array.isArray(celulas) || celulas.length !== N) return null;
  const numeros = (v: unknown) => Array.isArray(v) && v.length === F && v.every((x) => typeof x === 'number' && Math.abs(x) < 10 * ESCALA);
  const l = new Local();
  for (const [c, par] of celulas.entries()) {
    if (par === null) continue;
    if (!Array.isArray(par) || par.length !== 2 || !par.every(numeros)) return null;
    for (let k = 0; k < F; k++) {
      l.media[c * F + k] = par[0][k] / ESCALA;
      l.variancia[c * F + k] = (par[1][k] / ESCALA) ** 2;
    }
    l.leituras[c] = Math.ceil(1 / RITMO);
  }
  return l;
}
