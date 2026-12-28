import { Ponto, cruz } from './cena';
import { JUNTA } from './esqueleto';
import { escalar, entre, limitar, mais, suave, tam, unidade } from './vetor';

const J = JUNTA;
const CIMA: Ponto = [0, 1, 0];

/** Onde fica a junta do meio (joelho, cotovelo) e até onde a ponta chega, com ossos deste tamanho, dobrando para `para`. */
export function dobrar(de: Ponto, ate: Ponto, a: number, b: number, para: Ponto): { meio: Ponto; ponta: Ponto } {
  const d = mais(ate, de, -1);
  // Mais fechado que isto a carne da coxa ou do braço não deixa.
  const t = limitar(tam(d), 0.27 * (a + b), a + b - 0.001);
  const eixo = unidade(d, [0, -1, 0]);
  const anda = (a * a - b * b + t * t) / (2 * t);
  const fora = mais(para, eixo, -escalar(para, eixo));
  const lado = unidade(fora, unidade(cruz(eixo, [0.3, 0.1, 1]), CIMA));
  return { meio: mais(mais(de, eixo, anda), lado, Math.sqrt(Math.max(0, a * a - anda * anda))), ponta: mais(de, eixo, t) };
}

/** Quanto a junta do meio sai da linha entre as pontas. */
export function desvio(de: Ponto, meio: Ponto, ate: Ponto): Ponto {
  const d = mais(ate, de, -1);
  const m = mais(meio, de, -1);
  const t2 = escalar(d, d);
  return t2 < 1e-4 ? m : mais(m, d, -escalar(m, d) / t2);
}

/** Tronco do boneco: eixos e as meias medidas (de lado, de fundo) em cada altura, do ombro (0) à virilha (1). */
const TRONCO = [[0, 0.12, 0.075], [0.25, 0.155, 0.112], [0.62, 0.135, 0.1], [1, 0.165, 0.118], [1.15, 0.15, 0.1]];

/** Tira o ponto de dentro do tronco: de frente, sai para a frente; de lado, para o lado. `folga` = grossura do que se move. */
function foraDoTronco(p: Ponto, q: Ponto[], folga: number, e: number, porte: number): Ponto {
  const [om, ba] = [entre(q[J.ombro], q[J.ombro + 1], 0.5), entre(q[J.quadril], q[J.quadril + 1], 0.5)];
  const desce = mais(ba, om, -1);
  const t = tam(desce);
  const D = unidade(desce, [0, -1, 0]);
  const l = mais(q[J.ombro + 1], q[J.ombro], -1);
  const L = unidade(mais(l, D, -escalar(l, D)), [0, 0, 1]);
  const F = cruz(L, D);
  const d = mais(p, om, -1);
  const y = escalar(d, D) / t;
  const n = TRONCO.findIndex((v) => v[0] > y);
  if (y < 0 || n < 1) return p;
  const [a, b] = [TRONCO[n - 1], TRONCO[n]];
  const k = (y - a[0]) / (b[0] - a[0]);
  const [A, B] = [(a[1] + (b[1] - a[1]) * k) * porte * e + folga, (a[2] + (b[2] - a[2]) * k) * e + folga];
  const [x, z] = [escalar(d, L), escalar(d, F)];
  const r = Math.hypot(x / A, z / B);
  if (r >= 1) return p;
  const reto = (z > -0.03 * e ? 1 : -1) * B * Math.sqrt(1 - (x / A) ** 2);
  const beira = suave(r, 0.55, 0.95);
  const sai = r > 1e-3 ? 1 / r : 1;
  return mais(mais(p, L, (x * sai - x) * beira), F, reto + (z * sai - reto) * beira - z);
}

/** Tira o ponto de dentro de um osso com carne em volta; `senao` é para onde sai se estiver bem no meio. */
function foraDoOsso(p: Ponto, a: Ponto, b: Ponto, raio: number, senao: Ponto): Ponto {
  const d = mais(b, a, -1);
  const no = mais(a, d, limitar(escalar(mais(p, a, -1), d) / Math.max(1e-6, escalar(d, d)), 0, 1));
  const fora = mais(p, no, -1);
  const t = tam(fora);
  return t >= raio ? p : mais(no, unidade(mais(unidade(fora, senao), senao, 0.6 * (1 - t / raio)), senao), raio);
}

