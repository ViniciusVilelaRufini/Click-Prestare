import { CameraCalibrada, Cena, Ponto, baseDaCamera, cruz } from './cena';
import { encaixarCabeca } from './cabeca';
import { PessoaNaCena, VISIVEL_MIN, direcaoNoMundo } from './corpo';
import { deitadaEm, emCimaDe, servePraDeitar } from './deitado';
import { MAO_RELAXADA, Mao, lerMao } from './maos';
import { Porte, juntarPorte, lerPorte } from './porte';
import { Roupa, juntarRoupa } from './roupa';
import { entre, mais, rumoA, suave, tam, unidade } from './vetor';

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
  /** Gesto de cada mão (esquerda, direita). Sem isto, relaxada. */
  maos?: [Mao, Mao];
  /** Largura do corpo, se deu para medir. */
  porte?: Porte;
}

/** Ponto equivalente no detector (MediaPipe Pose, 33 pontos). A cabeça sai das orelhas. */
const NO_DETECTOR = [-1, 0, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 31, 32, 21, 22, -1];

/** Quadril abaixo disto, com as pernas escondidas: pessoa sentada. */
const SENTADO_M = 0.74;

/**
 * Corpo inteiro na cena. O que a câmera vê fica exatamente na direção em que foi visto; o que ela não vê (pernas atrás
 * da mesa, braço fora do quadro) é completado numa pose natural, em pé ou sentada, com as mãos na mesa se houver uma.
 */
