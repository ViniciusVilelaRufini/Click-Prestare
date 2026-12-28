import { Ponto, cruz } from './cena';
import { Esqueleto, JUNTA } from './esqueleto';
import { dobrar } from './limites';
import { OSSOS } from './manequim';
import { entre, escalar, limitar, mais, rumoA, suave } from './vetor';

/** Parte do passo em que o pé fica plantado no chão. */
const APOIO = 0.58;
const TORNOZELO_M = 0.075;
const GIRO_DO_PE = 0.7;
/** Quadril abaixo disto: sentado, não anda. */
const SENTADO_M = 0.74;
/** Mais rápido que isto de um quadro para o outro não é andar: a pessoa foi reposicionada. */
const SALTO_M = 1;
/** Abaixo da primeira é tremida da leitura; da segunda em diante, passo inteiro. */
const ANDA_MS = [0.15, 0.45];
const VIRA_MS = 0.3;
/** Meia-volta em pouco mais de meio segundo. */
const VIRA_MAX = 5.5;

/** Do tornozelo ao ponto em que o pé se dobra, e a ponta do pé quando a sola está no chão. */
const PEITO_DO_PE_M = 0.13;
const PONTA_BAIXA = 0.3;

/**
 * O pé em cada ponto do passo, de 0 a 1: à frente do quadril, acima do chão (metros) e quanto a ponta aponta para baixo
 * (radianos). Pousa de calcanhar, assenta, e no fim do apoio gira sobre os dedos até sair do chão.
 */
function pe(fase: number, passo: number): { frente: number; sobe: number; ponta: number } {
  const [chega, sai] = [0.5 * passo, 0.5 * passo - 2 * passo * APOIO];
  const gira = (t: number) => ({ sobe: PEITO_DO_PE_M * Math.sin(t) + TORNOZELO_M * (Math.cos(t) - 1), avanca: PEITO_DO_PE_M * (1 - Math.cos(t)) + TORNOZELO_M * Math.sin(t) });
  if (fase < APOIO) {
    const k = fase / APOIO;
    const [calcanhar, dedos] = [-0.25 * (1 - suave(k, 0, 0.16)), GIRO_DO_PE * suave(k, 0.55, 1.1)];
    const g = gira(dedos);
    return { frente: chega + (sai - chega) * k + g.avanca, sobe: g.sobe - 0.05 * Math.sin(calcanhar), ponta: PONTA_BAIXA + dedos + calcanhar };
  }
  const u = (fase - APOIO) / (1 - APOIO);
  const g = gira(GIRO_DO_PE * suave(1, 0.55, 1.1));
  // Enquanto o pé vai, o corpo anda também: contado no chão, ele sai parado e chega parado.
  const corpo = 2 * passo * (1 - APOIO);
  const [de, k] = [sai + g.avanca, suave(u, 0, 0.88)];
  return { frente: de + (chega - de + corpo) * k - corpo * u, sobe: g.sobe * (1 - k) + 0.012 * k + 0.055 * Math.sin(Math.PI * u ** 1.25), ponta: PONTA_BAIXA + GIRO_DO_PE * (1 - suave(u, 0, 0.6)) - 0.25 * suave(u, 0.3, 1) };
}

/**
 * Faz a pessoa andar de verdade. Do que a câmera não vê (as pernas atrás da mesa; o corpo todo, quando só se sabe onde
 * ela pisa) o boneco dá passos no ritmo em que ela se desloca, com o pé plantado no chão, balança os braços e olha para
 * onde vai. O que a câmera vê não muda.
 */