/** Os dois pontos mais próximos entre os antebraços, de 0 (cotovelo) a 1 (punho). */
function maisPerto(a: Ponto, b: Ponto, c: Ponto, d: Ponto): { s: number; t: number; longe: number } {
  const [u, v, w] = [mais(b, a, -1), mais(d, c, -1), mais(a, c, -1)];
  const [uu, uv, vv, uw, vw] = [escalar(u, u), escalar(u, v), escalar(v, v), escalar(u, w), escalar(v, w)];
  const det = uu * vv - uv * uv;
  let s = det > 1e-7 ? limitar((uv * vw - vv * uw) / det, 0, 1) : 0.5;
  const t = limitar((uv * s + vw) / Math.max(1e-7, vv), 0, 1);
  s = limitar((uv * t - uw) / Math.max(1e-7, uu), 0, 1);
  return { s, t, longe: tam(mais(mais(a, u, s), mais(c, v, t), -1)) };
}

export interface Ossos {
  braco: number;
  antebraco: number;
  coxa: number;
  canela: number;
}

/**
 * Braços dentro do que um corpo faz: o cotovelo não dobra ao contrário e a mão não atravessa tronco, cabeça, coxa nem o
 * outro braço. Recebe o boneco já montado e só mexe no que passa do limite; o tamanho dos ossos não muda.
 */
export function limitarBracos(q: Ponto[], ossos: Ossos, e: number, porte = 1): void {
  const frente = cruz(unidade(mais(entre(q[J.ombro], q[J.ombro + 1], 0.5), entre(q[J.quadril], q[J.quadril + 1], 0.5), -1), CIMA), unidade(mais(q[J.ombro + 1], q[J.ombro], -1), [0, 0, 1]));
  const rosto = mais(q[J.cabeca], unidade(mais(q[J.nariz], q[J.cabeca], -1), frente), 0.035 * e);
  const levar = (s: number, punho: Ponto, para: Ponto) => {
    const [o, k, p, m, d] = [J.ombro, J.cotovelo, J.punho, J.mao, J.polegar].map((j) => j + s);
    const novo = dobrar(q[o], punho, ossos.braco * e, ossos.antebraco * e, para);
    const anda = mais(novo.ponta, q[p], -1);
    [q[k], q[p], q[m], q[d]] = [novo.meio, novo.ponta, mais(q[m], anda), mais(q[d], anda)];
  };
  const para = (s: number) => {
    const o = q[J.ombro + s];
    const p = q[J.punho + s];
    const sai = desvio(o, q[J.cotovelo + s], p);
    // Mão abaixo do ombro e cotovelo para a frente: a câmera errou a profundidade. Com a mão no alto, isso é normal.
    const erro = escalar(sai, frente) * suave(o[1] - p[1], 0.26 * e, 0.42 * e);
    return erro > 0 ? mais(mais(sai, frente, -erro), frente, -0.02 * e) : sai;
  };
  for (let volta = 0; volta < 4; volta++) {
    let mexeu = false;
    for (const s of [0, 1]) {
      const fora = (p: Ponto, folga: number) => {
        let r = foraDoTronco(p, q, folga * e, e, porte);
        r = foraDoOsso(r, rosto, q[J.cabeca], (0.098 + folga) * e, frente);
        for (const c of [0, 1]) r = foraDoOsso(r, q[J.quadril + c], q[J.joelho + c], (0.066 + folga) * e, mais(frente, CIMA));
        // A mão pousa por cima do outro braço.
        return foraDoOsso(r, q[J.ombro + 1 - s], q[J.cotovelo + 1 - s], (0.044 + folga) * e, frente);
      };
      const [cot, pun, mao] = [q[J.cotovelo + s], q[J.punho + s], q[J.mao + s]];
      const no = entre(cot, pun, 0.5);
      const passos = [mais(fora(pun, 0.03), pun, -1), mais(fora(mao, 0.03), mao, -1), mais(foraDoTronco(no, q, 0.036 * e, e, porte), no, -1)];
      const maior = passos.reduce((a, b) => (tam(b) > tam(a) ? b : a));
      const abre = mais(foraDoTronco(cot, q, 0.03 * e, e, porte), cot, -1);
      const sai = para(s);
      const virou = tam(mais(sai, desvio(q[J.ombro + s], cot, pun), -1)) > 1e-4;
      if (tam(maior) < 5e-4 && tam(abre) < 5e-4 && !virou) continue;
      mexeu = true;
      levar(s, mais(pun, maior), mais(sai, abre, 2));
    }
    const p = maisPerto(q[J.cotovelo], q[J.punho], q[J.cotovelo + 1], q[J.punho + 1]);
    const falta = 0.074 * e - p.longe;
    if (falta > 5e-4) {
      mexeu = true;
      // Sai o braço que já está mais à frente.
      const [a, b] = [entre(q[J.cotovelo], q[J.punho], p.s), entre(q[J.cotovelo + 1], q[J.punho + 1], p.t)];
      const s = escalar(mais(a, b, -1), frente) >= 0 ? 0 : 1;
      const no = s ? p.t : p.s;
      levar(s, mais(q[J.punho + s], frente, (falta + 0.004) * Math.min(1, no * 1.5)), mais(para(s), frente, 1.5 * falta * (1 - no)));
    }
    if (!mexeu) break;
  }
  abracar(q, frente, e);
}