export function montarEsqueleto(p: PessoaNaCena, c: CameraCalibrada, moveis: Cena['caixas'] = []): Esqueleto {
  const cama = deitadaEm(p, c, moveis);
  const deita = cama?.quanto ?? 0;
  const e = p.escala + (1 - p.escala) * deita;
  const aqui = cama ? entre(p.p, cama.quadril, deita) : p.p;
  const base = baseDaCamera(c);
  const fundo = [0, 1, 2].reduce((s, i) => s + (aqui[i] - c.posicao[i]) * base.frente[i], 0);
  const lido = (i: number): { q: Ponto; v: number } => {
    const k = p.corpo.pontos[i];
    if (!k) return { q: aqui, v: 0 };
    // Na beira do quadro o detector espreme ali o que na verdade ficou de fora.
    const dentro = k.x > 0.01 && k.x < 0.99 && k.y > 0.01 && k.y < 0.95;
    const solto = fundo + k.m[2] * e;
    const z = solto + ((cama?.fundo[i] ?? solto) - solto) * deita;
    const doModelo = mais(mais(mais(aqui, base.direita, k.m[0] * e), base.cima, -k.m[1] * e), base.frente, k.m[2] * e);
    if (!dentro || z <= 0.1) return { q: doModelo, v: dentro ? k.visivel : 0 };
    // Passagem gradual: no limite, um ponto que ora é visto ora não ficaria pulando entre as duas contas.
    const visto = suave(k.visivel, VISIVEL_MIN - 0.25, VISIVEL_MIN + 0.2);
    return { q: entre(doModelo, mais(c.posicao, direcaoNoMundo(k.x, k.y, c), z), visto), v: k.visivel };
  };
  const lidas = NO_DETECTOR.map((i) => (i < 0 ? { q: aqui, v: 0 } : lido(i)));
  const [oe, od] = [lido(7), lido(8)];
  lidas[JUNTA.cabeca] = { q: entre(oe.q, od.q, 0.5), v: Math.max(oe.v, od.v) };
  const cabeca = encaixarCabeca(p.corpo.pontos, c, Math.max(0.15, [0, 1, 2].reduce((s, i) => s + (lidas[JUNTA.cabeca].q[i] - c.posicao[i]) * base.frente[i], 0)), e);
  if (cabeca) {
    lidas[JUNTA.cabeca].q = cabeca.centro;
    lidas[JUNTA.nariz].q = mais(cabeca.centro, cabeca.frente, 0.12 * cabeca.tamanho);
  }
  // A mão aponta para o meio dos dedos, não só para o indicador.
  for (const s of [0, 1]) {
    const mindinho = lido(17 + s);
    lidas[JUNTA.mao + s].q = entre(lidas[JUNTA.mao + s].q, mindinho.q, 0.4 * suave(mindinho.v, 0.25, 0.6));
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
  // Sem ver o rosto, ela olha para onde o corpo está virado.
  if (!cabeca) q[JUNTA.nariz] = mais(q[JUNTA.cabeca], unidade(entre(frente, unidade(mais(q[JUNTA.nariz], q[JUNTA.cabeca], -1), frente), visto[JUNTA.nariz]), frente), 0.12 * e);

  // Quadril só vale se foi visto de verdade: na borda do quadro o detector inventa um corpo de bruços. Inclinado demais,
  // precisa também do joelho. Sem ele, o tronco fica quase em pé, com comprimento de gente.
  const lida = meio(JUNTA.quadril);
  const pende = mais(lida, ombros, -1);
  const reto = suave(-pende[1] / Math.max(0.05, tam(pende)), 0.45, 0.8);
  const inteiro = suave(tam(pende) / e, 0.22, 0.32) * (1 - suave(tam(pende) / e, 0.68, 0.85));
  const certeza = Math.max(visto[10], visto[11]) * Math.max(reto, visto[12], visto[13]) * Math.max(inteiro, visto[12], visto[13]);
  if (certeza < 1) {
    const deLado = unidade([pende[0], 0, pende[2]], [0, 0, 0]);
    const ideal = mais(ombros, unidade(mais([0, -1, 0], deLado, 0.08), [0, -1, 0]), 0.5 * e);
    ideal[1] = Math.max(0.46, ideal[1]);
    for (const s of [0, 1]) {
      q[JUNTA.quadril + s] = entre(mais(ideal, lado, (s ? 0.1 : -0.1) * e), q[JUNTA.quadril + s], certeza);
      // Perna presa a um quadril inventado é invenção também.
      for (const j of [JUNTA.quadril, JUNTA.joelho, JUNTA.tornozelo, JUNTA.pe]) visto[j + s] *= certeza;
    }
  }
  const sentado = 1 - suave(meio(JUNTA.quadril)[1], SENTADO_M - 0.06, SENTADO_M + 0.06);
  // Em pé, sem ver os pés, o detector espreme o corpo no que aparece e o quadril sai alto: vale a proporção do corpo.
  if (sentado < 0.5 && deita < 0.5 && Math.max(visto[14], visto[15]) < 0.5) {
    const alto = 0.62 * (ombros[1] + 0.02);
    for (const s of [0, 1]) {
      const j = JUNTA.quadril + s;
      if (q[j][1] <= alto) continue;
      q[j] = entre(ombros, q[j], Math.min(1.6, (ombros[1] - alto) / Math.max(0.1, ombros[1] - q[j][1])));
      visto[JUNTA.joelho + s] = 0;
    }
  }
  // Deitada, o que não se vê segue ao longo do corpo, e não para o chão.
  const aoLongo = unidade(mais(meio(JUNTA.quadril), ombros, -1), [0, -1, 0]);
  const outra = (emPe: Ponto, de: Ponto, para: Ponto, osso: number) => entre(emPe, mais(de, para, osso * e), deita);
  for (const s of [0, 1]) {
    const abre = (s ? 1 : -1) * 0.03 * e;
    const completa = (j: number, ideal: Ponto) => (q[j + s] = entre(ideal, q[j + s], visto[j + s]));
    const ombro = q[JUNTA.ombro + s];
    completa(JUNTA.cotovelo, outra(mais(mais(ombro, [0, -0.28 * e, 0]), lado, abre), ombro, aoLongo, 0.28));
    const cot = q[JUNTA.cotovelo + s];
    const pousa = mais(mais(cot, frente, 0.24 * e), lado, -abre * 1.5);
    const mesa = sentado > 0.5 ? tampo(mais(pousa, frente, 0.1 * e), moveis) : null;
    if (mesa !== null) pousa[1] = mesa + 0.045 * e;
    completa(JUNTA.punho, outra(entre(mais(mais(cot, frente, 0.05 * e), [0, -0.24 * e, 0]), pousa, sentado), cot, aoLongo, 0.24));
    const pun = q[JUNTA.punho + s];
    const rumo = unidade(mais(pun, cot, -1), frente);
    completa(JUNTA.mao, mais(pun, mesa !== null ? unidade([rumo[0], Math.min(0, rumo[1]) * 0.3, rumo[2]], frente) : rumo, 0.09 * e));
    completa(JUNTA.polegar, mais(mais(entre(pun, q[JUNTA.mao + s], 0.55), lado, (s ? -1 : 1) * 0.045 * e), frente, 0.012 * e));

    const qua = q[JUNTA.quadril + s];
    completa(JUNTA.joelho, outra(entre(mais([qua[0], qua[1] * 0.54, qua[2]], frente, 0.03), mais([qua[0], Math.min(qua[1], 0.52), qua[2]], frente, 0.42 * e), sentado), qua, aoLongo, 0.42));
    const joe = q[JUNTA.joelho + s];
    const perna = unidade(mais(joe, qua, -1), aoLongo);
    completa(JUNTA.tornozelo, outra([joe[0], Math.min(0.08, joe[1]), joe[2]], joe, unidade([perna[0], Math.min(0, perna[1]), perna[2]], aoLongo), 0.4));
    const tor = q[JUNTA.tornozelo + s];
    completa(JUNTA.pe, outra(mais([tor[0], Math.max(0.03, tor[1] - 0.05), tor[2]], frente, 0.17 * e), tor, unidade(mais([0, 1, 0], perna, 0.6), [0, 1, 0]), 0.17));
  }
  for (const j of q) j[1] = Math.max(0.02, j[1]);
  if (cama) for (const j of q) if (cama.emCima(j)) j[1] = Math.max(j[1], (cama.topo + 0.06) * deita);
  // Leitura ruim (coberta, notebook na frente) põe o quadril dentro do colchão: sobe o corpo todo, sem mudar a pose.
  const bacia = meio(JUNTA.quadril);
  const embaixo = moveis.find((m) => emCimaDe(m, bacia, -0.05) && servePraDeitar(m) && bacia[1] < m.max[1] + 0.1 && ombros[1] < m.max[1] + 0.5);
  if (embaixo && deita < 1) {
    const sobe = embaixo.max[1] + 0.1 - bacia[1];
    for (const j of q) j[1] += sobe;
    for (const j of q) if (emCimaDe(embaixo, j)) j[1] = Math.max(j[1], embaixo.max[1] + 0.06);
  }
  const maos = [0, 1].map((s) => (visto[JUNTA.mao + s] > 0.9 ? lerMao(p.corpo.pontos, s) : MAO_RELAXADA)) as [Mao, Mao];
  return { juntas: q, visto, escala: e, maos, porte: lerPorte(p.corpo.pontos) ?? undefined };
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
  const maos = a.maos && b.maos && (a.maos.map((m, s) => (a.visto[JUNTA.mao + s] < 0.5 ? b.maos![s] : m)) as [Mao, Mao]);
  return { ...a, juntas, visto, maos, porte: a.porte ?? b.porte };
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
const CONFIRMA_MS = 600;
/** Enquanto ninguém a vê ela pode ter andado: procura cada vez mais longe. */
const ANDA_M_POR_S = 1;
const RAIO_CEGO_MAX_M = 4;
/** Tempo de abrir ou fechar a mão: uma leitura errada não chega a aparecer. */
const MAO_S = 0.3;

export interface PessoaAcompanhada {
  id: number;
  esqueleto: Esqueleto;
  /** 0 a 1: aparece e some aos poucos. */
  presenca: number;
  vistaEm: number;
  /** Desde quando é vista: um engano do detector dura menos que `CONFIRMA_MS`. */
  desde: number;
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
  /** Há quanto cada junta é vista (0 a 1) e onde fica em relação aos ombros. */
  firme: number[];
  doOmbro: Ponto[];
  juntas: Junta[];
  /** Velocidade de cada junta desenhada. */
  anda: Ponto[];
  /** Uma diferença só ainda não é velocidade: pode ser salto do detector. */
  leituras: number;
  em: number;
  intervalo: number;
}

/** Junta que acabou de aparecer, ou que ninguém vê, vai devagar para o lugar: a pose não salta quando a leitura muda. */
const FIRMA_S = 0.4;
const COMPLETA_S = 0.5;
const meioDosOmbros = (j: Ponto[]) => entre(j[JUNTA.ombro], j[JUNTA.ombro + 1], 0.5);

function firmar(antes: Alvo, novo: Esqueleto, dt: number): Pick<Alvo, 'esqueleto' | 'firme' | 'doOmbro'> {
  const om = meioDosOmbros(novo.juntas);
  const firme = antes.firme.map((f, i) => Math.min(novo.visto[i] ?? 1, f + ((novo.visto[i] ?? 1) - f) * rumoA(dt, FIRMA_S)));
  const doOmbro = novo.juntas.map((n, i) => {
    const agora = mais(n, om, -1);
    return i < JUNTA.cotovelo || i === JUNTA.topo ? agora : entre(antes.doOmbro[i], agora, Math.max(rumoA(dt, COMPLETA_S), suave(firme[i], 0.4, 0.95)));
  });
  return { esqueleto: { ...novo, juntas: doOmbro.map((d) => mais(om, d)) }, firme, doOmbro };
}

/** Ganha velocidade aos poucos, mas freia na hora: senão o braço passaria do ponto em que parou. */
function frear(media: Ponto, agora: Ponto): Ponto {
  const t2 = media[0] ** 2 + media[1] ** 2 + media[2] ** 2;
  const k = t2 > 1e-6 ? (media[0] * agora[0] + media[1] * agora[1] + media[2] * agora[2]) / t2 : 0;
  return media.map((x) => x * Math.min(1, Math.max(0, k))) as Ponto;
}

function filtrar(antes: Alvo, lido: Esqueleto, agora: number): Alvo {
  const dt = Math.max(0.001, (agora - antes.em) / 1000);
  const { esqueleto: novo, firme, doOmbro } = firmar(antes, lido, dt);
  const juntas = novo.juntas.map((n, i) => {
    const { q, v, lida, embalo } = antes.juntas[i];
    const crua = n.map((x, k) => (x - lida[k]) / dt) as Ponto;
    const veloz = entre(v, n.map((x, k) => (x - q[k]) / dt) as Ponto, alfa(VELOCIDADE_HZ, dt));
    return { q: entre(q, n, alfa(PARADO_HZ + POR_VELOCIDADE * Math.max(0, tam(veloz) - TREMIDA), dt)), v: veloz, lida: n, embalo: antes.leituras < 2 ? embalo : frear(entre(embalo, crua, alfa(EMBALO_HZ, dt)), crua) };
  });
  const intervalo = Math.min(1000, dt * 1000);
  return { esqueleto: novo, firme, doOmbro, juntas, anda: antes.anda, leituras: antes.leituras + 1, em: agora, intervalo: antes.intervalo + (intervalo - antes.intervalo) * 0.3 };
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
        p = { id: this.proximo++, esqueleto: { ...a, porte: undefined, juntas: a.juntas.map((j) => [...j] as Ponto) }, presenca: 0, vistaEm: agora, desde: agora, cego: false };
        this.pessoas.push(p);
      }
      livres.delete(p);
      p.vistaEm = agora;
      p.roupa = juntarRoupa(p.roupa, a.roupa);
      p.esqueleto.porte = juntarPorte(p.esqueleto.porte, a.porte);
      const antes = p.cego ? undefined : this.alvos.get(p.id);
      p.cego = false;
      this.alvos.set(p.id, antes ? filtrar(antes, a, agora) : { esqueleto: a, firme: a.juntas.map((_, i) => a.visto[i] ?? 1), doOmbro: a.juntas.map((q) => mais(q, meioDosOmbros(a.juntas), -1)), juntas: a.juntas.map((q) => ({ q, v: [0, 0, 0], lida: q, embalo: [0, 0, 0] })), anda: a.juntas.map(() => [0, 0, 0]), leituras: 1, em: agora, intervalo: 100 });
      return p.id;
    });
  }

  /** Tira já, sem tratar como quem entrou num ponto cego. */
  esquecer(ids: number[]): void {
    for (const id of ids) {
      const i = this.pessoas.findIndex((p) => p.id === id);
      if (i >= 0) this.pessoas.splice(i, 1);
      this.alvos.delete(id);
    }
  }

  /** `semVisao`: nenhuma câmera enxerga este ponto agora. */
  andar(agora: number, semVisao: (cabeca: Ponto) => boolean = () => false): void {
    const dt = Math.min(0.2, Math.max(0, (agora - this.antes) / 1000));
    this.antes = agora;
    for (const p of [...this.pessoas]) {
      const sumiu = agora - p.vistaEm > SEGURA_MS;
      const certa = p.vistaEm - p.desde >= CONFIRMA_MS;
      p.cego = sumiu && certa && agora - p.vistaEm < CEGO_MS && semVisao(p.esqueleto.juntas[JUNTA.cabeca]);
      const meta = p.cego ? PRESENCA_CEGO : sumiu || !certa ? 0 : 1;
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
      const abre = rumoA(dt, MAO_S);
      p.esqueleto.maos = p.esqueleto.maos?.map((m, s) => {
        const n = alvo.esqueleto.maos?.[s] ?? MAO_RELAXADA;
        return { dobra: m.dobra + (n.dobra - m.dobra) * abre, aponta: m.aponta + (n.aponta - m.aponta) * abre };
      }) as [Mao, Mao] | undefined;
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
