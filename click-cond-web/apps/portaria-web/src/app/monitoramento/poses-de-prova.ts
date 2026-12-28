import { CameraCalibrada, Ponto, baseDaCamera, cruz, noQuadroDaCamera } from './cena';
import { TRACOS } from './cabeca';
import type { PessoaNaCena, PontoCorpo } from './corpo';

/**
 * Só para os testes: uma pessoa inventada, em qualquer pose, do jeito que o detector a entregaria (33 pontos). Nenhuma
 * imagem de ninguém é usada. Medidas em metros: direita da pessoa, para cima, para a frente. Pares: esquerda e direita.
 */
export interface PoseDeProva {
  bacia?: Ponto;
  /** Inclinação do tronco para a frente e para a direita, em radianos. */
  inclina?: [number, number];
  /** Punhos a partir do meio dos ombros, sem a inclinação. */
  punhos?: [Ponto, Ponto];
  /** Para onde aponta cada cotovelo. */
  cotovelos?: [Ponto, Ponto];
  tornozelos?: [Ponto, Ponto];
  joelhos?: [Ponto, Ponto];
  /** Giro (para a direita) e queda (para a frente) da cabeça. */
  cabeca?: [number, number];
  mao?: 'relaxada' | 'aberta' | 'fechada' | 'aponta';
  /** Para onde vão os dedos; sem isto, seguem o antebraço. */
  dedos?: [Ponto, Ponto];
  escondidos?: number[];
  lugar?: [number, number];
  /** Para onde a pessoa olha: 0 = +x. */
  giro?: number;
  ombros?: number;
}

const mais = (a: Ponto, b: Ponto, k = 1): Ponto => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const em = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const uni = (a: Ponto): Ponto => a.map((v) => v / Math.max(1e-6, Math.hypot(...a))) as Ponto;

/** Dois ossos do tamanho certo entre `de` e `ate`; a ponta pode ficar aquém se estiver longe demais. */
function doisOssos(de: Ponto, ate: Ponto, a: number, b: number, para: Ponto): [Ponto, Ponto] {
  const d = mais(ate, de, -1);
  const t = Math.min(a + b - 0.002, Math.hypot(...d));
  const eixo = uni(d);
  const x = (a * a - b * b + t * t) / (2 * t);
  return [mais(mais(de, eixo, x), uni(mais(para, eixo, -em(para, eixo))), Math.sqrt(Math.max(0, a * a - x * x))), mais(de, eixo, t)];
}

/** Os 33 pontos do corpo, em metros na cena. */
export function pontosNaCena(p: PoseDeProva): Ponto[] {
  const bacia = p.bacia ?? [0, 0.93, 0];
  const [frente, lado] = p.inclina ?? [0, 0];
  const U: Ponto = uni([Math.sin(lado), Math.cos(frente) * Math.cos(lado), Math.sin(frente)]);
  const D: Ponto = uni(mais([1, 0, 0], U, -U[0]));
  const F = uni([D[1] * U[2] - D[2] * U[1], D[2] * U[0] - D[0] * U[2], D[0] * U[1] - D[1] * U[0]]);
  const noTronco = (o: Ponto, [d, u, f]: Ponto): Ponto => mais(mais(mais(o, D, d), U, u), F, f);
  const om = mais(bacia, U, 0.49);
  const q: Ponto[] = Array.from({ length: 33 }, () => [0, 0, 0]);
  const [vira, cai] = p.cabeca ?? [0, 0];
  const cab = noTronco(om, [0, 0.2, 0.04]);
  TRACOS.forEach(([d, u, f], i) => {
    // Aqui os traços vêm na ordem do detector: a orelha 7 é a esquerda.
    const [u2, f2] = [u * Math.cos(cai) - f * Math.sin(cai), f * Math.cos(cai) + u * Math.sin(cai)];
    q[i] = noTronco(cab, [d * Math.cos(vira) + f2 * Math.sin(vira), u2, f2 * Math.cos(vira) - d * Math.sin(vira)]);
  });
  const larg = p.ombros ?? 0.36;
  for (const s of [0, 1]) {
    const k = s ? 1 : -1;
    const ombro = (q[11 + s] = noTronco(om, [(k * larg) / 2, 0, 0]));
    const alvo = noTronco(om, p.punhos?.[s] ?? [k * 0.24, -0.5, 0.06]);
    const [cot, pun] = doisOssos(ombro, alvo, 0.275, 0.245, p.cotovelos?.[s] ?? [k * 0.3, -0.3, -1]);
    [q[13 + s], q[15 + s]] = [cot, pun];
    const dedo = uni(p.dedos?.[s] ?? mais(pun, cot, -1));
    // De lado para os dedos, na palma: o polegar para a frente e para dentro.
    const polegar = uni(mais([-k * 0.5, 0.4, 0.8], dedo, -em([-k * 0.5, 0.4, 0.8], dedo)));
    const [ind, min, pol, abre] = { relaxada: [0.09, 0.08, 0.05, 1], aberta: [0.115, 0.105, 0.06, 1.35], fechada: [0.055, 0.05, 0.035, 0.7], aponta: [0.12, 0.058, 0.04, 0.8] }[p.mao ?? 'relaxada'];
    q[17 + s] = mais(mais(pun, dedo, min), polegar, -0.028 * abre);
    q[19 + s] = mais(mais(pun, dedo, ind), polegar, 0.028 * abre);
    q[21 + s] = mais(mais(pun, dedo, pol), polegar, 0.04 * abre);
    const quadril = (q[23 + s] = mais(bacia, D, k * 0.1));
    const [joe, tor] = doisOssos(quadril, p.tornozelos?.[s] ?? [k * 0.11, 0.08, 0], 0.42, 0.41, p.joelhos?.[s] ?? [k * 0.1, 0, 1]);
    [q[25 + s], q[27 + s]] = [joe, tor];
    q[29 + s] = mais(tor, [0, -0.04, -0.05]);
    q[31 + s] = mais(tor, [k * 0.03, -0.05, 0.16]);
  }
  const [c, s] = [Math.cos(p.giro ?? 0), Math.sin(p.giro ?? 0)];
  const [x, z] = p.lugar ?? [0, 0];
  return q.map(([d, u, f]) => [x + f * c - d * s, u, z + f * s + d * c]);
}

