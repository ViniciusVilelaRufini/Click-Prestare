import { CameraCalibrada, Cena, Ponto, baseDaCamera, cruz } from './cena';
import { encaixarCabeca } from './cabeca';
import { PessoaNaCena, VISIVEL_MIN, direcaoNoMundo } from './corpo';
import { Roupa, juntarRoupa } from './roupa';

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
  /** O que se viu da roupa nesta leitura. */
  roupa?: Partial<Roupa>;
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
    const doModelo = mais(mais(mais(p.p, base.direita, k.m[0] * e), base.cima, -k.m[1] * e), base.frente, k.m[2] * e);
    if (!dentro || z <= 0.1) return { q: doModelo, v: dentro ? k.visivel : 0 };
    // Passagem gradual: no limite, um ponto que ora é visto ora não ficaria pulando entre as duas contas.
    const visto = suave(k.visivel, VISIVEL_MIN - 0.25, VISIVEL_MIN + 0.2);
    return { q: entre(doModelo, mais(c.posicao, direcaoNoMundo(k.x, k.y, c), z), visto), v: k.visivel };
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
  return { juntas: q, visto, escala: e };
}

/** Cada junta e de onde ela sai, na ordem em que o corpo se monta. */
const SAI_DE: [number, number][] = [
  [JUNTA.quadril, JUNTA.ombro], [JUNTA.joelho, JUNTA.quadril], [JUNTA.tornozelo, JUNTA.joelho], [JUNTA.pe, JUNTA.tornozelo],
  [JUNTA.cotovelo, JUNTA.ombro], [JUNTA.punho, JUNTA.cotovelo], [JUNTA.mao, JUNTA.punho], [JUNTA.polegar, JUNTA.punho],
];

/** `a` manda; o que só `b` (a outra câmera) vê entra como direção do osso, preso ao corpo de `a`. */
export function juntarEsqueletos(a: Esqueleto, b: Esqueleto): Esqueleto {
  const juntas = [...a.juntas];
  const visto = [...a.visto];
  for (const [ate, de] of SAI_DE) for (const s of [0, 1]) {
    const [j, d] = [ate + s, de + s];
    const k = b.visto[j] * b.visto[d] * (1 - a.visto[j]);
    const osso = entre(mais(a.juntas[j], a.juntas[d], -1), mais(b.juntas[j], b.juntas[d], -1), k);
    juntas[j] = k > 0 || juntas[d] !== a.juntas[d] ? mais(juntas[d], osso) : a.juntas[j];
    visto[j] = Math.max(visto[j], k);
  }
  return { ...a, juntas, visto };
}

/** Altura do móvel de apoio (mesa, balcão) sob o ponto. */
function tampo(p: Ponto, moveis: Cena['caixas']): number | null {
  const m = moveis.find((c) => c.max[1] > 0.6 && c.max[1] < 1.1 && [0, 2].every((i) => p[i] > c.min[i] - 0.1 && p[i] < c.max[i] + 0.1));
  return m ? m.max[1] : null;
}

const SEGURA_MS = 1200;
const SOME_MS = 500;
const RAIO_MESMA_M = 1.2;
/** Quem some onde nenhuma câmera alcança continua marcado ali, apagado, por este tempo. */
const CEGO_MS = 120_000;
const PRESENCA_CEGO = 0.4;
/** Enquanto ninguém a vê ela pode ter andado: procura cada vez mais longe. */
const ANDA_M_POR_S = 1;
const RAIO_CEGO_MAX_M = 4;

export interface PessoaAcompanhada {
  id: number;
  esqueleto: Esqueleto;
  /** 0 a 1: aparece e some aos poucos. */
  presenca: number;
  vistaEm: number;
  /** Sumiu num ponto cego: a posição é a última conhecida. */
  cego: boolean;
  roupa?: Roupa;
}

/**
 * Filtro "um euro": parado, corta a tremida do detector; quanto mais rápido o movimento, menos segura.
 * PARADO_HZ é o corte em repouso; POR_VELOCIDADE, quanto ele abre a cada m/s.
 */
const PARADO_HZ = 1;
const POR_VELOCIDADE = 16;
/** Até esta velocidade (m/s) é tremida, não movimento. */
const TREMIDA = 0.2;
const VELOCIDADE_HZ = 2.5;
const EMBALO_HZ = 4;
const alfa = (hz: number, dt: number) => 1 - Math.exp(-2 * Math.PI * hz * dt);

