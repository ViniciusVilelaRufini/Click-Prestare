import { Rastro } from './rastros';

/** O quanto a cabeça se mexeu entre duas leituras, em larguras dela: não depende da câmera nem da distância. */
interface Historia {
  ultima: Pick<Rastro, 'cabeca' | 'vistoEm'>;
  mexeu: (number | null)[];
}

/** Leituras guardadas (uma a cada 0,3 s): cerca de 18 s. */
export const JANELA = 60;
const MINIMO = 27;
/** Uma câmera pode mostrar a cena até 1,2 s depois da outra. */
const ATRASO = 4;
const TREMIDA = 0.12;
/** Pausas e gestos precisam se repetir: um gesto só pode coincidir por acaso. */
const GESTOS_MIN = 2;
/** Quem anda na direção de uma câmera quase não se mexe para ela: só depois de muitos gestos o parado é outra pessoa. */
const GESTOS_SO_DE_UM = 5;
export const JUNTOS = 0.72;
export const SEPARADOS = 0.25;

/**
 * Duas câmeras veem a mesma pessoa quando ela se mexe e para nas duas ao mesmo tempo. Vale sem saber onde as câmeras
 * estão, sem comparar rosto e sem guardar imagem.
 */
export class Sincronia {
  private readonly historias = new Map<number, Historia>();

  /** Uma vez por rodada de análise, com todos os rastros: as histórias andam no mesmo passo. */
  anotar(rastros: Rastro[]): void {
    const vivos = new Set(rastros.map((r) => r.id));
    for (const id of [...this.historias.keys()]) if (!vivos.has(id)) this.historias.delete(id);
    for (const r of rastros) {
      const h = this.historias.get(r.id);
      const agora = { cabeca: { ...r.cabeca }, vistoEm: r.vistoEm };
      if (!h) {
        this.historias.set(r.id, { ultima: agora, mexeu: [] });
        continue;
      }
      if (r.vistoEm === h.ultima.vistoEm) h.mexeu.push(null); // não foi vista nesta rodada
      else {
        const { x, y, larg } = h.ultima.cabeca;
        const base = Math.max(0.02, (larg + r.cabeca.larg) / 2);
        h.mexeu.push((Math.hypot(r.cabeca.x - x, ((r.cabeca.y - y) * 9) / 16) + Math.abs(r.cabeca.larg - larg) / 2) / base);
      }
      h.ultima = agora;
      if (h.mexeu.length > JANELA) h.mexeu.shift();
    }
  }

  /** null = ainda não houve movimento bastante para dizer; `incerto` = houve, e não disse nem uma coisa nem outra. */
  comparar(a: number, b: number): 'juntos' | 'separados' | 'incerto' | null {
    const nota = this.nota(a, b);
    return nota === null ? null : nota >= JUNTOS ? 'juntos' : nota < SEPARADOS ? 'separados' : 'incerto';
  }

  nota(a: number, b: number): number | null {
    const [ha, hb] = [this.historias.get(a), this.historias.get(b)];
    if (!ha || !hb) return null;
    const n = Math.min(ha.mexeu.length, hb.mexeu.length);
    if (n < MINIMO) return null;
    const [x, y] = [ha, hb].map((h) => suave(h.mexeu.slice(-n)));
    const [gx, gy] = [gestos(x), gestos(y)];
    if (Math.max(gx, gy) < GESTOS_MIN) return null;
    if (Math.min(gx, gy) === 0 && Math.max(gx, gy) >= GESTOS_SO_DE_UM) return 0;
    if (Math.min(gx, gy) < GESTOS_MIN) return null;
    let melhor = -1;
    for (let d = -ATRASO; d <= ATRASO; d++) melhor = Math.max(melhor, correlacao(x.slice(Math.max(0, d), n + Math.min(0, d)), y.slice(Math.max(0, -d), n + Math.min(0, -d))));
    return melhor;
  }
}

/** Média de 3 leituras, em escala que não deixa um movimento grande decidir sozinho. */
function suave(m: (number | null)[]): (number | null)[] {
  return m.map((v, i) => {
    if (v === null) return null;
    const perto = [m[i - 1], v, m[i + 1]].filter((q): q is number => typeof q === 'number');
    return Math.log(1 + perto.reduce((s, q) => s + q, 0) / perto.length / TREMIDA);
  });
}

/** Quantas vezes começou a se mexer. */
function gestos(m: (number | null)[]): number {
  let [n, mexendo] = [0, false];
  for (const v of m) {
    if (v === null) continue;
    if (!mexendo && v > Math.log(2.2)) [n, mexendo] = [n + 1, true];
    else if (mexendo && v < Math.log(1.6)) mexendo = false;
  }
  return n;
}

function correlacao(a: (number | null)[], b: (number | null)[]): number {
  let [n, sa, sb, aa, bb, ab] = [0, 0, 0, 0, 0, 0];
  a.forEach((x, i) => {
    const y = b[i];
    if (x === null || y === null || y === undefined) return;
    n++;
    sa += x;
    sb += y;
    aa += x * x;
    bb += y * y;
    ab += x * y;
  });
  if (n < MINIMO * 0.6) return -1;
  const d = (aa - (sa * sa) / n) * (bb - (sb * sb) / n);
  return d > 1e-9 ? (ab - (sa * sb) / n) / Math.sqrt(d) : -1;
}
