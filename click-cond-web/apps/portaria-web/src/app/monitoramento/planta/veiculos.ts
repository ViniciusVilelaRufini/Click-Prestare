import { CameraCalibrada, Ponto, baseDaCamera } from '../cena';
import { Cor3 } from '../luz';
import { Retangulo } from './desenho';
import { Mancha, medirMancha } from './movimento';
import { Estado, Rumo } from './rumo';

export type Classe = 'carro' | 'moto' | 'grande';
/** Comprimento, largura e altura, em metros. A moto conta com quem está nela. */
export const TAMANHO: Record<Classe, [number, number, number]> = { carro: [4.2, 1.75, 1.48], moto: [2, 0.75, 1.62], grande: [6.5, 2.2, 2.7] };
/** Somado ao número do veículo na tela: assim ele não se mistura com o das pessoas. */
export const VEICULO = 1_000_000;
const CLASSES = Object.keys(TAMANHO) as Classe[];

export interface Veiculo {
  id: number;
  classe: Classe;
  x: number;
  z: number;
  /** Para onde aponta a frente. */
  giro: number;
  escala: number;
  /** m/s. */
  v: [number, number];
  cor: Cor3 | null;
  parado: boolean;
  /** 0 a 1: aparece e some aos poucos. */
  presenca: number;
  vistoEm: number;
}

interface Visto {
  camera: string;
  c: CameraCalibrada;
  caixa: Mancha;
  em: number;
}
interface Rastro extends Veiculo {
  /** null = algo grande que ainda não se provou veículo. */
  prova: { x: number; z: number; em: number }[] | null;
  vistos: Map<string, Visto>;
  custos: Record<Classe, number>;
  sumindo: boolean;
  /** Última vez em que o contorno serviu para medir. */
  medidoEm: number;
  rumo: Rumo | null;
  /** Imagens seguidas que contrariaram a conta. */
  recusas: number;
  /** Imagens boas seguidas em que ele estava parado. */
  paradas: number;
  /** Quantas leituras seguidas ele andou como veículo: uma só pode ser engano da imagem. */
  firme: number;
}

/** Mais estreito que isto é gente. */
const LARGO_M = 1.2;
/** Grupo de pessoas andando também é largo: veículo é o que anda mais rápido que elas ou é comprido demais para ser gente. */
const RAPIDO_MS = 2.2;
const COMPRIDO_M = 3.2;
const ANDOU_M = 1.5;
const JANELA_MS = 1_200;
/** Leituras de câmeras diferentes até este intervalo contam juntas. */
const JUNTAS_MS = 700;
/** Sem medida que sirva, segue no embalo por até este tempo. */
const EMBALO_MS = 2_000;
/** O quanto a imagem pode contrariar a conta: mais que isto, alguém passou na frente. */
const CONTRA_MAX = 4;
/** A mancha engoliu o veículo e cresceu isto: tem mais alguém nela. */
const INCHOU = 1.25;
/** Quem anda para perto da câmera também cresce na imagem. */
const INCHOU_ANDANDO = 1.8;
const ENGOLIDO_MS = 10_000;
/** A tela ficou sem desenhar (aba escondida): não se sabe quem saiu nesse tempo. */
const DORMIU_MS = 30_000;
const SUMIU_MS = 1_500;
const SOME_MS = 500;
const PARADO_MS = 0.4;
const PARADAS = 4;
/** Estacionado, ele vira paisagem para a câmera e continua no 3D por este tempo. */
const ESTACIONADO_MS = 12 * 3_600_000;

/** Pior que isto, o encaixe não explica a imagem. */
const PERDIDO_M = 3.5;
const ACHOU_MAX = 0.06;
const VOLTA = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]];

/** Beiradas do contorno, na ordem em que são medidas, e para que lado cada uma cresce. */
const LADOS = [['esq', -1], ['dir', 1], ['topo', -1], ['base', 1]] as const;

type Caixa3 = Pick<Veiculo, 'classe' | 'x' | 'z' | 'giro' | 'escala'>;