interface Junta {
  q: Ponto;
  /** Velocidade que abre o filtro: conta também o atraso dele. */
  v: Ponto;
  /** A última leitura crua e a velocidade entre leituras: o embalo do desenho. */
  lida: Ponto;
  embalo: Ponto;
}

/**
 * O desenho anda com inércia, como um corpo: entre duas leituras segue no embalo (a velocidade medida, que vai
 * morrendo) e corrige a diferença sem tranco. MOLA_S é o tempo dessa correção: cresce com o intervalo da câmera.
 */
const EMBALO_S = 0.22;
/** O que a câmera e o detector demoram para entregar a leitura: o desenho sai adiantado neste tanto. */
const ADIANTA_S = 0.02;
const EMBALO_MAX_S = 0.35;
const MOLA_S = { fracao: 0.35, min: 0.035, max: 0.09 };

interface Alvo {
  esqueleto: Esqueleto;
  juntas: Junta[];
  /** Velocidade de cada junta desenhada. */
  anda: Ponto[];
  /** Uma diferença só ainda não é velocidade: pode ser salto do detector. */
  leituras: number;
  em: number;
  intervalo: number;
}

/** Ganha velocidade aos poucos, mas freia na hora: senão o braço passaria do ponto em que parou. */
function frear(media: Ponto, agora: Ponto): Ponto {
  const t2 = media[0] ** 2 + media[1] ** 2 + media[2] ** 2;
  const k = t2 > 1e-6 ? (media[0] * agora[0] + media[1] * agora[1] + media[2] * agora[2]) / t2 : 0;
  return media.map((x) => x * Math.min(1, Math.max(0, k))) as Ponto;
}

function filtrar(antes: Alvo, novo: Esqueleto, agora: number): Alvo {
  const dt = Math.max(0.001, (agora - antes.em) / 1000);
  const juntas = novo.juntas.map((n, i) => {
    const { q, v, lida, embalo } = antes.juntas[i];
    const crua = n.map((x, k) => (x - lida[k]) / dt) as Ponto;
    const veloz = entre(v, n.map((x, k) => (x - q[k]) / dt) as Ponto, alfa(VELOCIDADE_HZ, dt));
    return { q: entre(q, n, alfa(PARADO_HZ + POR_VELOCIDADE * Math.max(0, tam(veloz) - TREMIDA), dt)), v: veloz, lida: n, embalo: antes.leituras < 2 ? embalo : frear(entre(embalo, crua, alfa(EMBALO_HZ, dt)), crua) };
  });
  const intervalo = Math.min(1000, dt * 1000);
  return { esqueleto: novo, juntas, anda: antes.anda, leituras: antes.leituras + 1, em: agora, intervalo: antes.intervalo + (intervalo - antes.intervalo) * 0.3 };
}

/** Cada pessoa continua a mesma de uma leitura para a outra: anda em vez de saltar e não pisca se o detector falha. */
export class Acompanhamento {
  readonly pessoas: PessoaAcompanhada[] = [];
  private alvos = new Map<number, Alvo>();
  private proximo = 1;
  private antes = 0;

  ler(achados: Esqueleto[], agora: number): number[] {
    const livres = new Set(this.pessoas);
    return achados.map((a) => {
      const longe = (p: PessoaAcompanhada) => tam(mais(p.esqueleto.juntas[JUNTA.cabeca], a.juntas[JUNTA.cabeca], -1));
      const perto = [...livres].sort((x, y) => longe(x) - longe(y))[0];
      const raio = (q: PessoaAcompanhada) => (q.cego ? Math.min(RAIO_CEGO_MAX_M, RAIO_MESMA_M + ((agora - q.vistaEm) / 1000) * ANDA_M_POR_S) : RAIO_MESMA_M);
      let p = perto && longe(perto) < raio(perto) ? perto : null;
      if (!p) {
        p = { id: this.proximo++, esqueleto: { ...a, juntas: a.juntas.map((j) => [...j] as Ponto) }, presenca: 0, vistaEm: agora, cego: false };
        this.pessoas.push(p);
      }
      livres.delete(p);
      p.vistaEm = agora;
      p.roupa = juntarRoupa(p.roupa, a.roupa);
      const antes = p.cego ? undefined : this.alvos.get(p.id);
      p.cego = false;
      this.alvos.set(p.id, antes ? filtrar(antes, a, agora) : { esqueleto: a, juntas: a.juntas.map((q) => ({ q, v: [0, 0, 0], lida: q, embalo: [0, 0, 0] })), anda: a.juntas.map(() => [0, 0, 0]), leituras: 1, em: agora, intervalo: 100 });
      return p.id;
    });
  }

