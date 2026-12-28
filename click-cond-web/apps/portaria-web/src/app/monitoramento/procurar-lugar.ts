import { CameraCalibrada, Cena, Ponto, baseDaCamera } from './cena';
import { GANHO_DA_PORTA } from './portas';

/** Uma hipótese: onde a câmera está e quanto cada porta está aberta (0 a 1). */
export interface Hipotese {
  camera: CameraCalibrada;
  portas: number[];
  nota: number;
  /** `compararDePerto`: é ela que decide. A `nota` só guia a procura, por ser rápida. */
  fina: number;
  /** Quanto a `fina` precisa ter para valer: quanto mais longe se procura, mais lugares errados parecem certos. */
  exige: number;
}

type Nota = (c: CameraCalibrada, portas: number[]) => number;
/** A câmera pode ter saído de `de` para estar assim? */
type Cabe = (c: CameraCalibrada, de: Ponto) => boolean;

/** Nota que dispensa procurar mais longe. Lugar errado já deu 0,63. */
export const CASA_LONGE = 0.7;
/** Quanto a nota fina precisa ter. Medido em 27/12/2026 no quarto do piloto: certo, 0,56 e 0,80; errado, até 0,44. */
export const FINA_LONGE = 0.48;
/** Perto de onde estava, ou com a pessoa confirmando o lugar. */
export const FINA_PERTO = 0.42;
/** Quanto o melhor lugar precisa ganhar do melhor em outra direção. Empate é "não sei". */
export const FOLGA = 0.08;
const FOLGA_COM_PROVA = 0.03;
/** Direções a menos disto são o mesmo lugar (radianos). */
const OUTRA_DIRECAO = 0.35;

const GIROS = [-4, -3, -2, -1, 0, 1, 2, 3, 4].flatMap((g) => [-2, -1, 0, 1, 2].flatMap((n) => [-0.1, 0, 0.1].map((r) => [g * 0.08, n * 0.08, r])));
const VOLTA_INTEIRA = Array.from({ length: 36 }, (_, k) => (k * Math.PI) / 18).flatMap((g) => [-0.35, -0.17, 0, 0.17, 0.35].map((n) => [g, n]));
const PORTA_ABERTA = 0.65;
const FRESTA = 0.35;
const FINALISTAS = 3;
const FINALISTAS_LONGE = 6;
/** Até onde a câmera pode ter sido arrastada, além de girada: perto de onde estava e, depois, em volta do suporte. */
const ARRASTO_M = 0.12;
const ARRASTO_LONGE_M = 0.3;
/** Outros pontos de apoio (outro canto da mesa, outra altura), de tanto em tanto. */
const VIZINHANCA_M = 0.35;
const PASSO = 0.06;
const VOLTAS = 30;
/** Achada a direção, sobe de novo a partir de cada lado: a nota tem vários morros a poucos centímetros um do outro. */
const AO_LADO_M = 0.2;
const POLIDO_ATE_M = 0.5;
/** De onde recomeçar ao refinar: eixo e metros. A altura é a que mais engana. */
const REFINA_DE = [[1, 0], [1, -0.25], [1, 0.25], [1, -0.5], [1, 0.5], [0, -0.2], [0, 0.2], [2, -0.2], [2, 0.2]];
const REFINA_ATE_M = 0.8;
const MIRA_M = 3;

/** A câmera, ali, veria a pessoa onde a vê? Ver `ProvaDaPessoa`. */
type Prova = (c: CameraCalibrada) => boolean;

/**
 * Para onde a câmera foi? Do mais provável ao menos: um pouco em volta de onde estava (até 18° para os lados, com uma
 * porta que pode ter sido aberta), o mesmo suporte virado para qualquer lado, e os pontos em volta do suporte. Para assim
 * que acha sem dúvida. Com `prova`, só olha os lugares de onde a pessoa seria vista como é, e aí compara todos.
 * Cada `yield` é uma comparação: quem chama decide quantas por quadro.
 */
