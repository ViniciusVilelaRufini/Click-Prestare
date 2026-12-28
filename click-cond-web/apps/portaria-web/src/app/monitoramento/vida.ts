import { Ponto, cruz } from './cena';
import { JUNTA } from './esqueleto';
import { desvio, dobrar } from './limites';
import { OSSOS, SOLA_M } from './manequim';
import { entre, mais, rumoA, suave, tam, unidade } from './vetor';

const J = JUNTA;
/** Pé até esta altura está pisando. */
const PISA_M = 0.03;
/** O corpo saiu isto de cima do pé: hora de dar um passo. Já parado, acerta também a sobra menor; abaixo disso é tremida. */
const SOLTA_M = 0.065;
const ACERTA_M = 0.035;
/** Pé que ainda vem nesta velocidade não pousou. */
const POUSA_MS = 0.5;
const PASSO_S = [0.18, 0.32];
const ERGUE_M = 0.05;
/** De um quadro para o outro, mais que isto não é andar: a pessoa foi reposicionada. */
const SALTO_M = 0.8;
const RESPIRA_S = 4.2;
const CIMA: Ponto = [0, 1, 0];

interface Pe {
  /** Onde a sola está presa. */
  preso: Ponto | null;
  /** Diferença entre o pé desenhado e o da pose. */
  falta: Ponto;
  passo: { de: Ponto; anda: number; dura: number } | null;
  alvo: Ponto | null;
}

const giro = (a: Ponto) => Math.atan2(a[2], a[0]);
const noChao = (a: Ponto): Ponto => [a[0], 0, a[2]];

/**
 * O que um corpo faz sem ninguém mandar: respira, troca o peso de perna e mantém o pé preso onde pisou. São milímetros,
 * nunca um gesto que a câmera não viu. Quando o corpo sai de cima do pé, ele dá um passo em vez de escorregar.
 */
export class Vida {
  private antes: { peito: Ponto; em: number } | null = null;
  private pes: Pe[] = [];
  private veloz = 0;
  /** 1 = parado há um tempo. */
  private calma = 0;
  /** Quanto o peito está cheio, de -1 a 1. */
  peito = 0;

  constructor(private readonly fase = Math.random() * 60) {}

  viver(q: Ponto[], e: number, agora: number): Ponto[] {
    const r = q.map((j) => [...j] as Ponto);
    const peito = entre(q[J.ombro], q[J.ombro + 1], 0.5);
    const dt = this.antes ? Math.min(0.2, Math.max(0, (agora - this.antes.em) / 1000)) : 0;
    const andou = this.antes ? tam(noChao(mais(peito, this.antes.peito, -1))) : 0;
    this.antes = { peito, em: agora };
    if (!this.pes.length || andou > SALTO_M) this.pes = [0, 1].map(() => ({ preso: null, falta: [0, 0, 0], passo: null, alvo: null }));
    if (dt > 0) this.veloz += (Math.min(3, andou / dt) - this.veloz) * rumoA(dt, 0.15);
    this.calma += (1 - suave(this.veloz, 0.05, 0.25) - this.calma) * rumoA(dt, 0.6);

    const t = agora / 1000 + this.fase;
    // Enche mais depressa do que esvazia.
    const ciclo = (t / RESPIRA_S) % 1;
    this.peito = ciclo < 0.4 ? -Math.cos((Math.PI * ciclo) / 0.4) : Math.cos((Math.PI * (ciclo - 0.4)) / 0.6);
    for (const j of [J.ombro, J.cotovelo, J.punho, J.mao, J.polegar]) for (const s of [0, 1]) r[j + s][1] += 0.0035 * e * this.peito;

    const bacia = entre(q[J.quadril], q[J.quadril + 1], 0.5);
    const emPe = suave(bacia[1] - Math.max(q[J.joelho][1], q[J.joelho + 1][1]), 0.25 * e, 0.36 * e);
    const lado = unidade(noChao(mais(q[J.quadril + 1], q[J.quadril], -1)), [0, 0, 1]);
    const peso = this.calma * emPe * e * (Math.sin((2 * Math.PI * t) / 11) + 0.4 * Math.sin((2 * Math.PI * t) / 6.3));
    for (const s of [0, 1]) {
      r[J.quadril + s] = mais(r[J.quadril + s], lado, 0.013 * peso);
      // O lado que descansa desce um pouco, e o joelho dele solta.
      r[J.quadril + s][1] -= 0.006 * Math.max(0, (s ? -1 : 1) * peso);
    }
    this.pisar(r, q, e, dt);
    return r;
  }