/** A pessoa vista por esta câmera. `ruido` treme cada ponto, em metros. */
export function pessoaDeProva(p: PoseDeProva, c: CameraCalibrada, ruido: () => number = () => 0): PessoaNaCena {
  const q = pontosNaCena(p).map((v) => v.map((x) => x + ruido()) as Ponto);
  const base = baseDaCamera(c);
  const quadril = mais(q[23], mais(q[24], q[23], -1), 0.5);
  const pontos: PontoCorpo[] = q.map((v, i) => {
    const d = mais(v, quadril, -1);
    const [x, y] = noQuadroDaCamera(v, c) ?? [-1, -1];
    return { x, y, m: [em(d, base.direita), -em(d, base.cima), em(d, base.frente)], visivel: p.escondidos?.includes(i) ? 0.05 : 0.95 };
  });
  const [xs, ys] = [pontos.map((v) => v.x), pontos.map((v) => v.y)];
  return { de: 'webcam', corpo: { pontos, caixa: { esq: Math.min(...xs), dir: Math.max(...xs), topo: Math.min(...ys), base: Math.max(...ys) } }, p: quadril, escala: 1 };
}

const SENTADA: PoseDeProva = { bacia: [0, 0.5, 0], tornozelos: [[-0.13, 0.08, 0.42], [0.13, 0.08, 0.42]], joelhos: [[-0.05, 1, 0.3], [0.05, 1, 0.3]] };
export const POSES: Record<string, PoseDeProva> = {
  parado: {},
  'mãos na cintura': { punhos: [[-0.17, -0.42, 0.06], [0.17, -0.42, 0.06]], cotovelos: [[-1, 0, -0.4], [1, 0, -0.4]], dedos: [[0.7, -0.3, 0.6], [-0.7, -0.3, 0.6]] },
  'braços cruzados': { punhos: [[0.13, -0.2, 0.19], [-0.13, -0.23, 0.15]], cotovelos: [[-0.6, -1, 0.1], [0.6, -1, 0.1]], dedos: [[1, 0.1, -0.2], [-1, 0.1, -0.2]] },
  'celular no ouvido': { punhos: [[-0.24, -0.5, 0.06], [0.13, 0.12, 0.09]], cotovelos: [[-0.3, -0.3, -1], [0.5, -1, 0.5]], dedos: [[0, -1, 0.1], [-0.15, 1, -0.2]], mao: 'fechada' },
  'mão no rosto': { punhos: [[-0.24, -0.5, 0.06], [0.06, 0.07, 0.17]], cotovelos: [[-0.3, -0.3, -1], [0.5, -1, 0.3]], dedos: [[0, -1, 0.1], [-0.5, 1, -0.3]], cabeca: [0, 0.2] },
  apontar: { punhos: [[-0.24, -0.5, 0.06], [0.3, -0.02, 0.6]], cotovelos: [[-0.3, -0.3, -1], [0.5, -1, 0]], mao: 'aponta', cabeca: [0.25, 0] },
  acenar: { punhos: [[-0.24, -0.5, 0.06], [0.36, 0.22, 0.12]], cotovelos: [[-0.3, -0.3, -1], [0.7, -1, 0]], mao: 'aberta' },
  agachar: { bacia: [0, 0.36, -0.12], inclina: [0.55, 0], tornozelos: [[-0.13, 0.08, 0], [0.13, 0.08, 0]], joelhos: [[-0.4, 0.5, 1], [0.4, 0.5, 1]], punhos: [[-0.15, -0.35, 0.33], [0.15, -0.35, 0.33]] },
  sentar: { ...SENTADA, punhos: [[-0.13, -0.4, 0.3], [0.13, -0.4, 0.3]], cotovelos: [[-0.4, -0.5, -1], [0.4, -0.5, -1]], dedos: [[0, -0.2, 1], [0, -0.2, 1]] },
  'sentar e digitar': { ...SENTADA, inclina: [0.12, 0], punhos: [[-0.11, -0.26, 0.36], [0.11, -0.26, 0.36]], cotovelos: [[-0.4, -1, -0.4], [0.4, -1, -0.4]], dedos: [[0.1, -0.1, 1], [-0.1, -0.1, 1]], escondidos: [25, 26, 27, 28, 29, 30, 31, 32], cabeca: [0, 0.25] },
  'abaixar para pegar': { bacia: [0, 0.7, -0.2], inclina: [1.35, 0], punhos: [[-0.16, -0.1, 0.5], [0.16, -0.1, 0.5]], tornozelos: [[-0.12, 0.08, 0], [0.12, 0.08, 0]] },
  'carregar caixa': { punhos: [[-0.17, -0.33, 0.33], [0.17, -0.33, 0.33]], cotovelos: [[-0.5, -1, -0.5], [0.5, -1, -0.5]], dedos: [[0.4, 0, 1], [-0.4, 0, 1]] },
  encostar: { inclina: [-0.05, 0.16], bacia: [-0.06, 0.92, 0], tornozelos: [[-0.2, 0.08, 0.02], [0.02, 0.08, 0.1]], punhos: [[-0.22, -0.5, 0.06], [0.36, -0.18, 0.15]], cotovelos: [[-0.3, -0.3, -1], [1, -0.6, -0.4]] },
};

