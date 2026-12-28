import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { IdCamera } from './cena';
import { Corpo } from './corpo';

/** A mesma pessoa, seguida de uma leitura para a outra numa câmera. */
export interface Rastro {
  id: number;
  camera: IdCamera;
  /** Rosto à vista agora; null = de costas ou coberto. */
  rosto: RostoNoQuadro | null;
  /** Cabeça no quadro (0 a 1): centro e largura. */
  cabeca: { x: number; y: number; larg: number };
  desde: number;
  vistoEm: number;
  /** Leituras em que apareceu. Uma só pode ser engano do detector. */
  leituras: number;
  /** Já se viu o rosto dela alguma vez. */
  teveRosto?: boolean;
}

/** Sem ver a pessoa por este tempo, ela saiu. */
export const SUMIU_MS = 3_000;
/** Aparece na lista depois de vista este número de vezes. */
const LEITURAS_PARA_VALER = 2;
/** Só o corpo engana mais: um objeto de mesa vira gente por um instante. Precisa durar, sem falhar nenhuma leitura. */
const SO_CORPO = { leituras: 3, ms: 600 };
const vale = (r: Rastro) => (r.teveRosto ? r.leituras >= LEITURAS_PARA_VALER : r.leituras >= SO_CORPO.leituras && r.vistoEm - r.desde >= SO_CORPO.ms);

type Achado = Pick<Rastro, 'rosto' | 'cabeca'>;

function cabecaDoRosto(r: RostoNoQuadro) {
  return { x: r.esq + r.larg / 2, y: r.topo + r.alt / 2, larg: r.larg };
}

/** Cabeça de um corpo pelo nariz e pelas orelhas (o detector as estima também de costas); senão, o alto da silhueta. */
function cabecaDoCorpo(c: Corpo) {
  const p = [0, 7, 8].map((i) => c.pontos?.[i]).filter((q) => q && q.x > 0 && q.x < 1 && q.y > 0 && q.y < 1);
  const caixa = c.caixa ?? { esq: 0.4, dir: 0.6, topo: 0.4, base: 0.6 };
  const larg = Math.min(0.3, Math.max(0.03, (caixa.dir - caixa.esq) * 0.4));
  if (p.length < 2) return { x: (caixa.esq + caixa.dir) / 2, y: caixa.topo + larg * 0.8, larg };
  return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length, larg };
}

const distancia = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, ((a.y - b.y) * 9) / 16);

/** O detector às vezes acha a mesma pessoa duas vezes: retângulos quase iguais e cabeças juntas. */
function semRepetidos(corpos: Corpo[]): Corpo[] {
  const area = (c: Corpo['caixa']) => (c.dir - c.esq) * (c.base - c.topo);
  return corpos.filter((b, i) =>
    !corpos.slice(0, i).some((a) => {
      if (!a.caixa || !b.caixa) return false;
      const w = Math.min(a.caixa.dir, b.caixa.dir) - Math.max(a.caixa.esq, b.caixa.esq);
      const h = Math.min(a.caixa.base, b.caixa.base) - Math.max(a.caixa.topo, b.caixa.topo);
      const comum = Math.max(0, w) * Math.max(0, h);
      const [ca, cb] = [cabecaDoCorpo(a), cabecaDoCorpo(b)];
      return comum > 0.7 * (area(a.caixa) + area(b.caixa) - comum) && distancia(ca, cb) < ca.larg;
    }),
  );
}

