import { Ponto, cruz } from './cena';
import { Esqueleto, JUNTA } from './esqueleto';
import { OSSOS } from './manequim';

/** Parte do passo em que o pé fica plantado no chão. */
const APOIO = 0.58;
const TORNOZELO_M = 0.075;
/** Quadril abaixo disto: sentado, não anda. */
const SENTADO_M = 0.74;
/** Mais rápido que isto de um quadro para o outro não é andar: a pessoa foi reposicionada. */
const SALTO_M = 1;
/** Abaixo da primeira é tremida da leitura; da segunda em diante, passo inteiro. */
const ANDA_MS = [0.15, 0.45];
const VIRA_MS = 0.3;

const mais = (a: Ponto, b: Ponto, k = 1): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const entre = (a: Ponto, b: Ponto, k: number): Ponto => mais(a, mais(b, a, -1), k);
const escalar = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const suave = (x: number, a = 0, b = 1) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rumoA = (dt: number, tempo: number) => 1 - Math.exp(-dt / tempo);

/** Onde está o pé (à frente do quadril e acima do chão, em metros) em cada ponto do passo, de 0 a 1. */
function pe(fase: number, alcance: number): { frente: number; sobe: number; ponta: number } {
  if (fase < APOIO) {
    const k = fase / APOIO;
    const sobe = 0.06 * suave(k, 0.65, 1); // o calcanhar sai antes da ponta
    return { frente: alcance * (1 - 2 * k), sobe, ponta: -sobe };
  }
  const u = (fase - APOIO) / (1 - APOIO);
  return { frente: alcance * (2 * suave(u) - 1), sobe: 0.06 * (1 - u) + 0.08 * Math.sin(Math.PI * u), ponta: 0.03 * u - 0.06 * (1 - u) };
}

/**
 * Faz a pessoa andar de verdade. Do que a câmera não vê (as pernas atrás da mesa; o corpo todo, quando só se sabe onde
 * ela pisa) o boneco dá passos no ritmo em que ela se desloca, com o pé plantado no chão, balança os braços e olha para
 * onde vai. O que a câmera vê não muda.
 */
export class Passada {
  private antes: { x: number; z: number; em: number } | null = null;
  private v = [0, 0];
  private fase = 0;
  private peso = 0;
  private rumo: number | null = null;
  /** 1 = só se sabe onde ela pisa: o corpo inteiro vira para onde anda. */
  private semCorpo = 0;