  /** `semVisao`: nenhuma câmera enxerga este ponto agora. */
  andar(agora: number, semVisao: (cabeca: Ponto) => boolean = () => false): void {
    const dt = Math.min(0.2, Math.max(0, (agora - this.antes) / 1000));
    this.antes = agora;
    for (const p of [...this.pessoas]) {
      const sumiu = agora - p.vistaEm > SEGURA_MS;
      p.cego = sumiu && agora - p.vistaEm < CEGO_MS && semVisao(p.esqueleto.juntas[JUNTA.cabeca]);
      const meta = p.cego ? PRESENCA_CEGO : sumiu ? 0 : 1;
      const muda = (dt * 1000) / SOME_MS;
      p.presenca += Math.max(-muda, Math.min(muda, meta - p.presenca));
      if (sumiu && !p.cego && p.presenca === 0) {
        this.pessoas.splice(this.pessoas.indexOf(p), 1);
        this.alvos.delete(p.id);
        continue;
      }
      const alvo = this.alvos.get(p.id);
      if (!alvo) continue;
      p.esqueleto.escala += (alvo.esqueleto.escala - p.esqueleto.escala) * Math.min(1, dt * 3);
      p.esqueleto.visto = alvo.esqueleto.visto;
      const idade = ADIANTA_S + Math.max(0, (agora - alvo.em) / 1000);
      const embalo = EMBALO_S * (1 - Math.exp(-Math.min(idade, EMBALO_MAX_S) / EMBALO_S));
      const w = 1 / Math.min(MOLA_S.max, Math.max(MOLA_S.min, (MOLA_S.fracao * alvo.intervalo) / 1000));
      const some = Math.exp(-w * dt);
      p.esqueleto.juntas = p.esqueleto.juntas.map((j, i) => {
        const { q, embalo: v } = alvo.juntas[i];
        const certeza = suave(tam(v), TREMIDA, 3 * TREMIDA); // parado, a velocidade medida é só tremida
        const segue = certeza * Math.exp(-Math.min(idade, EMBALO_MAX_S) / EMBALO_S);
        return [0, 1, 2].map((e) => {
          // Mola sem balanço (amortecimento crítico), com solução exata: não depende da taxa de quadros.
          const alvoV = v[e] * segue;
          const la = q[e] + v[e] * certeza * embalo;
          const x = j[e] - (la - alvoV * dt); // de onde o alvo estava no quadro anterior
          const dv = alvo.anda[i][e] - alvoV;
          const t = (dv + w * x) * dt;
          alvo.anda[i][e] = alvoV + (dv - w * t) * some;
          return la + (x + t) * some;
        }) as Ponto;
      });
    }
  }
}

/** Só se sabe onde está a cabeça: corpo em pé, ou sentado se ela estiver baixa. */
export function emPe(cabeca: Ponto): Esqueleto {
  const sentado = cabeca[1] < 1.4;
  const y = (v: number) => Math.max(0.03, sentado ? cabeca[1] - v * 1.0 : cabeca[1] * (1 - v / 1.62));
  const [x, , z] = cabeca;
  const par = (dy: number, larg: number, dx = 0): Ponto[] => [[x + dx, y(dy), z - larg], [x + dx, y(dy), z + larg]];
  const pernas = sentado
    ? [...par(0.74, 0.1), ...par(0.74, 0.12, 0.42), [x + 0.44, 0.08, z - 0.12] as Ponto, [x + 0.44, 0.08, z + 0.12] as Ponto, [x + 0.6, 0.03, z - 0.12] as Ponto, [x + 0.6, 0.03, z + 0.12] as Ponto]
    : [...par(0.72, 0.1), ...par(1.12, 0.1), ...par(1.54, 0.1), ...par(1.59, 0.1, 0.15)];
  return {
    juntas: [cabeca, [x + 0.1, cabeca[1], z], ...par(0.24, 0.18), ...par(0.52, 0.2), ...par(0.76, 0.2, 0.05), ...par(0.85, 0.2, 0.07), ...pernas, ...par(0.81, 0.17, 0.1), [x, cabeca[1] + 0.12, z]],
    visto: new Array(TOTAL_JUNTAS).fill(0),
    escala: 1,
  };
}