/** Braços cruzados: a mão de fora pousa no outro braço e a de dentro fica por trás dele, em vez de sobrar no ar. */
function abracar(q: Ponto[], frente: Ponto, e: number): void {
  const p = maisPerto(q[J.cotovelo], q[J.punho], q[J.cotovelo + 1], q[J.punho + 1]);
  const cruza = (1 - suave(p.longe, 0.09 * e, 0.13 * e)) * suave(Math.min(p.s, p.t), 0.05, 0.25) * (1 - suave(Math.max(p.s, p.t), 0.85, 1));
  if (cruza < 0.01) return;
  const fora = escalar(mais(q[J.punho], q[J.punho + 1], -1), frente) >= 0 ? 0 : 1;
  for (const s of [0, 1]) {
    const [pun, mao, pol] = [J.punho, J.mao, J.polegar].map((j) => j + s);
    const [o, k] = [q[J.ombro + 1 - s], q[J.cotovelo + 1 - s]];
    const alvo = mais(entre(o, k, s === fora ? 0.7 : 0.85), frente, (s === fora ? 0.075 : -0.075) * e);
    const t = tam(mais(q[mao], q[pun], -1));
    const novo = mais(q[pun], unidade(entre(mais(q[mao], q[pun], -1), mais([0, 0, 0], unidade(mais(alvo, q[pun], -1), frente), t), cruza), frente), t);
    q[pol] = mais(q[pol], mais(novo, q[mao], -1), 0.5);
    q[mao] = novo;
  }
}

const VIRA_MAX = 1.35;
const CABECEIO = [-1.05, 0.8];
/** Pescoço de gente: a cabeça não passa do ombro nem dobra para trás do corpo. */
export function limitarCabeca(q: Ponto[], tamanho: number): void {
  const U = unidade(mais(entre(q[J.ombro], q[J.ombro + 1], 0.5), entre(q[J.quadril], q[J.quadril + 1], 0.5), -1), CIMA);
  const L = unidade(mais(q[J.ombro + 1], q[J.ombro], -1), [0, 0, 1]);
  const F = cruz(U, L);
  const olha = unidade(mais(q[J.nariz], q[J.cabeca], -1), F);
  const [vira, sobe] = [Math.atan2(escalar(olha, L), escalar(olha, F)), Math.asin(limitar(escalar(olha, U), -1, 1))];
  const [v, s] = [limitar(vira, -VIRA_MAX, VIRA_MAX), limitar(sobe, CABECEIO[0], CABECEIO[1])];
  if (v === vira && s === sobe) return;
  const novo = mais(mais(mais([0, 0, 0], L, Math.sin(v) * Math.cos(s)), F, Math.cos(v) * Math.cos(s)), U, Math.sin(s));
  q[J.nariz] = mais(q[J.cabeca], novo, tamanho);
  q[J.topo] = mais(q[J.cabeca], unidade(mais(U, novo, -escalar(U, novo)), U), tamanho);
}