/** Pontos do contorno: o para-choque é baixo e o teto é mais curto que o carro. */
const FORMA = Object.fromEntries(
  CLASSES.map((k) => {
    const [c, l, a] = TAMANHO[k];
    const [meio, teto] = k === 'carro' ? [0.62, 0.27] : k === 'moto' ? [0.62, 0.12] : [1, 0.5];
    return [k, [-1, 1].flatMap((s) => [-1, 1].flatMap((f): Ponto[] => [[(f * c) / 2, 0, (s * l) / 2], [(f * c) / 2, a * meio, (s * l) / 2], [f * c * teto, a, s * l * (k === 'grande' ? 0.5 : 0.36)]]))];
  }),
) as Record<Classe, Ponto[]>;

const bases = new WeakMap<CameraCalibrada, ReturnType<typeof baseDaCamera>>();
/** O retângulo que o veículo ocupa no quadro da câmera; null = fora dela. */
export function caixaNaCamera(o: Caixa3, c: CameraCalibrada): Mancha | null {
  let b = bases.get(c);
  if (!b) bases.set(c, (b = baseDaCamera(c)));
  const { frente: f, direita: d, cima: u } = b;
  const [cos, sen] = [Math.cos(o.giro) * o.escala, Math.sin(o.giro) * o.escala];
  let [esq, dir, topo, base] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [px, py, pz] of FORMA[o.classe]) {
    const [x, y, z] = [o.x + px * cos - pz * sen - c.posicao[0], py * o.escala - c.posicao[1], o.z + px * sen + pz * cos - c.posicao[2]];
    const fundo = x * f[0] + y * f[1] + z * f[2];
    if (fundo < 0.3) return null;
    const [a, v] = [(x * d[0] + y * d[1] + z * d[2]) / fundo, (x * u[0] + y * u[1] + z * u[2]) / fundo];
    const k = 1 + c.distorcao * (a * a + v * v);
    const [X, Y] = [0.5 + (c.foco * a * k) / 1280, 0.5 - (c.foco * v * k) / (c.alto ?? 720)];
    [esq, dir, topo, base] = [Math.min(esq, X), Math.max(dir, X), Math.min(topo, Y), Math.max(base, Y)];
  }
  const no = (v: number) => Math.min(1, Math.max(0, v));
  const r = { esq: no(esq), dir: no(dir), topo: no(topo), base: no(base) };
  return r.dir - r.esq > 0.002 && r.base - r.topo > 0.002 ? r : null;
}

const area = (m: Mancha) => Math.max(0, m.dir - m.esq) * Math.max(0, m.base - m.topo);
/** O quanto dois retângulos são o mesmo, de 0 a 1. */
export function mesmo(a: Mancha, b: Mancha): number {
  const junto = area({ esq: Math.max(a.esq, b.esq), dir: Math.min(a.dir, b.dir), topo: Math.max(a.topo, b.topo), base: Math.min(a.base, b.base) });
  return junto / Math.max(1e-9, area(a) + area(b) - junto);
}

/** Quanto de `a` está dentro de `b`, de 0 a 1. */
function dentroDe(a: Mancha, b: Mancha): number {
  return area({ esq: Math.max(a.esq, b.esq), dir: Math.min(a.dir, b.dir), topo: Math.max(a.topo, b.topo), base: Math.min(a.base, b.base) }) / Math.max(1e-9, area(a));
}

/** O quanto a caixa não combina com o que as câmeras viram. */
function erro(o: Caixa3, v: [number, number], vistos: Visto[], agora: number): number {
  let soma = 0;
  for (const { c, caixa: m, em } of vistos) {
    // Cada câmera fotografou num instante: a caixa vai para onde o veículo estava nele.
    const t = (em - agora) / 1000;
    const p = caixaNaCamera({ ...o, x: o.x + v[0] * t, z: o.z + v[1] * t }, c);
    const lado = Math.max(0.02, Math.sqrt((m.dir - m.esq) * (m.base - m.topo) * 0.5625));
    if (!p) soma += 4;
    else soma += ((p.esq - m.esq) ** 2 + (p.dir - m.dir) ** 2 + 0.316 * ((p.topo - m.topo) ** 2 + (p.base - m.base) ** 2)) / lado ** 2;
  }
  return soma / vistos.length + ((o.escala - 1) / 0.25) ** 2 * 0.05;
}