export class Passada {
  private antes: { x: number; z: number; em: number } | null = null;
  private v = [0, 0];
  /** Para que lado o passo vai. */
  private vai = [0, 0];
  private fase = 0;
  private peso = 0;
  private rumo: number | null = null;
  private alvo = 0;
  private vira = 0;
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
      this.rumo ??= alvo;
      this.alvo = alvo;
    }
    if (this.rumo !== null) {
      // Vira com embalo, como um corpo: começa e termina devagar, e nunca gira mais rápido que uma pessoa.
      const falta = Math.atan2(Math.sin(this.alvo - this.rumo), Math.cos(this.alvo - this.rumo));
      const puxa = 1 - Math.exp(-dt * 14);
      this.vira += (limitar(falta * 6, -VIRA_MAX, VIRA_MAX) - this.vira) * puxa;
      this.rumo += this.vira * dt;
    }
    if (this.rumo !== null && this.semCorpo > 0.01) girar(q, this.rumo * this.semCorpo);
    if (!emPe) return { ...e, juntas: q };

    const escala = e.escala;
    const passo = Math.min(0.74, Math.max(0.32, 0.3 + 0.25 * veloz));
    this.fase = (this.fase + (veloz * dt) / (2 * passo * escala)) % 1;
    const lado = horizontal(mais(q[J.quadril + 1], q[J.quadril], -1), [0, 0, 1]);
    const frente = cruz([0, 1, 0], lado);
    // Quase parada, o passo encolhe: na meia-volta ele passa por zero em vez de trocar de lado de uma vez.
    const troca = rumoA(dt, 0.12);
    this.vai = this.vai.map((x, i) => x + (this.v[i] / Math.max(0.35, veloz) - x) * troca);
    const vai: Ponto = [this.vai[0], 0, this.vai[1]];
    const vez = [0, 1].map((s) => (this.fase + s / 2) % 1);
    const pes = vez.map((f) => pe(f, passo));
    const perna = 0.995 * (OSSOS.coxa + OSSOS.canela);
    // Mais baixo com os dois pés no chão, mais alto no meio do passo: é o sobe e desce de quem anda.
    const baixo = Math.sqrt(perna ** 2 - (0.5 * passo) ** 2);
    const alto = Math.min(perna - 0.004, baixo + 0.05);
    const altura = (TORNOZELO_M + (baixo + alto) / 2 - ((alto - baixo) / 2) * Math.cos(4 * Math.PI * (this.fase - (APOIO - 0.5) / 2))) * escala;
    // A bacia gira com a perna da frente e pende para a de apoio; os ombros fazem o contrário.
    const ginga = Math.cos(2 * Math.PI * vez[0]) * this.peso;
    const apoio = Math.sin(2 * Math.PI * (this.fase + 0.02)) * this.peso;
    for (const s of [0, 1]) {
      const [k, solta] = [s ? -1 : 1, 1 - (e.visto[J.quadril + s] ?? 0)];
      const quadril = q[J.quadril + s];
      const novo = mais(mais(quadril, frente, 0.016 * k * ginga * escala * solta), lado, -0.014 * apoio * escala * solta);
      novo[1] += 0.007 * k * apoio * escala * solta;
      q[J.quadril + s] = novo;
    }

    for (const s of [0, 1]) {
      const falta = (j: number) => 1 - (e.visto[j + s] ?? 0);
      const pernas = this.peso * falta(J.joelho);
      const quadril = q[J.quadril + s];
      if (pernas > 0.001) {
        const p = pes[s];
        const de: Ponto = [quadril[0], altura, quadril[2]];
        // Os pés pisam quase na mesma linha, mais juntos que os quadris.
        const junta = mais([de[0], (TORNOZELO_M + p.sobe) * escala, de[2]], lado, (s ? -1 : 1) * 0.045 * escala);
        const tornozelo = mais(junta, vai, p.frente * escala);
        const joelho = dobrar(de, tornozelo, OSSOS.coxa * escala, OSSOS.canela * escala, frente).meio;
        const ponta = mais(mais(tornozelo, frente, OSSOS.pe * Math.cos(p.ponta) * escala), [0, -1, 0], OSSOS.pe * Math.sin(p.ponta) * escala);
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