/** Rosto e corpo da mesma pessoa viram um achado só. */
function juntar(rostos: RostoNoQuadro[], corpos: Corpo[]): Achado[] {
  const livres = new Map(semRepetidos(corpos).map((c) => [c, cabecaDoCorpo(c)]));
  const comRosto = rostos.map((rosto) => ({ rosto, cabeca: cabecaDoRosto(rosto), achou: false }));
  const maisPerto = (r: (typeof comRosto)[number], serve: (c: Corpo, cabeca: { x: number; y: number }) => boolean) => {
    const dele = [...livres].filter(([c, k]) => serve(c, k)).sort((a, b) => distancia(a[1], r.cabeca) - distancia(b[1], r.cabeca))[0];
    if (dele) livres.delete(dele[0]);
    r.achou ||= !!dele;
  };
  for (const r of comRosto) maisPerto(r, (_, k) => distancia(k, r.cabeca) < Math.max(r.cabeca.larg, 0.06));
  // Corpo e rosto não são lidos no mesmo instante: com a pessoa andando, a cabeça do corpo fica para trás. Sobrou um
  // corpo com o rosto na parte de cima dele: é a mesma pessoa.
  for (const r of comRosto) {
    if (!r.achou) maisPerto(r, ({ caixa }) => !!caixa && r.cabeca.x > caixa.esq && r.cabeca.x < caixa.dir && r.cabeca.y > caixa.topo - r.cabeca.larg && r.cabeca.y < (caixa.topo + caixa.base) / 2);
  }
  return [...comRosto.map(({ rosto, cabeca }) => ({ rosto, cabeca })), ...[...livres.values()].map((cabeca) => ({ rosto: null, cabeca }))];
}

export class Rastros {
  private todos: Rastro[] = [];
  private proximo = 1;

  /** Quem está nas câmeras agora (inclui quem sumiu há menos de `SUMIU_MS`). */
  get lista(): Rastro[] {
    return this.todos.filter(vale);
  }

  ler(camera: IdCamera, rostos: RostoNoQuadro[], corpos: Corpo[], agora: number): { chegaram: Rastro[]; sairam: Rastro[] } {
    const achados = juntar(rostos, corpos);
    const daqui = this.todos.filter((r) => r.camera === camera);
    // Os pares mais próximos primeiro: duas pessoas lado a lado não trocam de número.
    const pares = daqui
      .flatMap((r) => achados.map((a) => ({ r, a, d: distancia(r.cabeca, a.cabeca) })))
      .filter(({ r, a, d }) => d < Math.max(0.08, 1.3 * Math.max(r.cabeca.larg, a.cabeca.larg)))
      .sort((x, y) => x.d - y.d);
    const [usados, novos] = [new Set<Rastro>(), new Set(achados)];
    const chegaram: Rastro[] = [];
    for (const { r, a } of pares) {
      if (usados.has(r) || !novos.has(a)) continue;
      usados.add(r);
      novos.delete(a);
      const valia = vale(r);
      r.rosto = a.rosto;
      r.teveRosto ||= !!a.rosto;
      r.cabeca = a.cabeca;
      r.vistoEm = agora;
      r.leituras++;
      if (!valia && vale(r)) chegaram.push(r);
    }
    for (const a of novos) this.todos.push({ id: this.proximo++, camera, ...a, desde: agora, vistoEm: agora, leituras: 1, teveRosto: !!a.rosto });
    for (const r of daqui) if (!usados.has(r)) r.rosto = null;
    // Chegou alguém no lugar de quem acabou de sumir: é ela mesma que saltou, ou quem saiu. Contar os dois mostraria gente a mais.
    const trocados = new Set<Rastro>();
    for (const n of chegaram) {
      const velho = daqui.filter((r) => !usados.has(r) && !trocados.has(r) && r.vistoEm < n.desde).sort((a, b) => distancia(a.cabeca, n.cabeca) - distancia(b.cabeca, n.cabeca))[0];
      if (velho) trocados.add(velho);
    }
    const foi = (r: Rastro) => trocados.has(r) || (r.camera === camera && agora - r.vistoEm >= (vale(r) ? SUMIU_MS : 1));
    const sairam = this.todos.filter((r) => foi(r) && vale(r));
    this.todos = this.todos.filter((r) => !foi(r));
    return { chegaram, sairam };
  }

  /** Câmera caiu ou foi desligada: some sem contar como saída. Devolve quem estava nela. */
  soltar(camera: IdCamera): Rastro[] {
    const eram = this.todos.filter((r) => r.camera === camera);
    if (eram.length) this.todos = this.todos.filter((r) => r.camera !== camera);
    return eram;
  }
}
