import { CameraCalibrada, Ponto } from './cena';
import { PessoaNaCena } from './corpo';
import { Acompanhamento, Esqueleto, JUNTA, TOTAL_JUNTAS, juntarEsqueletos, montarEsqueleto } from './esqueleto';

const camera: CameraCalibrada = { foco: 900, distorcao: 0, posicao: [0, 1.2, 0], giro: 0, inclinacao: 0, rolagem: 0 };

/** Só o rosto e os ombros à vista, com o quadril a `alturaQuadril` do chão. */
function pessoa(alturaQuadril: number): PessoaNaCena {
  const p: Ponto = [2, alturaQuadril, 0];
  const pontos = Array.from({ length: 33 }, () => ({ x: 0.5, y: 1.2, m: [0, 0, 0] as Ponto, visivel: 0.05 }));
  const por = (i: number, m: Ponto) => {
    const z = 2 + m[2];
    pontos[i] = { x: 0.5 + (900 * m[0]) / z / 1280, y: 0.5 - (900 * (alturaQuadril - m[1] - 1.2)) / z / 720, m, visivel: 0.95 };
  };
  por(0, [0, -0.6, -0.1]);
  por(7, [0.07, -0.62, 0]);
  por(8, [-0.07, -0.62, 0]);
  por(11, [0.18, -0.45, 0]);
  por(12, [-0.18, -0.45, 0]);
  return { de: 'webcam', p, escala: 1, corpo: { pontos, caixa: { esq: 0.4, dir: 0.6, topo: 0.2, base: 1 } } };
}

describe('montarEsqueleto', () => {
  it('deixa o que a câmera vê no lugar e completa as pernas até o chão', () => {
    const e = montarEsqueleto(pessoa(0.95), camera);
    expect(e.juntas).toHaveLength(TOTAL_JUNTAS);
    expect(e.juntas[JUNTA.ombro][1]).toBeCloseTo(1.4, 1);
    expect(e.juntas[JUNTA.tornozelo][1]).toBeLessThan(0.12);
    expect(e.juntas[JUNTA.joelho][1]).toBeGreaterThan(0.3);
    expect(e.visto[JUNTA.joelho]).toBe(0);
  });

  it('quadril baixo com as pernas escondidas: senta a pessoa', () => {
    const e = montarEsqueleto(pessoa(0.5), camera);
    const [quadril, joelho] = [e.juntas[JUNTA.quadril], e.juntas[JUNTA.joelho]];
    expect(Math.abs(quadril[1] - joelho[1])).toBeLessThan(0.1);
    expect(Math.hypot(quadril[0] - joelho[0], quadril[2] - joelho[2])).toBeGreaterThan(0.3);
  });

  it('sentado em frente à mesa, pousa as mãos escondidas nela', () => {
    const mesa = { nome: 'Mesa', min: [-3, 0, -3] as Ponto, max: [6, 0.75, 3] as Ponto };
    const e = montarEsqueleto(pessoa(0.5), camera, [mesa]);
    for (const j of [JUNTA.punho, JUNTA.punho + 1]) expect(e.juntas[j][1]).toBeCloseTo(0.795, 2);
    expect(montarEsqueleto(pessoa(0.5), camera).juntas[JUNTA.punho][1]).toBeLessThan(0.75);
  });

  it('ponto no limite de ser visto não pula de lugar', () => {
    const punho = (visivel: number) => {
      const p = pessoa(0.95);
      p.corpo.pontos[13] = { x: 0.42, y: 0.5, m: [0.3, -0.2, 0], visivel: 0.9 };
      p.corpo.pontos[15] = { x: 0.35, y: 0.55, m: [0.5, -0.05, -0.1], visivel };
      return montarEsqueleto(p, camera).juntas[JUNTA.punho];
    };
    const [a, b] = [punho(0.49), punho(0.51)];
    expect(Math.hypot(...a.map((v, i) => v - b[i]))).toBeLessThan(0.05);
  });

  it('mão sem punho à vista não conta como vista', () => {
    const p = pessoa(0.95);
    p.corpo.pontos[19] = { x: 0.5, y: 0.5, m: [0.1, -0.2, -0.1], visivel: 0.95 };
    expect(montarEsqueleto(p, camera).visto[JUNTA.mao]).toBe(0);
  });
});

describe('juntarEsqueletos', () => {
  const base = (): Esqueleto => ({ juntas: Array.from({ length: TOTAL_JUNTAS }, (_, i) => [i / 10, 1, 0] as Ponto), visto: new Array(TOTAL_JUNTAS).fill(1), escala: 1 });

  it('o braço que uma câmera não vê vem da outra, preso ao ombro de quem manda', () => {
    const [a, b] = [base(), base()];
    a.visto[JUNTA.cotovelo] = a.visto[JUNTA.punho] = 0;
    b.juntas = b.juntas.map(([x, y, z]) => [x + 5, y, z]); // a outra câmera erra a posição, não o gesto
    b.juntas[JUNTA.cotovelo] = [b.juntas[JUNTA.ombro][0], 1.3, 0];
    b.juntas[JUNTA.punho] = [b.juntas[JUNTA.ombro][0], 1.6, 0];
    const j = juntarEsqueletos(a, b).juntas;
    expect(j[JUNTA.ombro]).toEqual(a.juntas[JUNTA.ombro]);
    expect(j[JUNTA.cotovelo]).toEqual([a.juntas[JUNTA.ombro][0], expect.closeTo(1.3), 0]);
    expect(j[JUNTA.punho][1]).toBeCloseTo(1.6);
    expect(j[JUNTA.cotovelo + 1]).toEqual(a.juntas[JUNTA.cotovelo + 1]); // o que ela vê não muda
  });
});

