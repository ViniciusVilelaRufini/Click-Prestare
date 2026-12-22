import { CameraCalibrada, Cena, Ponto, baseDaCamera, cruz } from './cena';
import { CabecaVista, encaixarCabeca } from './cabeca';
import { PessoaNaCena, VISIVEL_MIN, direcaoNoMundo } from './corpo';

/** Juntas do corpo na cena, em metros. Pares: esquerda da pessoa, depois direita. */
export const JUNTA = {
  cabeca: 0, nariz: 1, ombro: 2, cotovelo: 4, punho: 6, mao: 8, quadril: 10, joelho: 12, tornozelo: 14, pe: 16, polegar: 18, topo: 20,
} as const;
export const TOTAL_JUNTAS = 21;

export interface Esqueleto {
  juntas: Ponto[];
  /** 0 a 1 por junta: vista pela câmera ou completada. */
  visto: number[];
  escala: number;
  /** Altura do cós da roupa acima do meio do quadril, em metros. */
  cos: number;
  /** Cabeça presa aos traços do rosto; ausente se ele não está à vista. */
  cabeca?: CabecaVista | null;
}

/** Ponto equivalente no detector (MediaPipe Pose, 33 pontos). A cabeça sai das orelhas. */
const NO_DETECTOR = [-1, 0, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 31, 32, 21, 22, -1];

const mais = (a: Ponto, b: Ponto, k = 1): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const entre = (a: Ponto, b: Ponto, k: number): Ponto => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * k) as Ponto;
const tam = (a: Ponto) => Math.hypot(...a);
const unidade = (a: Ponto, senao: Ponto): Ponto => (tam(a) > 1e-4 ? (a.map((v) => v / tam(a)) as Ponto) : senao);
const suave = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Quadril abaixo disto, com as pernas escondidas: pessoa sentada. */
const SENTADO_M = 0.74;

/**
 * Corpo inteiro na cena. O que a câmera vê fica exatamente na direção em que foi visto; o que ela não vê (pernas atrás
 * da mesa, braço fora do quadro) é completado numa pose natural, em pé ou sentada, com as mãos na mesa se houver uma.
 */
