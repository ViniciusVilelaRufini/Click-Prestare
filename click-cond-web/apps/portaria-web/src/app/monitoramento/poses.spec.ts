import { Ponto } from './cena';
import { Acompanhamento, JUNTA, montarEsqueleto } from './esqueleto';
import { OSSOS, posar } from './manequim';
import { CAMERA_DE_PROVA, POSES, PoseDeProva, WEBCAM_DE_PROVA, cortadaNaBorda, frenteDaPessoa, pessoaDeProva } from './poses-de-prova';

const J = JUNTA;
const menos = (a: Ponto, b: Ponto): Ponto => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const em = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const longe = (a: Ponto, b: Ponto) => Math.hypot(...menos(a, b));
const meio = (a: Ponto, b: Ponto): Ponto => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const desenhar = (p: PoseDeProva) => posar(montarEsqueleto(pessoaDeProva(p, CAMERA_DE_PROVA), CAMERA_DE_PROVA));

/** O quanto o ponto está dentro do tronco: menos de 1 = dentro da pele. */
function noTronco(q: Ponto[], p: Ponto): number {
  const [om, ba] = [meio(q[J.ombro], q[J.ombro + 1]), meio(q[J.quadril], q[J.quadril + 1])];
  const t = longe(om, ba);
  const U = menos(om, ba).map((v) => v / t) as Ponto;
  const l = longe(q[J.ombro], q[J.ombro + 1]);
  const L = menos(q[J.ombro + 1], q[J.ombro]).map((v) => v / l) as Ponto;
  const d = menos(p, om);
  const [x, y] = [em(d, L), em(d, U)];
  if (y > 0 || y < -t) return 9;
  const z = Math.sqrt(Math.max(0, em(d, d) - x * x - y * y));
  return Math.hypot(x / 0.13, z / 0.095);
}
/** O quanto a junta do meio sai para a frente da linha entre as pontas. */
function dobra(a: Ponto, b: Ponto, c: Ponto, frente: Ponto): number {
  const d = menos(c, a);
  const k = em(menos(b, a), d) / em(d, d);
  return em(menos(b, a.map((v, i) => v + d[i] * k) as Ponto), frente);
}

describe('poses do corpo', () => {
  describe.each(Object.entries(POSES))('%s', (_, pose) => {
    const q = desenhar(pose);

    it('mantém os ossos do tamanho certo', () => {
      for (const s of [0, 1]) {
        expect(longe(q[J.ombro + s], q[J.cotovelo + s])).toBeCloseTo(OSSOS.braco, 2);
        expect(longe(q[J.cotovelo + s], q[J.punho + s])).toBeCloseTo(OSSOS.antebraco, 2);
        expect(longe(q[J.quadril + s], q[J.joelho + s])).toBeCloseTo(OSSOS.coxa, 2);
        expect(longe(q[J.joelho + s], q[J.tornozelo + s])).toBeCloseTo(OSSOS.canela, 2);
      }
    });

    it('mão e punho ficam fora do tronco e da cabeça', () => {
      for (const j of [J.punho, J.punho + 1, J.mao, J.mao + 1]) {
        expect(noTronco(q, q[j])).toBeGreaterThan(1);
        expect(longe(q[j], q[J.cabeca])).toBeGreaterThan(0.095);
      }
    });

    it('joelho dobra para a frente e nenhum pé fura o piso', () => {
      const frente = frenteDaPessoa(q[J.quadril], q[J.quadril + 1]);
      for (const s of [0, 1]) {
        expect(dobra(q[J.quadril + s], q[J.joelho + s], q[J.tornozelo + s], frente)).toBeGreaterThan(-0.005);
        expect(q[J.tornozelo + s][1]).toBeGreaterThan(0.07);
        expect(q[J.pe + s][1]).toBeGreaterThan(0.015);
      }
    });

    it('os dois pés que estão no chão encostam no chão', () => {
      for (const s of [0, 1]) expect(q[J.tornozelo + s][1]).toBeLessThan(0.09);
    });
  });

  it('cotovelo lido ao contrário, com a mão embaixo, é desvirado', () => {
    const q = desenhar({ punhos: [[-0.2, -0.46, 0], [0.2, -0.46, 0]], cotovelos: [[0, 0, 1], [0, 0, 1]] });
    const frente = frenteDaPessoa(q[J.ombro], q[J.ombro + 1]);
    for (const s of [0, 1]) expect(dobra(q[J.ombro + s], q[J.cotovelo + s], q[J.punho + s], frente)).toBeLessThan(0.02);
  });

  it('mão lida dentro da barriga sai para a frente', () => {
    const q = desenhar({ punhos: [[-0.04, -0.3, 0.02], [0.04, -0.33, 0.02]] });
    for (const j of [J.punho, J.punho + 1, J.mao, J.mao + 1]) expect(noTronco(q, q[j])).toBeGreaterThan(1);
  });

  it('braços cruzados: um passa por cima do outro, sem se atravessar', () => {
    const q = desenhar(POSES['braços cruzados']);
    let perto = 9;
    for (let a = 0; a <= 20; a++) for (let b = 0; b <= 20; b++) {
      const no = (s: number, k: number) => q[J.cotovelo + s].map((v, i) => v + (q[J.punho + s][i] - v) * k) as Ponto;
      perto = Math.min(perto, longe(no(0, a / 20), no(1, b / 20)));
    }
    expect(perto).toBeGreaterThan(0.055);
  });

  it('mãos na cintura e celular no ouvido: a mão chega onde a pessoa a põe', () => {
    const cintura = desenhar(POSES['mãos na cintura']);
    for (const s of [0, 1]) expect(longe(cintura[J.mao + s], cintura[J.quadril + s])).toBeLessThan(0.2);
    const ouvido = desenhar(POSES['celular no ouvido']);
    expect(longe(ouvido[J.mao + 1], ouvido[J.cabeca])).toBeLessThan(0.17);
  });

  it('a cabeça não vira para trás do corpo', () => {
    const q = desenhar({ cabeca: [2.8, 0] });
    const frente = frenteDaPessoa(q[J.ombro], q[J.ombro + 1]);
    expect(em(menos(q[J.nariz], q[J.cabeca]), frente)).toBeGreaterThan(0);
  });
});