describe('Acompanhamento', () => {
  const em = (x: number): Esqueleto => ({ juntas: Array.from({ length: TOTAL_JUNTAS }, () => [x, 1, 0] as Ponto), visto: [], escala: 1 });

  it('esquecida, a pessoa some na hora e não fica como ponto cego', () => {
    const a = new Acompanhamento();
    const ids = a.ler([em(0), em(3)], 0);
    a.ler([em(0), em(3)], 700);
    a.esquecer([ids[0]]);
    a.andar(5_000, () => true);
    expect(a.pessoas.map((p) => p.id)).toEqual([ids[1]]);
  });

  it('a mesma pessoa mantém o número e anda sem saltar', () => {
    const a = new Acompanhamento();
    a.andar(0);
    const [id] = a.ler([em(1)], 0);
    expect(a.ler([em(1.5)], 100)).toEqual([id]);
    a.andar(100);
    expect(a.pessoas[0].esqueleto.juntas[0][0]).toBeGreaterThan(1);
    expect(a.pessoas[0].esqueleto.juntas[0][0]).toBeLessThanOrEqual(1.5);
  });

  it('não pisca numa falha curta e some quando a pessoa sai', () => {
    const a = new Acompanhamento();
    for (const t of [0, 300, 700]) a.ler([em(1)], t);
    for (let t = 700; t <= 1700; t += 100) a.andar(t);
    expect(a.pessoas[0].presenca).toBe(1);
    for (let t = 1800; t <= 3200; t += 100) a.andar(t);
    expect(a.pessoas).toHaveLength(0);
  });

  it('quem some num ponto cego fica marcado, e volta a ser a mesma pessoa quando reaparece', () => {
    const a = new Acompanhamento();
    const cego = () => true;
    for (const t of [0, 300, 700]) a.ler([em(1)], t);
    for (let t = 700; t <= 5000; t += 100) a.andar(t, cego);
    const [p] = a.pessoas;
    expect(p.cego).toBe(true);
    expect(p.presenca).toBeCloseTo(0.4);
    a.ler([em(3.5)], 5100); // 2,5 m adiante, 5 s depois
    a.andar(5100, cego);
    expect(a.pessoas).toHaveLength(1);
    expect(a.pessoas[0]).toMatchObject({ id: p.id, cego: false });
  });

  it('vista por um instante só, é engano do detector: não aparece nem vira ponto cego', () => {
    const a = new Acompanhamento();
    a.ler([em(1)], 0);
    a.ler([em(1)], 250);
    for (let t = 250; t <= 1_400; t += 50) {
      a.andar(t, () => true);
      for (const p of a.pessoas) expect(p).toMatchObject({ presenca: 0, cego: false });
    }
    a.andar(1_600, () => true);
    expect(a.pessoas).toHaveLength(0);
  });

  it('a marca do ponto cego não fica para sempre', () => {
    const a = new Acompanhamento();
    for (const t of [0, 700]) a.ler([em(1)], t);
    for (let t = 0; t <= 125_000; t += 200) a.andar(t, () => true);
    expect(a.pessoas).toHaveLength(0);
  });

  /** Câmera a `fps`, tela a 60: devolve onde o manequim estava em cada quadro da tela. */
  function seguir(onde: (t: number) => number, fps: number, ate: number): { t: number; x: number }[] {
    const a = new Acompanhamento();
    const saida: { t: number; x: number }[] = [];
    let lida = -Infinity;
    for (let t = 0; t <= ate; t += 1000 / 60) {
      if (t - lida >= 1000 / fps - 1) {
        lida = t;
        a.ler([em(onde(t))], t);
      }
      a.andar(t);
      saida.push({ t, x: a.pessoas[0].esqueleto.juntas[0][0] });
    }
    return saida;
  }

  it('movimento rápido: atraso de no máximo 70 ms', () => {
    const passo = seguir((t) => Math.max(0, (t - 1000) / 1000), 30, 1600); // 1 m/s a partir de 1 s
    const { t, x } = passo[passo.length - 1];
    expect(t - 1000 - x * 1000).toBeLessThan(70);
  });

  it('andando no mesmo ritmo, não anda e para a cada leitura', () => {
    const passo = seguir((t) => t / 1000, 25, 3000).slice(90);
    const v = passo.slice(1).map((p, i) => (p.x - passo[i].x) * 60);
    expect(Math.min(...v)).toBeGreaterThan(0.85); // real: 1 m/s
    expect(Math.max(...v)).toBeLessThan(1.15);
  });

  it('gesto rápido que para de repente quase não passa do ponto', () => {
    const suave = (u: number) => u * u * (3 - 2 * u);
    const passo = seguir((t) => 0.45 * suave(Math.min(1, Math.max(0, (t - 1000) / 350))), 25, 2500);
    expect(Math.max(...passo.map((p) => p.x))).toBeLessThan(0.51);
    expect(passo[passo.length - 1].x).toBeCloseTo(0.45, 2);
  });

  it('gesto pequeno (3 cm): chega a 90% em 0,2 s', () => {
    const passo = seguir((t) => (t < 1000 ? 0 : 0.03), 30, 1600);
    expect(passo.find((p) => p.x >= 0.027)!.t - 1000).toBeLessThan(200);
  });

  it('parado, não treme com o ruído do detector', () => {
    let s = 7;
    const ruido = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02; // +- 1 cm
    const xs = seguir(ruido, 30, 5000).slice(120).map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.009);
  });

  it('câmera lenta (3 por segundo): anda aos poucos, sem dar saltos', () => {
    const passo = seguir((t) => t / 1000, 3, 3000).slice(60);
    const maior = Math.max(...passo.slice(1).map((p, i) => p.x - passo[i].x));
    expect(maior).toBeLessThan(0.07); // a leitura anda 33 cm de uma vez
  });
});