/** Procura o lugar, a direção e o tamanho que melhor explicam o que todas as câmeras viram ao mesmo tempo. */
export function encaixarVeiculo(de: Caixa3, v: [number, number], vistos: Visto[], agora: number, folgaDoGiro: number): { caixa: Caixa3; custo: number } {
  const melhor = { ...de };
  let custo = erro(melhor, v, vistos, agora);
  const passo = { x: 1, z: 1, giro: folgaDoGiro / 2, escala: 0.08 };
  const tentar = (muda: Partial<Caixa3>) => {
    const novo = { ...melhor, ...muda };
    if (novo.escala < 0.8 || novo.escala > 1.25 || Math.abs(novo.giro - de.giro) > folgaDoGiro) return false;
    const e = erro(novo, v, vistos, agora);
    if (e >= custo) return false;
    Object.assign(melhor, novo);
    custo = e;
    return true;
  };
  for (let i = 0; i < 9; i++) {
    let melhorou = false;
    for (const k of ['x', 'z', 'giro', 'escala'] as const) for (const s of [-1, 1]) melhorou = tentar({ [k]: melhor[k] + s * passo[k] }) || melhorou;
    if (!melhorou) for (const k of ['x', 'z', 'giro', 'escala'] as const) passo[k] /= 2;
  }
  return { caixa: melhor, custo };
}

/**
 * Carros e motos nas câmeras do condomínio. O que se mexe, é largo e anda como veículo vira um modelo 3D no lugar, na
 * direção e na cor certos. Cada câmera que o vê entra na conta: com uma de cada lado, uma tira a dúvida da outra.
 */
export class Veiculos {
  private rastros: Rastro[] = [];
  private proximo = 1;
  private antes = 0;
  /** Por onde passou cada veículo que acabou de ser reconhecido: ali não havia gente. */
  aoReconhecer: ((caminho: { x: number; z: number }[]) => void) | null = null;

  get lista(): Veiculo[] {
    return this.rastros.filter((r) => !r.prova);
  }

  /** Devolve as manchas que são veículo: elas não são gente. */
  ler(camera: string, c: CameraCalibrada, chao: Retangulo[], manchas: Mancha[], agora: number, corDe: (m: Mancha) => Cor3 | undefined = () => undefined): Set<Mancha> {
    const deles = new Set<Mancha>();
    const livres = new Set(manchas);
    const esperados = this.rastros.filter((x) => !x.prova).map((r) => {
      const t = r.parado ? 0 : (agora - r.vistoEm) / 1000;
      return { r, espera: caixaNaCamera({ ...r, x: r.x + r.v[0] * t, z: r.z + r.v[1] * t }, c) };
    });
    // Um na frente do outro: a mancha é dos dois. Cada beirada dela é de quem está mais para aquele lado, e só mede esse.
    for (const m of manchas) {
      const juntos = esperados.filter((e) => e.espera && dentroDe(e.espera, m) > 0.6);
      if (juntos.length < 2) continue;
      livres.delete(m);
      deles.add(m);
      const dono = LADOS.map(([lado, s]) => {
        const [a, b] = [...juntos].sort((p, q) => s * (q.espera![lado] - p.espera![lado]));
        return s * (a.espera![lado] - b.espera![lado]) > 0.012 ? a : null;
      });
      for (const e of juntos) {
        this.viuParte(e.r, c, LADOS.map(([lado], i) => (dono[i] === e ? m[lado] : null)), agora);
        esperados.splice(esperados.indexOf(e), 1);
      }
    }
    const perdidos: Rastro[] = [];
    for (const { r, espera } of esperados) {
      const m = espera && [...livres].map((x) => ({ x, k: mesmo(x, espera) })).sort((a, b) => b.k - a.k)[0];
      if (!m || m.k < (r.parado ? 0.45 : 0.2)) {
        if (!r.parado) perdidos.push(r);
        continue;
      }
      livres.delete(m.x);
      deles.add(m.x);
      const outro = dentroDe(espera, m.x) > 0.8 && area(m.x) > (r.parado ? INCHOU : INCHOU_ANDANDO) * area(espera);
      if (outro && agora - r.medidoEm < (r.parado ? ENGOLIDO_MS : EMBALO_MS)) this.embalar(r, agora);
      else this.viu(r, { camera, c, caixa: m.x, em: agora }, corDe(m.x));
    }
    for (const m of livres) {
      const t = medirMancha(m, c);
      if (!t || t.largura < LARGO_M || t.altura < 0.8 || t.altura > 4 || !chao.some((a) => t.pe[0] > a.x - 1 && t.pe[0] < a.x + a.larg + 1 && t.pe[1] > a.z - 1 && t.pe[1] < a.z + a.fundo + 1)) continue;
      // Saiu de trás de outro um pouco longe de onde se esperava: é ele mesmo, e não mais um.
      const [r] = perdidos.filter((p) => Math.hypot(p.x - t.pe[0], p.z - t.pe[1]) < PERDIDO_M).sort((a, b) => Math.hypot(a.x - t.pe[0], a.z - t.pe[1]) - Math.hypot(b.x - t.pe[0], b.z - t.pe[1]));
      if (r && this.reencontrar(r, { camera, c, caixa: m, em: agora })) {
        perdidos.splice(perdidos.indexOf(r), 1);
        deles.add(m);
        continue;
      }
      this.suspeitar(camera, c, m, t.pe, t.largura, agora, corDe);
    }
    this.rastros = this.rastros.filter((r) => !r.prova || agora - r.vistoEm < SUMIU_MS);
    this.semRepetir();
    return deles;
  }