export function montarEsqueleto(p: PessoaNaCena, c: CameraCalibrada, moveis: Cena['caixas'] = []): Esqueleto {
  const e = p.escala;
  const base = baseDaCamera(c);
  const fundo = [0, 1, 2].reduce((s, i) => s + (p.p[i] - c.posicao[i]) * base.frente[i], 0);
  const lido = (i: number): { q: Ponto; v: number } => {
    const k = p.corpo.pontos[i];
    if (!k) return { q: p.p, v: 0 };
    // Na beira do quadro o detector espreme ali o que na verdade ficou de fora.
    const dentro = k.x > 0.01 && k.x < 0.99 && k.y > 0.01 && k.y < 0.95;
    const z = fundo + k.m[2] * e;
    if (dentro && k.visivel >= VISIVEL_MIN && z > 0.1) return { q: mais(c.posicao, direcaoNoMundo(k.x, k.y, c), z), v: k.visivel };
    return { q: mais(mais(mais(p.p, base.direita, k.m[0] * e), base.cima, -k.m[1] * e), base.frente, k.m[2] * e), v: dentro ? k.visivel : 0 };
  };
  const lidas = NO_DETECTOR.map((i) => (i < 0 ? { q: p.p, v: 0 } : lido(i)));
  const [oe, od] = [lido(7), lido(8)];
  lidas[JUNTA.cabeca] = { q: entre(oe.q, od.q, 0.5), v: Math.max(oe.v, od.v) };
  const cabeca = encaixarCabeca(p.corpo.pontos, c, Math.max(0.15, [0, 1, 2].reduce((s, i) => s + (lidas[JUNTA.cabeca].q[i] - c.posicao[i]) * base.frente[i], 0)), e);
  if (cabeca) {
    lidas[JUNTA.cabeca].q = cabeca.centro;
    lidas[JUNTA.nariz].q = mais(cabeca.centro, cabeca.frente, 0.12 * cabeca.tamanho);
  }
  const q = lidas.map((l) => l.q);
  const visto = lidas.map((l) => suave(l.v, 0.25, 0.6));
  // Mão sem punho ou pé sem tornozelo é engano do detector.
  for (const [ponta, junta] of [[JUNTA.mao, JUNTA.punho], [JUNTA.pe, JUNTA.tornozelo], [JUNTA.polegar, JUNTA.punho]]) for (const s of [0, 1]) visto[ponta + s] = Math.min(visto[ponta + s], visto[junta + s]);

  const meio = (j: number) => entre(q[j], q[j + 1], 0.5);
  const ombros = meio(JUNTA.ombro);
  // Alto da cabeça: diz para que lado ela pende. Sem rosto à vista, segue o pescoço.
  q[JUNTA.topo] = cabeca ? mais(cabeca.centro, cabeca.cima, 0.12 * e) : mais(q[JUNTA.cabeca], unidade(mais(unidade(mais(q[JUNTA.cabeca], ombros, -1), [0, 1, 0]), [0, 1, 0]), [0, 1, 0]), 0.12 * e);
  const lado = unidade([q[3][0] - q[2][0], 0, q[3][2] - q[2][2]], base.direita);
  const frente = cruz([0, 1, 0], lado);

  // Tronco com comprimento de gente: escondido, o detector o encolhe ou estica.
  if (Math.max(visto[10], visto[11]) < 0.5) {
    const desce = unidade(mais(meio(JUNTA.quadril), ombros, -1), [0, -1, 0]);
    const reto = unidade(mais([0, -1, 0], desce, 0.6), [0, -1, 0]);
    const bacia = mais(ombros, reto, 0.5 * e);
    bacia[1] = Math.max(0.46, bacia[1]);
    [q[10], q[11]] = [mais(bacia, lado, -0.1 * e), mais(bacia, lado, 0.1 * e)];
  }
  const bacia = meio(JUNTA.quadril);
  const sentado = bacia[1] < SENTADO_M;
  // Em pé, sem ver os pés, o detector espreme o corpo no que aparece e o quadril sai alto: vale a proporção do corpo.
  if (!sentado && Math.max(visto[14], visto[15]) < 0.5) {
    const alto = 0.62 * (ombros[1] + 0.02);
    for (const s of [0, 1]) {
      const j = JUNTA.quadril + s;
      if (q[j][1] <= alto) continue;
      q[j] = entre(ombros, q[j], Math.min(1.6, (ombros[1] - alto) / Math.max(0.1, ombros[1] - q[j][1])));
      visto[JUNTA.joelho + s] = 0;
    }
  }
  for (const s of [0, 1]) {
    const abre = (s ? 1 : -1) * 0.03 * e;
    const completa = (j: number, ideal: Ponto) => (q[j + s] = entre(ideal, q[j + s], visto[j + s]));
    const ombro = q[JUNTA.ombro + s];
    completa(JUNTA.cotovelo, mais(mais(ombro, [0, -0.28 * e, 0]), lado, abre));
    const cot = q[JUNTA.cotovelo + s];
    const pousa = mais(mais(cot, frente, 0.24 * e), lado, -abre * 1.5);
    const mesa = sentado ? tampo(mais(pousa, frente, 0.1 * e), moveis) : null;
    if (mesa !== null) pousa[1] = mesa + 0.045 * e;
    completa(JUNTA.punho, sentado ? pousa : mais(mais(cot, frente, 0.05 * e), [0, -0.24 * e, 0]));
    const pun = q[JUNTA.punho + s];
    const rumo = unidade(mais(pun, cot, -1), frente);
    completa(JUNTA.mao, mais(pun, mesa !== null ? unidade([rumo[0], Math.min(0, rumo[1]) * 0.3, rumo[2]], frente) : rumo, 0.09 * e));
    completa(JUNTA.polegar, mais(mais(entre(pun, q[JUNTA.mao + s], 0.55), lado, (s ? -1 : 1) * 0.045 * e), frente, 0.012 * e));

    const qua = q[JUNTA.quadril + s];
    completa(JUNTA.joelho, sentado ? mais([qua[0], Math.min(qua[1], 0.52), qua[2]], frente, 0.42 * e) : mais([qua[0], qua[1] * 0.54, qua[2]], frente, 0.03));
    const joe = q[JUNTA.joelho + s];
    completa(JUNTA.tornozelo, [joe[0], Math.min(0.08, joe[1]), joe[2]]);
    const tor = q[JUNTA.tornozelo + s];
    completa(JUNTA.pe, mais([tor[0], Math.max(0.03, tor[1] - 0.05), tor[2]], frente, 0.17 * e));
  }
  for (const j of q) j[1] = Math.max(0.02, j[1]);
  return { juntas: q, visto, escala: e, cos: Math.max(0, tam(mais(meio(JUNTA.quadril), bacia, -1))) + 0.045 * e, cabeca };
}