export function* procurarLugar(notaDe: Nota, finaDe: Nota, atual: CameraCalibrada, casa: CameraCalibrada, portas: number[], sala: Cena['sala'], prova: Prova | null = null): Generator<void, Hipotese, void> {
  const mexer = (aberturas: number[]) => [portas, ...portas.flatMap((a, k) => (a ? [0] : aberturas).map((b) => portas.map((v, j) => (j === k ? b : v))))];
  const possivel = (h: { camera: CameraCalibrada }) => !prova || prova(h.camera);
  const perto = mexer([PORTA_ABERTA]).flatMap((p) => GIROS.map(([g, n, r]) => ({ portas: p, camera: { ...atual, giro: atual.giro + g, inclinacao: atual.inclinacao + n, rolagem: atual.rolagem + r } })));
  let todas = yield* escolher(notaDe, perto.filter(possivel), FINALISTAS, 0, (c, de) => possivel({ camera: c }) && afastado(c.posicao, de) <= ARRASTO_M, FINA_PERTO);
  todas = yield* dePerto(finaDe, todas);
  const cenas = mexer([FRESTA, PORTA_ABERTA]);
  const virada = (posicao: Ponto) => (prova || posicao === casa.posicao ? cenas : [portas]).flatMap((p) => VOLTA_INTEIRA.map(([g, inclinacao]) => ({ portas: p, camera: { ...casa, posicao, giro: casa.giro + g, inclinacao, rolagem: 0 } })));
  const exige = prova ? FINA_PERTO : FINA_LONGE;
  const folga = prova ? FOLGA_COM_PROVA : FOLGA;
  for (const lugares of [[casa.posicao], emVolta(casa.posicao, sala)]) {
    if (todas[0]?.nota >= CASA_LONGE && serve(todas[0])) break;
    const longe = yield* escolher(notaDe, lugares.flatMap(virada).filter(possivel), FINALISTAS_LONGE, OUTRA_DIRECAO, (c, de) => possivel({ camera: c }) && afastado(c.posicao, de) <= ARRASTO_LONGE_M && dentro(c.posicao, sala), exige);
    todas = [...todas, ...(yield* dePerto(finaDe, longe))].sort((a, b) => b.fina - a.fina);
    if (!prova && serve(semRival(todas, folga))) break;
  }
  if (!todas.length) return { camera: atual, portas, nota: -1, fina: -1, exige: Infinity };
  let melhor = semRival(todas, folga);
  if (!serve(melhor)) return melhor;
  if (afastado(melhor.camera.posicao, atual.posicao) > ARRASTO_M || angulo(melhor, { camera: atual }) > OUTRA_DIRECAO)
    melhor = yield* polir(notaDe, finaDe, melhor, (c, de) => possivel({ camera: c }) && afastado(c.posicao, de) <= POLIDO_ATE_M && dentro(c.posicao, sala));
  melhor = yield* soPortasVistas(notaDe, melhor, portas);
  return { ...melhor, fina: finaDe(melhor.camera, melhor.portas) };
}

function* dePerto(finaDe: Nota, l: Hipotese[]): Generator<void, Hipotese[], void> {
  const r: Hipotese[] = [];
  for (const h of l) {
    r.push({ ...h, fina: finaDe(h.camera, h.portas) });
    yield;
  }
  return r.sort((a, b) => b.fina - a.fina);
}

/**
 * A câmera está mais ou menos onde se pensa: há um encaixe melhor por perto? Um erro de altura quase se esconde atrás de
 * um pouco de inclinação, e só o que está longe do centro da imagem denuncia. Medido em 28/12/2026: meio metro de erro com
 * o guarda-roupa no lugar e a cabeceira da cama fora.
 */
export function* refinarLugar(notaDe: Nota, finaDe: Nota, atual: CameraCalibrada, portas: number[], sala: Cena['sala'], prova: Prova | null = null): Generator<void, Hipotese, void> {
  const aqui: Hipotese = { camera: atual, portas, nota: notaDe(atual, portas), fina: finaDe(atual, portas), exige: FINA_PERTO };
  const cabe: Cabe = (c, de) => (!prova || prova(c)) && afastado(c.posicao, de) <= REFINA_ATE_M && dentro(c.posicao, sala);
  let melhor = aqui;
  for (const [e, s] of REFINA_DE) {
    const camera = { ...atual, posicao: atual.posicao.map((v, i) => (i === e ? v + s : v)) as Ponto };
    if (!cabe(camera, atual.posicao)) continue;
    // Muda de lugar olhando para o mesmo ponto: é assim que o erro se esconde.
    const mira = Math.abs(s) / MIRA_M;
    const olha = e === 1 ? { ...camera, inclinacao: atual.inclinacao - Math.sign(s) * mira } : camera;
    const subiu = yield* subir(notaDe, { ...aqui, camera: olha, nota: notaDe(olha, portas) }, (c) => cabe(c, atual.posicao), false);
    const outra = { ...subiu, fina: finaDe(subiu.camera, portas) };
    if (outra.fina > melhor.fina) melhor = outra;
  }
  return melhor;
}

function* polir(notaDe: Nota, finaDe: Nota, h: Hipotese, cabe: Cabe): Generator<void, Hipotese, void> {
  let melhor = h;
  for (const e of [0, 1, 2]) for (const s of [-AO_LADO_M, AO_LADO_M]) {
    const camera = { ...h.camera, posicao: h.camera.posicao.map((v, i) => (i === e ? v + s : v)) as Ponto };
    if (!cabe(camera, h.camera.posicao)) continue;
    const subiu = yield* subir(notaDe, { ...h, camera, nota: notaDe(camera, h.portas) }, (c) => cabe(c, h.camera.posicao));
    const outra = { ...subiu, fina: finaDe(subiu.camera, subiu.portas) };
    if (outra.fina > melhor.fina) melhor = outra;
  }
  return melhor;
}