  /** Um pedaço largo se mexendo: segue até ele andar como veículo. */
  private suspeitar(camera: string, c: CameraCalibrada, caixa: Mancha, [x, z]: [number, number], largura: number, agora: number, corDe: (m: Mancha) => Cor3 | undefined): void {
    const r = this.rastros.filter((s) => s.prova && s.vistos.has(camera)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
    if (!r?.prova || Math.hypot(r.x - x, r.z - z) > 5) {
      const visto = new Map([[camera, { camera, c, caixa, em: agora }]]);
      this.rastros.push({ id: this.proximo++, classe: 'carro', x, z, giro: 0, escala: 1, v: [0, 0], cor: null, parado: false, presenca: 0, vistoEm: agora, medidoEm: agora, rumo: null, recusas: 0, paradas: 0, firme: 0, prova: [{ x, z, em: agora }], vistos: visto, custos: { carro: 0, moto: 0, grande: 0 }, sumindo: false });
      return;
    }
    r.prova = [...r.prova.filter((p) => agora - p.em < JANELA_MS), { x, z, em: agora }];
    Object.assign(r, { x, z, vistoEm: agora });
    r.vistos.set(camera, { camera, c, caixa, em: agora });
    const [p, dt] = [r.prova[0], (agora - r.prova[0].em) / 1000];
    const andou = Math.hypot(x - p.x, z - p.z);
    if (dt < 0.6 || r.prova.length < 3 || andou < ANDOU_M || (andou / dt < RAPIDO_MS && largura < COMPRIDO_M)) {
      r.firme = 0;
      return;
    }
    if (++r.firme < 2) return;
    r.v = [(x - p.x) / dt, (z - p.z) / dt];
    r.giro = Math.atan2(r.v[1], r.v[0]);
    const vistos = [...r.vistos.values()];
    const testes = CLASSES.map((classe) => {
      // O ponto mais baixo da imagem é a beirada de cá: o meio do veículo fica atrás dela.
      const longe = Math.hypot(x - c.posicao[0], z - c.posicao[2]);
      const k = 1 + TAMANHO[classe][1] / Math.max(1, longe);
      return encaixarVeiculo({ classe, x: c.posicao[0] + (x - c.posicao[0]) * k, z: c.posicao[2] + (z - c.posicao[2]) * k, giro: r.giro, escala: 1 }, r.v, vistos, agora, 0.6);
    });
    testes.forEach((t) => (r.custos[t.caixa.classe] = t.custo));
    testes.sort((a, b) => a.custo - b.custo);
    // De longe, carro e moto se parecem: espera mais um pouco para dizer qual é.
    if (r.firme < 5 && testes[1].custo < testes[0].custo * 1.5) return;
    Object.assign(r, testes[0].caixa);
    r.cor = corDe(caixa) ?? null;
    this.aoReconhecer?.([...r.prova, r]);
    r.prova = null;
    this.engatar(r);
    r.medidoEm = agora;
  }

  /** Começa a conta do zero, no lugar em que ele foi encaixado. */
  private engatar(r: Rastro): void {
    r.rumo = new Rumo([r.x, r.z, r.giro, r.v[0] * Math.cos(r.giro) + r.v[1] * Math.sin(r.giro), 0, r.escala]);
  }

  private mostrar(r: Rastro, agora: number): void {
    const [x, z, giro, veloz, , escala] = r.rumo!.e;
    // Só estaciona depois de várias imagens boas dele parado: um engano ficaria horas na tela.
    const lento = Math.abs(veloz) < 2 * PARADO_MS;
    if (!lento) r.paradas = 0;
    else if (r.medidoEm === agora) r.paradas++;
    const parado = lento && r.paradas >= PARADAS;
    Object.assign(r, { x, z, giro, escala, v: [veloz * Math.cos(giro), veloz * Math.sin(giro)], parado, vistoEm: agora, sumindo: false });
  }

  /** Está ali, mas sem dar para medir. */
  private embalar(r: Rastro, agora: number): void {
    if (!r.parado) {
      const dt = (agora - r.vistoEm) / 1000;
      r.rumo!.prever(dt);
      r.rumo!.e[3] *= Math.exp(-dt / 2);
    }
    const { parado } = r;
    this.mostrar(r, agora);
    r.parado = parado;
  }

  private viu(r: Rastro, v: Visto, cor: Cor3 | undefined): void {
    r.vistos.set(v.camera, v);
    const antes = [...r.rumo!.e] as Estado;
    r.rumo!.prever((v.em - r.vistoEm) / 1000, r.parado ? 0.1 : 1);
    const contra = this.medir(r, v.c, LADOS.map(([lado]) => v.caixa[lado]));
    if (contra > CONTRA_MAX) {
      r.rumo!.e = r.parado ? antes : r.rumo!.e;
      this.mostrar(r, v.em);
      // Pode ser que nem carro seja: a moto reconhecida de longe engana.
      const outra = this.classificar(r, v.em);
      if (outra || (!r.parado && ++r.recusas > 1) || v.em - r.medidoEm > EMBALO_MS) this.reencontrar(r, v);
      return;
    }
    r.medidoEm = v.em;
    r.recusas = 0;
    this.mostrar(r, v.em);
    this.classificar(r, v.em);
    if (cor) r.cor = r.cor ? (r.cor.map((a, i) => a + (cor[i] - a) * 0.15) as Cor3) : cor;
  }

  private medir(r: Rastro, c: CameraCalibrada, visto: (number | null)[]): number {
    const caixa = caixaNaCamera(r, c);
    const lado = Math.sqrt((caixa ? area(caixa) : 0.02) * 0.5625);
    const [dx, dy] = [0.005 + 0.03 * lado, 0.006 + 0.05 * lado];
    const olhar = ([x, z, giro, , , escala]: Estado) => {
      const o = caixaNaCamera({ classe: r.classe, x, z, giro, escala }, c);
      return o && LADOS.map(([l]) => o[l]);
    };
    return r.rumo!.medir(olhar, visto, [dx, dx, dy, dy], CONTRA_MAX);
  }

  /** Só algumas beiradas dele aparecem: corrigem o embalo, sem servir para reconhecer nem para estacionar. */
  private viuParte(r: Rastro, c: CameraCalibrada, visto: (number | null)[], agora: number): void {
    if (r.parado || visto.every((v) => v === null)) return this.embalar(r, agora);
    // Uma beirada só não diz para que lado ele aponta: segue reto.
    const { giro } = r;
    r.rumo!.e[4] = 0;
    r.rumo!.prever((agora - r.vistoEm) / 1000);
    this.medir(r, c, visto);
    [r.rumo!.e[2], r.rumo!.e[4]] = [giro, 0];
    this.mostrar(r, agora);
  }

  private juntos(r: Rastro, agora: number): Visto[] {
    return [...r.vistos.values()].filter((x) => agora - x.em < JUNTAS_MS);
  }

  /** Carro, moto ou grande: o que vem combinando melhor com as imagens. */
  private classificar(r: Rastro, agora: number): boolean {
    const vistos = this.juntos(r, agora);
    for (const classe of CLASSES) r.custos[classe] += (encaixarVeiculo({ ...r, classe }, r.v, vistos, agora, 0.25).custo - r.custos[classe]) * 0.25;
    const [melhor] = [...CLASSES].sort((a, b) => r.custos[a] - r.custos[b]);
    if (r.custos[melhor] >= r.custos[r.classe] * 0.8) return false;
    r.classe = melhor;
    return true;
  }

  /** A conta se perdeu: procura de novo em volta, com o que as câmeras veem agora. */
  private reencontrar(r: Rastro, v: Visto): boolean {
    const de = { classe: r.classe, x: r.x, z: r.z, giro: r.giro, escala: 1 };
    const achados = VOLTA.map(([a, b]) => encaixarVeiculo({ ...de, x: de.x + a, z: de.z + b }, [0, 0], [v], v.em, 0.8));
    const melhor = achados.reduce((a, b) => (b.custo < a.custo ? b : a));
    if (melhor.custo > ACHOU_MAX) return false;
    Object.assign(r, melhor.caixa, { vistoEm: v.em, medidoEm: v.em, recusas: 0 });
    r.vistos.set(v.camera, v);
    this.engatar(r);
    return true;
  }

  /** Duas câmeras podem ter achado o mesmo veículo cada uma por si: fica o mais antigo. */
  private semRepetir(): void {
    const certos = this.rastros.filter((r) => !r.prova);
    for (const a of certos) for (const b of certos) if (a.id < b.id && Math.hypot(a.x - b.x, a.z - b.z) < Math.max(TAMANHO[a.classe][1], TAMANHO[b.classe][1]) + 0.4) {
      b.vistos.forEach((v, k) => a.vistos.has(k) || a.vistos.set(k, v));
      this.rastros = this.rastros.filter((r) => r !== b);
    }
  }

  /** Aparecer, sumir e ficar estacionado. */
  andar(agora: number): void {
    if (this.antes && agora - this.antes > DORMIU_MS) this.limpar();
    const passa = Math.min(200, Math.max(0, agora - this.antes)) / SOME_MS;
    this.antes = agora;
    for (const r of this.lista as Rastro[]) {
      const idade = agora - r.vistoEm;
      if (idade > (r.parado ? ESTACIONADO_MS : SUMIU_MS)) r.sumindo = true;
      r.presenca = Math.min(1, Math.max(0, r.presenca + (r.sumindo ? -passa : passa)));
    }
    this.rastros = this.rastros.filter((r) => r.prova || !r.sumindo || r.presenca > 0);
  }

  limpar(): void {
    this.rastros = [];
  }
}

/** Cor da lataria: a parte de baixo do meio, sem vidro nem pneu. */
export function corDoVeiculo(px: Uint8ClampedArray, larg: number, alt: number, m: Mancha): Cor3 | undefined {
  const canais: number[][] = [[], [], []];
  for (let y = Math.floor((m.topo + (m.base - m.topo) * 0.45) * alt); y < (m.topo + (m.base - m.topo) * 0.7) * alt; y++)
    for (let x = Math.floor((m.esq + (m.dir - m.esq) * 0.25) * larg); x < (m.esq + (m.dir - m.esq) * 0.75) * larg; x++) if (x >= 0 && y >= 0 && x < larg && y < alt) canais.forEach((c, k) => c.push(px[(y * larg + x) * 4 + k]));
  if (canais[0].length < 4) return undefined;
  return canais.map((c) => Math.min(0.85, Math.max(0.015, (c.sort((a, b) => a - b)[c.length >> 1] / 255) ** 2.2))) as Cor3;
}
