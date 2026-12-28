import { CameraCalibrada, IdCamera, Ponto, baseDaCamera } from './cena';
import { Corpo, PessoaNaCena, PontoCorpo, direcaoNoMundo } from './corpo';
import { escalar, limitar, mais, rumoA, suave, tam } from './vetor';

/** Uma pessoa seguida numa câmera, de uma leitura para a outra. */
interface Rastro {
  lido: Corpo | null;
  /** O corpo com o fundo de cada ponto já firme. */
  firme: Corpo | null;
  x: number;
  y: number;
  em: number;
  /** Distância da câmera até o quadril, firme, e quanto cada ponto está à frente dele. */
  longe: number;
  fundos: number[];
  /** Acerto da distância medido com as duas câmeras juntas. */
  acerto: number;
  acertoEm: number;
}

/** Quem some por mais tempo que isto começa de novo. */
const ESQUECE_MS = 1_500;
const MESMA_NO_QUADRO = 0.22;
/** Distância é o que uma câmera só mede pior: parada, anda devagar; mudou muito de uma vez, é movimento. */
const LONGE_S = { parada: 0.7, andando: 0.12 };
const LONGE_MUDOU = [0.07, 0.22];
const FUNDO_S = { parado: 0.35, mexendo: 0.06 };
const FUNDO_MUDOU_M = [0.08, 0.25];
/** Nariz e ombros: os pontos que as duas câmeras costumam ver. */
const COMUNS = [0, 11, 12];
const VISTO_MIN = 0.6;
/** As duas linhas de visão precisam se cruzar de verdade. */
const CRUZA_MIN = 0.2;
const FOLGA_M = 0.25;
const ACERTO_S = 1;
const ACERTO = [0.6, 1.6];
/** A outra câmera só passa a mandar no boneco se vir bem melhor, por este tempo. */
const BEM_MELHOR = 1.35;
const TROCA_MS = 800;

/**
 * A mesma pessoa não muda de distância nem de câmera a cada leitura. Medido em 27/12/2026: com ela parada, o boneco andava
 * 46 cm, porque cada câmera acha uma distância e a que mandava nele trocava sem parar.
 */
export class Firmeza {
  private readonly rastros: Record<IdCamera, Rastro[]> = { facial: [], webcam: [] };
  private readonly daVez = new WeakMap<Corpo, Rastro>();
  /** Quem manda em cada par, e desde quando a outra câmera vê melhor. */
  private readonly manda = new WeakMap<Rastro, { de: IdCamera; outraDesde: number | null }>();

  firmar(p: PessoaNaCena, c: CameraCalibrada, agora: number): PessoaNaCena {
    const { frente } = baseDaCamera(c);
    const longe = escalar(mais(p.p, c.posicao, -1), frente);
    if (longe < 0.1) return p;
    const r = this.rastroDe(p, longe, agora);
    if (r.lido !== p.corpo) {
      const dt = Math.max(0.001, (agora - r.em) / 1000);
      const mudou = suave(Math.abs(Math.log(longe / r.longe)), LONGE_MUDOU[0], LONGE_MUDOU[1]);
      r.longe *= (longe / r.longe) ** rumoA(dt, LONGE_S.parada + (LONGE_S.andando - LONGE_S.parada) * mudou);
      r.fundos = r.fundos.map((f, i) => {
        const novo = p.corpo.pontos[i]?.m[2] ?? f;
        const mexeu = suave(Math.abs(novo - f), FUNDO_MUDOU_M[0], FUNDO_MUDOU_M[1]);
        return f + (novo - f) * rumoA(dt, FUNDO_S.parado + (FUNDO_S.mexendo - FUNDO_S.parado) * mexeu);
      });
      r.firme = { ...p.corpo, pontos: p.corpo.pontos.map((q, i): PontoCorpo => ({ ...q, m: [q.m[0], q.m[1], r.fundos[i]] })) };
      Object.assign(r, { lido: p.corpo, em: agora, ...centro(p.corpo) });
    }
    this.daVez.set(r.firme!, r);
    return this.aEstaDistancia({ ...p, corpo: r.firme! }, c, longe, r.longe * r.acerto);
  }