/** Webcam em cima da mesa, a uns 80 cm de quem está sentado: só cabe a cabeça, os ombros e parte dos braços. */
export const WEBCAM_DE_PROVA: CameraCalibrada = { foco: 950, distorcao: 0, posicao: [0.85, 1.1, 0.05], giro: Math.PI, inclinacao: 0, rolagem: 0 };

/**
 * Cortada pela borda de baixo, a pessoa chega com quadril e pernas inventados pelo detector: para trás e para cima, como
 * se estivesse de bruços. `quadril`: a confiança que ele diz ter neles; `y`: em que altura do quadro os espreme.
 */
export function cortadaNaBorda(quadril = 0.1, y = 1.2, pose: PoseDeProva = POSES['sentar']): PessoaNaCena {
  const c = WEBCAM_DE_PROVA;
  const p = pessoaDeProva(pose, c);
  const base = baseDaCamera(c);
  const real = pontosNaCena(pose);
  const ombros = mais(real[11], mais(real[12], real[11], -1), 0.5);
  const falso = (atras: number, s: number): Ponto => [ombros[0] - atras, ombros[1] + 0.25 * atras, ombros[2] + (s ? 0.1 : -0.1)];
  const no = real.map((v, i) => (i < 23 ? v : falso([0.5, 0.9, 1.3, 1.34, 1.4][(i - 23) >> 1], (i - 23) % 2)));
  const origem = mais(no[23], mais(no[24], no[23], -1), 0.5);
  p.p = origem;
  p.corpo.pontos = p.corpo.pontos.map((k, i) => {
    const d = mais(no[i], origem, -1);
    const dentro = k.x > 0 && k.x < 1 && k.y > 0 && k.y < 1;
    return { ...k, m: [em(d, base.direita), -em(d, base.cima), em(d, base.frente)], ...(i < 23 ? { visivel: dentro ? 0.95 : 0.2 } : { y: y + 0.01 * (i - 23), visivel: i < 25 ? quadril : 0.05 }) };
  });
  return p;
}

/** Câmera de frente para a pessoa, um pouco acima dela e a 3 metros. */
export const CAMERA_DE_PROVA: CameraCalibrada = { foco: 800, distorcao: 0, posicao: [3.1, 1.7, 0.4], giro: Math.PI + 0.13, inclinacao: -0.24, rolagem: 0 };
export const frenteDaPessoa = (esquerda: Ponto, direita: Ponto): Ponto => uni(cruz([0, 1, 0], mais(direita, esquerda, -1)));