  mexer(e: Esqueleto, agora: number): Esqueleto {
    const q = e.juntas.map((j) => [...j] as Ponto);
    const J = JUNTA;
    const [x, z] = [(q[J.ombro][0] + q[J.ombro + 1][0]) / 2, (q[J.ombro][2] + q[J.ombro + 1][2]) / 2];
    const antes = this.antes;
    const dt = antes ? Math.min(0.2, Math.max(0.001, (agora - antes.em) / 1000)) : 0;
    this.antes = { x, z, em: agora };
    const cego = e.visto.every((v) => v === 0);
    if (!antes) this.semCorpo = cego ? 1 : 0;
    else {
      const [dx, dz] = [x - antes.x, z - antes.z];
      const andou = Math.hypot(dx, dz) < SALTO_M;
      const k = rumoA(dt, 0.25);
      this.v = this.v.map((v, i) => v + ((andou ? [dx, dz][i] / dt : 0) - v) * k);
      this.semCorpo += ((cego ? 1 : 0) - this.semCorpo) * rumoA(dt, 0.3);
    }
    const veloz = Math.hypot(this.v[0], this.v[1]);
    const emPe = (q[J.quadril][1] + q[J.quadril + 1][1]) / 2 >= SENTADO_M;
    this.peso += ((emPe ? suave(veloz, ANDA_MS[0], ANDA_MS[1]) : 0) - this.peso) * rumoA(dt, 0.15);

    if (veloz > VIRA_MS && emPe) {
      const alvo = Math.atan2(this.v[1], this.v[0]);
      const falta = this.rumo === null ? alvo : alvo - this.rumo;
      this.rumo = (this.rumo ?? 0) + Math.atan2(Math.sin(falta), Math.cos(falta)) * (this.rumo === null ? 1 : rumoA(dt, 0.2));
    }
    if (this.rumo !== null && this.semCorpo > 0.01) girar(q, this.rumo * this.semCorpo);
    if (!emPe) return { ...e, juntas: q };

    const escala = e.escala;
    const passo = Math.min(0.72, Math.max(0.35, 0.32 + 0.26 * veloz)) * escala;
    this.fase = (this.fase + (veloz * dt) / (2 * passo)) % 1;
    const lado = horizontal(mais(q[J.quadril + 1], q[J.quadril], -1), [0, 0, 1]);
    const frente = cruz([0, 1, 0], lado);
    const vai = veloz > 0.05 ? ([this.v[0] / veloz, 0, this.v[1] / veloz] as Ponto) : frente;
    const vez = [0, 1].map((s) => (this.fase + s / 2) % 1);
    const pes = vez.map((f) => pe(f, passo * APOIO));
    const perna = 0.985 * (OSSOS.coxa + OSSOS.canela) * escala;
    // Mais baixo com os dois pés no chão, mais alto no meio do passo: é o sobe e desce de quem anda.
    const [baixo, alto] = [Math.sqrt(perna ** 2 - (passo * APOIO) ** 2), perna - 0.012 * escala];
    const altura = TORNOZELO_M * escala + (baixo + alto) / 2 - ((alto - baixo) / 2) * Math.cos(4 * Math.PI * (this.fase - (APOIO - 0.5) / 2));

    for (const s of [0, 1]) {
      const falta = (j: number) => 1 - (e.visto[j + s] ?? 0);
      const pernas = this.peso * falta(J.joelho);
      const quadril = q[J.quadril + s];
      if (pernas > 0.001) {
        const p = pes[s];
        const de: Ponto = [quadril[0], altura, quadril[2]];
        const tornozelo = mais([de[0], (TORNOZELO_M + p.sobe) * escala, de[2]], vai, p.frente);
        const joelho = dobrar(de, tornozelo, OSSOS.coxa * escala, OSSOS.canela * escala, frente);
        const ponta = mais([tornozelo[0], Math.max(0.02, tornozelo[1] - 0.05 * escala + p.ponta * escala), tornozelo[2]], frente, 0.17 * escala);
        // Tudo a partir do mesmo quadril: misturar com a pose parada não muda o tamanho da perna.
        quadril[1] += (altura - quadril[1]) * this.peso * falta(J.quadril);
        const desce = quadril[1] - altura;
        q[J.joelho + s] = entre(q[J.joelho + s], mais(joelho, [0, desce, 0]), pernas);
        q[J.tornozelo + s] = entre(q[J.tornozelo + s], mais(tornozelo, [0, desce, 0]), this.peso * falta(J.tornozelo));
        q[J.pe + s] = entre(q[J.pe + s], mais(ponta, [0, desce, 0]), this.peso * falta(J.pe));
      }
      // O braço vai para trás quando a perna do mesmo lado vai para a frente.
      const balanco = -Math.cos(2 * Math.PI * vez[s]) * (0.12 + 0.3 * Math.min(1.4, veloz / 1.3)) * this.peso;
      const respira = 0.025 * Math.sin(agora / 900 + s * 1.7);
      const braco = Math.max(this.peso, this.semCorpo);
      const ombro = q[J.ombro + s];
      ombro[0] += frente[0] * balanco * 0.08 * falta(J.ombro);
      ombro[2] += frente[2] * balanco * 0.08 * falta(J.ombro);
      const reto = (ang: number): Ponto => mais([frente[0] * Math.sin(ang), -Math.cos(ang), frente[2] * Math.sin(ang)], lado, (s ? 1 : -1) * 0.09);
      const a = balanco + respira;
      const cotovelo = mais(ombro, reto(a), OSSOS.braco * escala);
      const dobra = a + 0.22 + 0.5 * Math.max(0, balanco) + 0.5 * suave(veloz, 1.8, 3.5);
      const punho = mais(cotovelo, reto(dobra), OSSOS.antebraco * escala);
      const mao = mais(punho, reto(dobra + 0.1), OSSOS.mao * escala);
      const polegar = mais(mais(punho, reto(dobra), 0.05 * escala), frente, 0.04 * escala);
      for (const [j, novo] of [[J.cotovelo, cotovelo], [J.punho, punho], [J.mao, mao], [J.polegar, polegar]] as [number, Ponto][]) q[j + s] = entre(q[j + s], novo, braco * falta(j));
      joelhoParaFrente(q, s, frente);
    }
    return { ...e, juntas: q };
  }
}

function horizontal(a: Ponto, senao: Ponto): Ponto {
  const t = Math.hypot(a[0], a[2]);
  return t > 0.03 ? [a[0] / t, 0, a[2] / t] : senao;
}

/** Gira o corpo todo em torno da cabeça. */
function girar(q: Ponto[], angulo: number): void {
  const [cx, , cz] = q[JUNTA.cabeca];
  const [c, s] = [Math.cos(angulo), Math.sin(angulo)];
  for (const j of q) {
    const [x, z] = [j[0] - cx, j[2] - cz];
    j[0] = cx + x * c - z * s;
    j[2] = cz + x * s + z * c;
  }
}

/** Onde fica o joelho entre o quadril e o tornozelo, com ossos deste tamanho, dobrando para `para`. */
function dobrar(de: Ponto, ate: Ponto, coxa: number, canela: number, para: Ponto): Ponto {
  const d = mais(ate, de, -1);
  const t = Math.min(coxa + canela - 0.001, Math.max(0.05, Math.hypot(...d)));
  const eixo = d.map((v) => v / t) as Ponto;
  const anda = (coxa ** 2 - canela ** 2 + t ** 2) / (2 * t);
  const fora = mais(para, eixo, -escalar(para, eixo));
  return mais(mais(de, eixo, anda), fora, Math.sqrt(Math.max(0, coxa ** 2 - anda ** 2)) / Math.max(0.05, Math.hypot(...fora)));
}

/** Joelho não dobra para trás: quando a leitura diz isso, a câmera errou a profundidade. */
function joelhoParaFrente(q: Ponto[], s: number, frente: Ponto): void {
  const [de, joelho, ate] = [q[JUNTA.quadril + s], q[JUNTA.joelho + s], q[JUNTA.tornozelo + s]];
  const d = mais(ate, de, -1);
  const t2 = escalar(d, d);
  if (t2 < 0.01) return;
  const fora = mais(mais(joelho, de, -1), d, -escalar(mais(joelho, de, -1), d) / t2);
  const erro = escalar(fora, frente);
  if (erro < 0) q[JUNTA.joelho + s] = mais(joelho, frente, -erro);
}
