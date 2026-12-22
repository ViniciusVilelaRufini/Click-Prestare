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
}

/** Sem ver a pessoa por este tempo, ela saiu. */
export const SUMIU_MS = 3_000;
/** Aparece na lista depois de vista este número de vezes. */
const LEITURAS_PARA_VALER = 2;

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

/** Rosto e corpo da mesma pessoa viram um achado só. */
function juntar(rostos: RostoNoQuadro[], corpos: Corpo[]): Achado[] {
  const livres = new Set(corpos.map(cabecaDoCorpo));
  const comRosto = rostos.map((rosto) => {
    const cabeca = cabecaDoRosto(rosto);
    const dele = [...livres].filter((c) => distancia(c, cabeca) < Math.max(cabeca.larg, 0.06)).sort((a, b) => distancia(a, cabeca) - distancia(b, cabeca))[0];
    if (dele) livres.delete(dele);
    return { rosto, cabeca };
  });
  return [...comRosto, ...[...livres].map((cabeca) => ({ rosto: null, cabeca }))];
}

export class Rastros {
  private todos: Rastro[] = [];
  private proximo = 1;

  /** Quem está nas câmeras agora (inclui quem sumiu há menos de `SUMIU_MS`). */
  get lista(): Rastro[] {
    return this.todos.filter((r) => r.leituras >= LEITURAS_PARA_VALER);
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
      r.rosto = a.rosto;
      r.cabeca = a.cabeca;
      r.vistoEm = agora;
      if (++r.leituras === LEITURAS_PARA_VALER) chegaram.push(r);
    }
    for (const a of novos) this.todos.push({ id: this.proximo++, camera, ...a, desde: agora, vistoEm: agora, leituras: 1 });
    for (const r of daqui) if (!usados.has(r)) r.rosto = null;
    const foi = (r: Rastro) => r.camera === camera && agora - r.vistoEm >= (r.leituras < LEITURAS_PARA_VALER ? 1 : SUMIU_MS);
    const sairam = this.todos.filter((r) => foi(r) && r.leituras >= LEITURAS_PARA_VALER);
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