/** Altura do móvel de apoio (mesa, balcão) sob o ponto. */
function tampo(p: Ponto, moveis: Cena['caixas']): number | null {
  const m = moveis.find((c) => c.max[1] > 0.6 && c.max[1] < 1.1 && [0, 2].every((i) => p[i] > c.min[i] - 0.1 && p[i] < c.max[i] + 0.1));
  return m ? m.max[1] : null;
}

const SEGURA_MS = 1200;
const SOME_MS = 500;
const RAIO_MESMA_M = 1.2;

export interface PessoaAcompanhada {
  id: number;
  esqueleto: Esqueleto;
  /** 0 a 1: aparece e some aos poucos. */
  presenca: number;
  vistaEm: number;
}

/** Cada pessoa continua a mesma de uma leitura para a outra: anda em vez de saltar e não pisca se o detector falha. */
export class Acompanhamento {
  readonly pessoas: PessoaAcompanhada[] = [];
  private alvos = new Map<number, Esqueleto>();
  private proximo = 1;
  private antes = 0;

  ler(achados: Esqueleto[], agora: number): number[] {
    const livres = new Set(this.pessoas);
    return achados.map((a) => {
      const longe = (p: PessoaAcompanhada) => tam(mais(p.esqueleto.juntas[JUNTA.cabeca], a.juntas[JUNTA.cabeca], -1));
      const perto = [...livres].sort((x, y) => longe(x) - longe(y))[0];
      let p = perto && longe(perto) < RAIO_MESMA_M ? perto : null;
      if (!p) {
        p = { id: this.proximo++, esqueleto: { ...a, juntas: a.juntas.map((j) => [...j] as Ponto) }, presenca: 0, vistaEm: agora };
        this.pessoas.push(p);
      }
      livres.delete(p);
      p.vistaEm = agora;
      this.alvos.set(p.id, a);
      return p.id;
    });
  }

  andar(agora: number): void {
    const dt = Math.min(0.2, Math.max(0, (agora - this.antes) / 1000));
    this.antes = agora;
    for (const p of [...this.pessoas]) {
      const some = agora - p.vistaEm > SEGURA_MS;
      p.presenca = Math.min(1, Math.max(0, p.presenca + ((some ? -1 : 1) * dt * 1000) / SOME_MS));
      if (some && p.presenca === 0) {
        this.pessoas.splice(this.pessoas.indexOf(p), 1);
        this.alvos.delete(p.id);
        continue;
      }
      const alvo = this.alvos.get(p.id);
      if (!alvo) continue;
      p.esqueleto.escala += (alvo.escala - p.esqueleto.escala) * Math.min(1, dt * 3);
      p.esqueleto.visto = alvo.visto;
      p.esqueleto.cabeca = alvo.cabeca;
      p.esqueleto.cos += (alvo.cos - p.esqueleto.cos) * Math.min(1, dt * 3);
      p.esqueleto.juntas = p.esqueleto.juntas.map((j, i) => {
        // Parado, filtra a tremida; em movimento, acompanha.
        const d = tam(mais(alvo.juntas[i], j, -1));
        return entre(j, alvo.juntas[i], Math.min(1, dt * (3 + 40 * d)));
      });
    }
  }
}