  /** As duas câmeras veem a mesma pessoa: onde as linhas de visão se cruzam é a distância certa. */
  cruzar(a: PessoaNaCena, b: PessoaNaCena, cameras: Record<IdCamera, CameraCalibrada>, agora: number): [PessoaNaCena, PessoaNaCena] {
    const [ra, rb] = [this.daVez.get(a.corpo), this.daVez.get(b.corpo)];
    const [ca, cb] = [cameras[a.de], cameras[b.de]];
    const vezes = COMUNS.flatMap((i) => {
      const [p, q] = [a.corpo.pontos[i], b.corpo.pontos[i]];
      if (!p || !q || !visto(p) || !visto(q)) return [];
      const onde = cruzamento(ca.posicao, direcaoNoMundo(p.x, p.y, ca), cb.posicao, direcaoNoMundo(q.x, q.y, cb));
      return onde ? [[onde[0] / fundoDe(a, i, ca), onde[1] / fundoDe(b, i, cb)]] : [];
    });
    if (!ra || !rb || !vezes.length) return [a, b];
    const meio = (k: number) => vezes.map((v) => v[k]).sort((x, y) => x - y)[Math.floor(vezes.length / 2)];
    return ([[a, ra, ca, meio(0)], [b, rb, cb, meio(1)]] as const).map(([p, r, c, k]) => {
      const antes = r.acerto;
      const passo = rumoA(Math.min(0.5, Math.max(0, (agora - r.acertoEm) / 1000)), ACERTO_S);
      r.acerto = limitar(antes * k ** passo, ACERTO[0], ACERTO[1]);
      r.acertoEm = agora;
      return this.aEstaDistancia(p, c, antes, r.acerto);
    }) as [PessoaNaCena, PessoaNaCena];
  }

  /** Qual das duas leituras manda no boneco. `a` é a que vê mais agora. */
  escolher(a: PessoaNaCena, b: PessoaNaCena, vista: (p: PessoaNaCena) => number, agora: number): [PessoaNaCena, PessoaNaCena] {
    const [ra, rb] = [this.daVez.get(a.corpo), this.daVez.get(b.corpo)];
    if (!ra || !rb) return [a, b];
    const antes = this.manda.get(ra) ?? this.manda.get(rb);
    const m = antes ?? { de: a.de, outraDesde: null };
    this.manda.set(ra, m);
    this.manda.set(rb, m);
    if (m.de === a.de) {
      m.outraDesde = null;
      return [a, b];
    }
    if (vista(a) < BEM_MELHOR * vista(b)) m.outraDesde = null;
    else m.outraDesde ??= agora;
    if (m.outraDesde === null || agora - m.outraDesde < TROCA_MS) return [b, a];
    Object.assign(m, { de: a.de, outraDesde: null });
    return [a, b];
  }

  private rastroDe(p: PessoaNaCena, longe: number, agora: number): Rastro {
    const vivos = (this.rastros[p.de] = this.rastros[p.de].filter((r) => agora - r.em < ESQUECE_MS));
    const { x, y } = centro(p.corpo);
    const dist = (r: Rastro) => Math.hypot(r.x - x, r.y - y);
    const mesmo = vivos.find((r) => r.lido === p.corpo) ?? vivos.filter((r) => dist(r) < MESMA_NO_QUADRO).sort((a, b) => dist(a) - dist(b))[0];
    if (mesmo) return mesmo;
    const novo: Rastro = { lido: null, firme: null, x, y, em: agora, longe, fundos: p.corpo.pontos.map((q) => q.m[2]), acerto: 1, acertoEm: agora };
    vivos.push(novo);
    return novo;
  }

  /** Anda na linha em que a câmera a vê: a imagem não muda, só a distância e o tamanho. */
  private aEstaDistancia(p: PessoaNaCena, c: CameraCalibrada, de: number, para: number): PessoaNaCena {
    const k = para / de;
    return { ...p, p: mais(c.posicao, mais(p.p, c.posicao, -1), k), escala: p.escala * k };
  }
}

const visto = (p: PontoCorpo) => p.visivel >= VISTO_MIN && p.x > 0.01 && p.x < 0.99 && p.y > 0.01 && p.y < 0.99;

/** A cabeça e os ombros mexem menos que a silhueta, que muda com o braço. */
function centro(c: Corpo): { x: number; y: number } {
  const p = COMUNS.map((i) => c.pontos[i]).filter((q) => !!q);
  if (!p.length) return { x: (c.caixa.esq + c.caixa.dir) / 2, y: c.caixa.topo };
  return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length };
}

function fundoDe(p: PessoaNaCena, i: number, c: CameraCalibrada): number {
  return Math.max(0.1, escalar(mais(p.p, c.posicao, -1), baseDaCamera(c).frente) + p.corpo.pontos[i].m[2] * p.escala);
}

/** Quanto se anda em cada linha até o ponto em que elas mais se aproximam. null = quase paralelas ou não se encontram. */
function cruzamento(a: Ponto, da: Ponto, b: Ponto, db: Ponto): [number, number] | null {
  const w = mais(a, b, -1);
  const [aa, ab, bb, aw, bw] = [escalar(da, da), escalar(da, db), escalar(db, db), escalar(da, w), escalar(db, w)];
  const det = aa * bb - ab * ab;
  if (det < CRUZA_MIN ** 2 * aa * bb) return null;
  const [s, t] = [(ab * bw - bb * aw) / det, (aa * bw - ab * aw) / det];
  if (s < 0.15 || t < 0.15) return null;
  return tam(mais(mais(a, da, s), mais(b, db, t), -1)) < FOLGA_M ? [s, t] : null;
}