describe('pessoa cortada pela borda de baixo do quadro', () => {
  const tronco = (q: Ponto[]) => {
    const d = menos(meio(q[J.ombro], q[J.ombro + 1]), meio(q[J.quadril], q[J.quadril + 1]));
    return d[1] / Math.hypot(...d);
  };
  const EM_PE: PoseDeProva = { bacia: [0, 0.78, 0] };

  it.each([
    ['sentada, quadril fora do quadro', 0.1, 1.2, POSES['sentar']],
    ['sentada, com o detector confiante no quadril de fora', 0.9, 1.05, POSES['sentar']],
    ['sentada, com o quadril espremido na borda', 0.6, 0.93, POSES['sentar']],
    ['em pé, quadril fora do quadro', 0.1, 1.2, EM_PE],
  ])('%s: tronco em pé e pés no piso', (_, quadril, y, pose) => {
    const q = posar(montarEsqueleto(cortadaNaBorda(quadril, y, pose), WEBCAM_DE_PROVA));
    expect(tronco(q)).toBeGreaterThan(0.93); // até uns 20° de inclinação
    for (const s of [0, 1]) {
      expect(q[J.tornozelo + s][1]).toBeLessThan(0.12);
      expect(q[J.joelho + s][1]).toBeLessThan(q[J.ombro + s][1] - 0.3);
      expect(q[J.quadril + s][1]).toBeLessThan(q[J.ombro + s][1] - 0.35);
    }
  });

  it('deitada de verdade, com o corpo todo à vista, continua deitada', () => {
    const p = pessoaDeProva({}, CAMERA_DE_PROVA);
    const e = montarEsqueleto(p, { ...CAMERA_DE_PROVA, rolagem: Math.PI / 2 });
    expect(Math.abs(tronco(e.juntas))).toBeLessThan(0.4);
  });

  it('quando o quadril vai e vem na leitura, o corpo não salta', () => {
    const a = new Acompanhamento();
    const webcam = (p: ReturnType<typeof cortadaNaBorda>) => montarEsqueleto(p, WEBCAM_DE_PROVA);
    const [certa, torta] = [webcam(cortadaNaBorda()), webcam(cortadaNaBorda())];
    // Uma leitura que o detector jura ser boa, com o corpo na horizontal.
    for (let j = J.quadril; j <= J.pe + 1; j++) {
      torta.juntas[j] = [certa.juntas[J.ombro][0] - 0.4 - 0.05 * (j - J.quadril), certa.juntas[J.ombro][1] + 0.1, certa.juntas[j][2]];
      torta.visto[j] = 1;
    }
    let antes: Ponto[] | null = null;
    let menor = 1;
    for (let i = 0; i < 180; i++) {
      const t = (i * 1000) / 60;
      if (i % 4 === 0) a.ler([i >= 60 && i < 68 ? torta : certa], t);
      a.andar(t);
      const q = posar(a.pessoas[0].esqueleto);
      if (i > 20) menor = Math.min(menor, tronco(q));
      if (antes) for (const j of [J.quadril, J.joelho, J.tornozelo]) expect(longe(q[j], antes[j])).toBeLessThan(0.05);
      antes = q;
    }
    expect(menor).toBeGreaterThan(0.85);
  });
});