  private pisar(r: Ponto[], q: Ponto[], e: number, dt: number): void {
    const dura = PASSO_S[1] + (PASSO_S[0] - PASSO_S[1]) * suave(this.veloz, 0.3, 1.2);
    for (const s of [0, 1]) {
      const [pe, outro] = [this.pes[s], this.pes[1 - s]];
      const alvo = q[J.tornozelo + s];
      const ponta = mais(q[J.pe + s], alvo, -1);
      const aponta = giro(ponta);
      const piso = noChao(alvo);
      let [vira, ergue] = [0, 0];
      const veloz = pe.alvo && dt > 0 ? tam(mais(piso, pe.alvo, -1)) / dt : 0;
      pe.alvo = piso;
      if (alvo[1] > (SOLA_M + PISA_M) * e || (!pe.preso && veloz > POUSA_MS)) {
        // A própria pose ergueu o pé: só apaga a diferença que restou.
        [pe.preso, pe.passo] = [null, null];
        pe.falta = pe.falta.map((v) => v * (1 - rumoA(dt, 0.08))) as Ponto;
        vira = pe.falta[1];
      } else {
        pe.preso ??= [piso[0] + pe.falta[0], aponta + pe.falta[1], piso[2] + pe.falta[2]];
        const torce = Math.atan2(Math.sin(pe.preso[1] - aponta), Math.cos(pe.preso[1] - aponta));
        const longe = Math.hypot(pe.preso[0] - piso[0], pe.preso[2] - piso[2]) + 0.12 * Math.abs(torce);
        const solta = SOLTA_M + (ACERTA_M - SOLTA_M) * suave(this.calma, 0.5, 0.9);
        if (!pe.passo && longe > solta * e && (!outro.passo || longe > 0.3 * e)) pe.passo = { de: [pe.preso[0], aponta + torce, pe.preso[2]], anda: 0, dura: dura + 0.35 * Math.max(0, longe - 0.15 * e) };
        vira = torce;
        if (pe.passo) {
          pe.passo.anda = Math.min(1, pe.passo.anda + dt / pe.passo.dura);
          const [k, de] = [suave(pe.passo.anda), pe.passo.de];
          vira = Math.atan2(Math.sin(de[1] - aponta), Math.cos(de[1] - aponta)) * (1 - k);
          pe.preso = [de[0] + (piso[0] - de[0]) * k, aponta + vira, de[2] + (piso[2] - de[2]) * k];
          ergue = ERGUE_M * e * Math.sin(Math.PI * pe.passo.anda) * suave(tam(noChao(mais(de, piso, -1))), 0, SOLTA_M * e);
          if (pe.passo.anda >= 1) pe.passo = null;
        }
        pe.falta = [pe.preso[0] - piso[0], vira, pe.preso[2] - piso[2]];
      }
      const de = r[J.quadril + s];
      const para = desvio(q[J.quadril + s], q[J.joelho + s], alvo);
      const lado = unidade(noChao(mais(q[J.quadril + 1], q[J.quadril], -1)), [0, 0, 1]);
      const frente = cruz(CIMA, lado);
      const fica: Ponto = [alvo[0] + pe.falta[0], alvo[1] + ergue, alvo[2] + pe.falta[2]];
      const novo = dobrar(de, fica, OSSOS.coxa * e, OSSOS.canela * e, mais(para, frente, 0.01 * e));
      // Perna esticada um fio além do osso não se nota; pé que escorrega, sim.
      if (tam(mais(fica, novo.ponta, -1)) < 0.012 * e) novo.ponta = fica;
      [r[J.joelho + s], r[J.tornozelo + s]] = [novo.meio, novo.ponta];
      const [c, n] = [Math.cos(vira), Math.sin(vira)];
      r[J.pe + s] = mais(novo.ponta, [ponta[0] * c - ponta[2] * n, ponta[1], ponta[2] * c + ponta[0] * n]);
    }
  }
}