/** Porta que a câmera não vê dá a mesma nota aberta ou fechada: fica como estava. */
function* soPortasVistas(notaDe: Nota, h: Hipotese, antes: number[]): Generator<void, Hipotese, void> {
  let r = h;
  for (const [k, a] of antes.entries()) {
    if (r.portas[k] === a) continue;
    const portas = r.portas.map((v, j) => (j === k ? a : v));
    const nota = notaDe(r.camera, portas);
    yield;
    if (nota > r.nota - GANHO_DA_PORTA) r = { ...r, portas, nota };
  }
  return r;
}

/** A melhor hipótese; se outra direção explica a imagem quase tão bem, ela não serve. */
function semRival([melhor, ...outras]: Hipotese[], folga: number): Hipotese {
  const rival = outras.find((o) => angulo(o, melhor) > OUTRA_DIRECAO);
  return rival && melhor.fina - rival.fina < folga ? { ...melhor, exige: Infinity } : melhor;
}

function angulo(a: Pick<Hipotese, 'camera'>, b: Pick<Hipotese, 'camera'>): number {
  const [f, g] = [baseDaCamera(a.camera).frente, baseDaCamera(b.camera).frente];
  return Math.acos(Math.min(1, f[0] * g[0] + f[1] * g[1] + f[2] * g[2]));
}

export const serve = (h: Hipotese): boolean => h.fina >= h.exige;

const afastado = (a: Ponto, b: Ponto) => Math.hypot(...a.map((x, i) => x - b[i]));
const dentro = (p: Ponto, { min, max }: Cena['sala']) => p.every((v, i) => v > min[i] && v < max[i]);

function emVolta(p: Ponto, sala: Cena['sala']): Ponto[] {
  const d = [-VIZINHANCA_M, 0, VIZINHANCA_M];
  return d
    .flatMap((x) => d.flatMap((y) => d.map((z) => [p[0] + x, p[1] + y, p[2] + z] as Ponto)))
    .filter((q) => q.some((v, i) => v !== p[i]) && dentro(q, sala));
}

/** Dá nota a todos e melhora os primeiros, cada um a pelo menos `separa` da direção dos outros. Do melhor ao pior. */
function* escolher(notaDe: Nota, de: Pick<Hipotese, 'camera' | 'portas'>[], finalistas: number, separa: number, cabe: Cabe, exige: number): Generator<void, Hipotese[], void> {
  const lista: Hipotese[] = [];
  for (const h of de) {
    lista.push({ ...h, exige, fina: -1, nota: notaDe(h.camera, h.portas) });
    yield;
  }
  lista.sort((a, b) => b.nota - a.nota);
  const primeiros: Hipotese[] = [];
  for (const h of lista) if (primeiros.length < finalistas && primeiros.every((o) => angulo(o, h) >= separa)) primeiros.push(h);
  const prontos: Hipotese[] = [];
  for (const h of primeiros) prontos.push(yield* subir(notaDe, h, cabe));
  return prontos.sort((a, b) => b.nota - a.nota);
}

/** Vai para o vizinho que combina melhor até não haver, com passos cada vez menores. */
function* subir(notaDe: Nota, de: Hipotese, cabe: Cabe, mexePortas = true): Generator<void, Hipotese, void> {
  let m = de;
  for (const f of [1, 0.5, 0.25, 0.1]) for (let volta = 0, andou = true; andou && volta < VOLTAS; volta++) {
    andou = false;
    for (const v of vizinhos(m, PASSO * f, f)) {
      if (!mexePortas && v.portas !== m.portas) continue;
      if (!cabe(v.camera, de.camera.posicao)) continue;
      const nota = notaDe(v.camera, v.portas);
      yield;
      if (nota <= m.nota) continue;
      m = { ...v, nota, fina: -1, exige: de.exige };
      andou = true;
      break; // os vizinhos agora são os do novo lugar
    }
  }
  return m;
}

function vizinhos({ camera: c, portas }: Hipotese, d: number, f: number): Pick<Hipotese, 'camera' | 'portas'>[] {
  const s = [-1, 1];
  return [
    ...(['giro', 'inclinacao', 'rolagem'] as const).flatMap((e) => s.map((k) => ({ portas, camera: { ...c, [e]: c[e] + k * d } }))),
    ...[0, 1, 2].flatMap((e) => s.map((k) => ({ portas, camera: { ...c, posicao: c.posicao.map((x, i) => (i === e ? x + k * d : x)) as CameraCalibrada['posicao'] } }))),
    ...portas.flatMap((a, j) => (a ? s.map((k) => Math.min(1, Math.max(0, a + k * 0.2 * f))) : [FRESTA]).map((b) => ({ camera: c, portas: portas.map((x, i) => (i === j ? b : x)) }))),
  ];
}
