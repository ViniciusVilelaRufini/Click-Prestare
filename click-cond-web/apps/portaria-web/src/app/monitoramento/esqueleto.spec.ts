import { CameraCalibrada, Ponto } from './cena';
import { PessoaNaCena } from './corpo';
import { Acompanhamento, Esqueleto, JUNTA, TOTAL_JUNTAS, montarEsqueleto } from './esqueleto';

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

  it('mão sem punho à vista não conta como vista', () => {
    const p = pessoa(0.95);
    p.corpo.pontos[19] = { x: 0.5, y: 0.5, m: [0.1, -0.2, -0.1], visivel: 0.95 };
    expect(montarEsqueleto(p, camera).visto[JUNTA.mao]).toBe(0);
  });
});

describe('Acompanhamento', () => {
  const em = (x: number): Esqueleto => ({ juntas: Array.from({ length: TOTAL_JUNTAS }, () => [x, 1, 0] as Ponto), visto: [], escala: 1 });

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
    a.ler([em(1)], 0);
    for (let t = 0; t <= 1000; t += 100) a.andar(t);
    expect(a.pessoas[0].presenca).toBe(1);
    for (let t = 1100; t <= 2500; t += 100) a.andar(t);
    expect(a.pessoas).toHaveLength(0);
  });
});
