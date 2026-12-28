import { LugarDaCamera, NormalDaCamera, mudouDeLugar } from './lugar-da-camera';

describe('lugar da câmera', () => {
  const ler = (l: LugarDaCamera, ...notas: (number | null)[]) => notas.map((n) => l.ler(n)).pop();

  it('só vale depois de conferida; virada para outro lado, sai em três leituras e volta em duas', () => {
    const l = new LugarDaCamera();
    expect(l.estado).toBe('conferindo');
    expect(ler(l, 0.5)).toBe('conferindo');
    expect(ler(l, 0.5)).toBe('no_lugar');
    expect(ler(l, 0.06, 0.06)).toBe('no_lugar');
    expect(ler(l, 0.06)).toBe('fora');
    expect(ler(l, 0.5)).toBe('fora');
    expect(ler(l, 0.5)).toBe('no_lugar');
  });

  it('luz apagada ou alguém na frente deixa em dúvida: fica como estava', () => {
    const l = new LugarDaCamera();
    ler(l, 0.5, 0.5);
    expect(ler(l, 0.25, 0.22, null, 0.27, null, 0.24)).toBe('no_lugar');
    ler(l, 0, 0, 0);
    expect(ler(l, 0.25, null, 0.29, 0.25)).toBe('fora');
  });

  it('câmera que caiu e voltou é conferida de novo', () => {
    const l = new LugarDaCamera();
    ler(l, 0.5, 0.5);
    l.recomecar();
    expect(l.estado).toBe('conferindo');
    expect(ler(l, 0.5)).toBe('conferindo');
  });
});

describe('normal da câmera', () => {
  const ler = (n: NormalDaCamera, ...notas: number[]) => notas.map((v) => n.caiu(v));

  it('queda só vale em duas leituras seguidas, e contra o normal desta câmera', () => {
    const boa = new NormalDaCamera();
    expect(ler(boa, 0.7, 0.7, 0.45)).toEqual([false, false, false]);
    expect(ler(boa, 0.7, 0.45, 0.45)).toEqual([false, false, true]);
    // A mesma nota, numa câmera que nunca combinou mais que isso, é o normal.
    expect(ler(new NormalDaCamera(), 0.45, 0.45, 0.45)).toEqual([false, false, false]);
  });

  it('variação pequena não é queda', () => {
    expect(ler(new NormalDaCamera(), 0.6, 0.55, 0.52, 0.55, 0.51, 0.52, 0.53)).not.toContain(true);
  });

  it('aprende para cima: passou a combinar melhor, a queda conta dali', () => {
    const n = new NormalDaCamera();
    ler(n, 0.4, ...Array(20).fill(0.7));
    expect(ler(n, 0.5, 0.5)).toEqual([false, true]);
  });

  it('procurou e não achou lugar melhor: a nota nova vira o normal', () => {
    const n = new NormalDaCamera();
    expect(ler(n, 0.7, 0.45, 0.45)).toEqual([false, false, true]);
    n.aprender(0.45);
    expect(ler(n, 0.45, 0.45, 0.45)).not.toContain(true);
    expect(ler(n, 0.3, 0.3)).toEqual([false, true]);
  });

  it('mudou de lugar: a primeira nota do lugar novo é o normal', () => {
    const n = new NormalDaCamera();
    ler(n, 0.7, 0.45);
    n.aprender(null);
    expect(ler(n, 0.45, 0.45, 0.45)).not.toContain(true);
  });

  it('uma nota alta por acaso não vira o normal', () => {
    const n = new NormalDaCamera();
    ler(n, ...Array(10).fill(0.5), 0.75);
    expect(ler(n, ...Array(10).fill(0.5))).not.toContain(true);
  });

  it('depois de uma nota alta por acaso, a variação de sempre continua não sendo queda', () => {
    const n = new NormalDaCamera();
    ler(n, 0.5, 0.75, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
    expect(ler(n, ...Array(30).fill(0.5), 0.44, 0.44)).not.toContain(true);
  });
});

describe('mudou de lugar', () => {
  const c = { foco: 950, distorcao: 0, posicao: [0, 1, 0] as [number, number, number], giro: 3.13, inclinacao: 0, rolagem: 0 };

  it('tremida pequena não conta; andar 6 cm ou girar 2 graus e meio, sim', () => {
    expect(mudouDeLugar(c, { ...c, posicao: [0.03, 1, 0], giro: 3.14 })).toBe(false);
    expect(mudouDeLugar(c, { ...c, posicao: [0.06, 1, 0] })).toBe(true);
    expect(mudouDeLugar(c, { ...c, giro: 3.18 })).toBe(true);
  });

  it('o mesmo giro escrito com uma volta a mais é o mesmo lugar', () => {
    expect(mudouDeLugar(c, { ...c, giro: 3.13 - 2 * Math.PI })).toBe(false);
  });
});
