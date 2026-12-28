import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { Corpo } from './corpo';
import { Rastros } from './rastros';

const rosto = (x: number): RostoNoQuadro => ({ esq: x - 0.05, topo: 0.3, larg: 0.1, alt: 0.18, confianca: 0.9, giro: 0 });
const corpo = (x: number) => ({ caixa: { esq: x - 0.12, dir: x + 0.12, topo: 0.28, base: 0.95 }, pontos: Array.from({ length: 33 }, () => ({ x, y: 0.39, m: [0, 0, 0], visivel: 0.9 })) }) as unknown as Corpo;

describe('Rastros', () => {
  it('segue a mesma pessoa andando e avisa a chegada uma vez', () => {
    const r = new Rastros();
    expect(r.ler('webcam', [rosto(0.2)], [], 0).chegaram).toHaveLength(0);
    expect(r.lista).toHaveLength(0);
    expect(r.ler('webcam', [rosto(0.25)], [], 300).chegaram).toHaveLength(1);
    const id = r.lista[0].id;
    for (let k = 2; k < 10; k++) expect(r.ler('webcam', [rosto(0.2 + 0.05 * k)], [], 300 * k).chegaram).toHaveLength(0);
    expect(r.lista.map((x) => x.id)).toEqual([id]);
  });

  it('duas pessoas próximas não trocam de número', () => {
    const r = new Rastros();
    r.ler('webcam', [rosto(0.3), rosto(0.5)], [], 0);
    r.ler('webcam', [rosto(0.3), rosto(0.5)], [], 300);
    const [a, b] = r.lista.map((x) => x.id);
    r.ler('webcam', [rosto(0.46), rosto(0.35)], [], 600);
    expect(r.lista.find((x) => x.id === a)!.cabeca.x).toBeCloseTo(0.35);
    expect(r.lista.find((x) => x.id === b)!.cabeca.x).toBeCloseTo(0.46);
  });

  it('some por 2 s e volta com o mesmo número; em 3 s, saiu', () => {
    const r = new Rastros();
    r.ler('webcam', [rosto(0.5)], [], 0);
    r.ler('webcam', [rosto(0.5)], [], 300);
    const id = r.lista[0].id;
    expect(r.ler('webcam', [], [], 2300).sairam).toHaveLength(0);
    r.ler('webcam', [rosto(0.52)], [], 2400);
    expect(r.lista[0].id).toBe(id);
    expect(r.ler('webcam', [], [], 5400).sairam.map((x) => x.id)).toEqual([id]);
    expect(r.lista).toHaveLength(0);
  });

  it('vira de costas e volta: a mesma pessoa, contada uma vez', () => {
    const r = new Rastros();
    r.ler('facial', [rosto(0.5)], [corpo(0.5)], 0);
    r.ler('facial', [rosto(0.5)], [corpo(0.5)], 300);
    r.ler('facial', [], [corpo(0.52)], 600);
    expect(r.lista).toHaveLength(1);
    expect(r.lista[0].rosto).toBeNull();
    r.ler('facial', [rosto(0.52)], [corpo(0.52)], 900);
    expect(r.lista).toHaveLength(1);
    expect(r.lista[0].rosto).not.toBeNull();
  });

  it('engano de uma leitura só não entra; câmera caindo não conta como saída nem mexe na outra', () => {
    const r = new Rastros();
    r.ler('webcam', [rosto(0.5)], [], 0);
    r.ler('webcam', [], [], 300);
    expect(r.ler('webcam', [rosto(0.5)], [], 600).chegaram).toHaveLength(0);
    r.ler('webcam', [rosto(0.5)], [], 900);
    r.ler('facial', [rosto(0.5)], [], 900);
    r.ler('facial', [rosto(0.5)], [], 1200);
    expect(r.soltar('facial')).toHaveLength(1);
    expect(r.lista.map((x) => x.camera)).toEqual(['webcam']);
  });

  /** Corpo atrasado em relação ao rosto (as leituras não são do mesmo instante), ou visto duas vezes pelo detector. */
  const corpoEm = (esq: number, dir: number, cabecaX: number) =>
    ({ caixa: { esq, dir, topo: 0.2, base: 1 }, pontos: Array.from({ length: 33 }, () => ({ x: cabecaX, y: 0.3, visivel: 1, m: [0, 0, 0] })) }) as any;
  const rostoEm = (x: number) => ({ esq: x - 0.05, topo: 0.22, larg: 0.1, alt: 0.16, confianca: 0.9, giro: 0 }) as any;

  it('objeto que o detector toma por gente de vez em quando não entra; corpo de costas que fica, entra', () => {
    const r = new Rastros();
    for (let t = 0; t < 12_000; t += 250) r.ler('facial', [], (t / 250) % 4 < 2 ? [corpo(0.24)] : [], t);
    expect(r.lista).toHaveLength(0);
    for (let t = 12_000; t <= 13_000; t += 250) r.ler('facial', [], [corpo(0.24)], t);
    expect(r.lista).toHaveLength(1);
  });

  it('salto rápido (a pessoa correu ou viraram a câmera): continua sendo uma só, sem contar o rastro velho', () => {
    const r = new Rastros();
    r.ler('facial', [rosto(0.2)], [], 0);
    r.ler('facial', [rosto(0.2)], [], 300);
    r.ler('facial', [rosto(0.7)], [], 600);
    expect(r.lista).toHaveLength(1);
    const { chegaram, sairam } = r.ler('facial', [rosto(0.7)], [], 900);
    expect([chegaram.length, sairam.length, r.lista.length]).toEqual([1, 1, 1]);
    expect(r.lista[0].cabeca.x).toBeCloseTo(0.7);
  });

  it('quem já era visto junto do outro não some por causa dele', () => {
    const r = new Rastros();
    for (const t of [0, 300]) r.ler('facial', [rosto(0.2), rosto(0.7)], [], t);
    r.ler('facial', [rosto(0.7)], [], 600);
    r.ler('facial', [rosto(0.7)], [], 900);
    expect(r.lista).toHaveLength(2);
  });

  it('pessoa andando rápido, com o corpo lido um instante antes, é uma só', () => {
    const r = new Rastros();
    for (let i = 0; i < 6; i++) r.ler('webcam', [rostoEm(0.3 + i * 0.03)], [corpoEm(0.1 + i * 0.03, 0.55 + i * 0.03, 0.14 + i * 0.03)], i * 300);
    expect(r.lista).toHaveLength(1);
  });

  it('o mesmo corpo achado duas vezes é uma pessoa; duas pessoas lado a lado são duas', () => {
    const r = new Rastros();
    for (let i = 0; i < 3; i++) r.ler('webcam', [rostoEm(0.3)], [corpoEm(0.1, 0.5, 0.3), corpoEm(0.11, 0.5, 0.36)], i * 300);
    expect(r.lista).toHaveLength(1);
    const d = new Rastros();
    for (let i = 0; i < 3; i++) d.ler('webcam', [rostoEm(0.3)], [corpoEm(0.1, 0.5, 0.3), corpoEm(0.4, 0.8, 0.6)], i * 300);
    expect(d.lista).toHaveLength(2);
  });
});
