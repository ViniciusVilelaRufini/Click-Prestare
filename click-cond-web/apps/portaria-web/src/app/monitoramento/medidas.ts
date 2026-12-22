import { CameraCalibrada, Ponto, baseDaCamera } from './cena';
import { LeituraCorpos, PontoCorpo, raioNoQuadro } from './corpo';
import { Esqueleto, JUNTA } from './esqueleto';

/** Quanto cada parte da pessoa é maior ou menor que a do corpo padrão (1 = igual). */
export interface Medidas {
  cabeca: number;
  braco: number;
  antebraco: number;
  peito: number;
  cintura: number;
}
export const MEDIDAS_PADRAO: Medidas = { cabeca: 1, braco: 1, antebraco: 1, peito: 1, cintura: 1 };

/** Meia largura do corpo padrão em cada parte, em metros (peito e cintura: em relação à distância entre os ombros). */
const PADRAO = { cabeca: 0.128, braco: 0.056, antebraco: 0.034, peito: 0.5, cintura: 0.43 };
/** Fora disto a silhueta juntou duas partes (braço colado no corpo) ou o ponto caiu fora do lugar. */
const ACEITA = [0.55, 1.35];
const LIMITE = [0.68, 1.25];
const NA_SILHUETA = 128;

/**
 * Tira as medidas da pessoa na silhueta dela. Só devolve o que deu para medir: braço à frente do corpo, pessoa de lado
 * ou parte fora do quadro ficam com a medida anterior.
 */
export function tirarMedidas(l: Pick<LeituraCorpos, 'mascara' | 'larg' | 'alt'>, pontos: PontoCorpo[], e: Esqueleto, c: CameraCalibrada): Partial<Medidas> {
  const base = baseDaCamera(c);
  const fundo = (p: Ponto) => p.reduce((s, v, i) => s + (v - c.posicao[i]) * base.frente[i], 0);
  const dentro = (x: number, y: number) => x > 0 && x < 1 && y > 0 && y < 1 && l.mascara[Math.floor(y * l.alt) * l.larg + Math.floor(x * l.larg)] >= NA_SILHUETA;
  /** Do ponto até a borda da silhueta, na direção dada (em alturas de quadro). null: passou do quadro. */
  const ateBorda = (x: number, y: number, dx: number, dy: number): [number, number] | null => {
    if (!dentro(x, y)) return null;
    const passo = 0.5 / l.alt;
    for (let k = 1; k < 2 * l.alt; k++) {
      const [px, py] = [x + (dx * k * passo * 9) / 16, y + dy * k * passo];
      if (px <= 0 || px >= 1 || py <= 0 || py >= 1) return null;
      if (!dentro(px, py)) return [px - (dx * passo * 4.5) / 16, py - (dy * passo) / 2]; // entre o último dentro e o primeiro fora
    }
    return null;
  };
  const metros = (a: [number, number], b: [number, number], z: number) => {
    const [p, q] = [raioNoQuadro(...a, c), raioNoQuadro(...b, c)];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) * z;
  };
  /** Meia largura da parte que vai de `a` a `b`, medida atravessada no ponto `k`. */
  const meia = (a: PontoCorpo, b: PontoCorpo, k: number, z: number, atravessado = true): number | null => {
    const [dx, dy] = [((b.x - a.x) * 16) / 9, b.y - a.y];
    const t = Math.hypot(dx, dy);
    if (t < 0.02) return null;
    const [ux, uy] = atravessado ? [-dy / t, dx / t] : [dx / t, dy / t];
    const [x, y] = [a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k];
    const [p, q] = [ateBorda(x, y, ux, uy), ateBorda(x, y, -ux, -uy)];
    return p && q && metros(p, q, z) / 2;
  };
  const fator = (medida: number | null, padrao: number) => {
    const f = medida === null ? NaN : medida / (padrao * e.escala);
    return f >= ACEITA[0] && f <= ACEITA[1] ? Math.min(LIMITE[1], Math.max(LIMITE[0], f)) : null;
  };
  const visto = (...i: number[]) => i.every((k) => pontos[k]?.visivel > 0.6);
  const r: Partial<Medidas> = {};
  const guardar = (nome: keyof Medidas, fs: (number | null)[]) => {
    const ha = fs.filter((f): f is number => f !== null);
    if (ha.length) r[nome] = Math.min(...ha); // o maior costuma ter encostado em outra parte
  };
  const j = e.juntas;
  const lados = [0, 1];
  guardar('braco', lados.flatMap((s) => (visto(11 + s, 13 + s) ? [0.45, 0.6].map((k) => fator(meia(pontos[11 + s], pontos[13 + s], k, fundo(j[JUNTA.cotovelo + s])), PADRAO.braco)) : [])));
  guardar('antebraco', lados.flatMap((s) => (visto(13 + s, 15 + s) ? [0.4, 0.55].map((k) => fator(meia(pontos[13 + s], pontos[15 + s], k, fundo(j[JUNTA.punho + s])), PADRAO.antebraco)) : [])));

  // Peito e cintura: só de frente ou de costas, senão a largura vista não é a do corpo.
  const [oe, od] = [j[JUNTA.ombro], j[JUNTA.ombro + 1]];
  const ombros = Math.hypot(od[0] - oe[0], od[1] - oe[1], od[2] - oe[2]);
  if (visto(11, 12, 23, 24) && Math.abs(fundo(oe) - fundo(od)) < ombros * 0.5) {
    const z = (fundo(oe) + fundo(od)) / 2;
    const largo = Math.min(0.46, Math.max(0.28, ombros / e.escala));
    for (const [nome, k] of [['peito', 0.35], ['cintura', 0.7]] as const) {
      const em = (a: number, b: number) => ({ ...pontos[a], x: pontos[a].x + (pontos[b].x - pontos[a].x) * k, y: pontos[a].y + (pontos[b].y - pontos[a].y) * k });
      guardar(nome, [fator(meia(em(11, 23), em(12, 24), 0.5, z, false), PADRAO[nome] * largo)]);
    }
  }

  // Cabeça: do meio das orelhas ao topo. Vale de frente e de lado.
  if (visto(0) && Math.max(pontos[7].visivel, pontos[8].visivel) > 0.6) {
    const meio = (a: number, b: number) => [(pontos[a].x + pontos[b].x) / 2, (pontos[a].y + pontos[b].y) / 2];
    const [m, olhos, boca] = [meio(7, 8), meio(2, 5), meio(9, 10)] as [number, number][];
    const [dx, dy] = [((olhos[0] - boca[0]) * 16) / 9, olhos[1] - boca[1]];
    const t = Math.hypot(dx, dy);
    const topo = t > 0.005 ? ateBorda(m[0], m[1], dx / t, dy / t) : null;
    guardar('cabeca', [fator(topo && metros(m, topo, fundo(j[JUNTA.cabeca])), PADRAO.cabeca)]);
  }
  return r;
}
