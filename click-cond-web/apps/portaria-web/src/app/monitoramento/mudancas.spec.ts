import { CONFIRMA_MS, GRADE, Mudanca, Mudancas, VIRA_NORMAL_MS } from './mudancas';

const LADO = 128;
type Cor = [number, number, number];
type Pintor = (x: number, y: number, cor: Cor) => Cor | null;

const sorteio = (semente: number) => () => (semente = (semente * 48271) % 2147483647) / 2147483647;

/** Uma sala: parede, chão e móveis de cores e tamanhos variados. */
const sala = (() => {
  const r = sorteio(77);
  const moveis = Array.from({ length: 14 }, () => ({ x: r() * 110, y: r() * 110, l: 8 + r() * 26, a: 8 + r() * 26, cor: [r(), r(), r()].map((v) => 30 + v * 170) as Cor }));
  return (x: number, y: number): Cor => {
    const m = moveis.filter((q) => x >= q.x && x < q.x + q.l && y >= q.y && y < q.y + q.a).pop();
    return m ? m.cor : y < 45 ? [110, 95, 80] : [170, 168, 160];
  };
})();

const CORES = Array.from({ length: LADO * LADO }, (_, i) => sala(i % LADO, Math.floor(i / LADO)));

const pintar = (f: (x: number, y: number) => Cor | null) => {
  const px = new Uint8Array(LADO * LADO * 4);
  for (let y = 0; y < LADO; y++) for (let x = 0; x < LADO; x++) {
    const cor = f(x, y);
    if (cor) px.set([...cor.map((v) => Math.max(0, Math.min(255, v))), 255], (y * LADO + x) * 4);
  }
  return px;
};

/** O molde nunca é perfeito: 2 pontos para o lado, outra cor e um móvel que não existe. */
const molde = pintar((x, y) => (x > 90 && y > 90 ? [90, 60, 40] : (sala(x + 2, y).map((v) => v * 0.85 + 8) as Cor)));

const VAZIA: Pintor = (_, __, cor) => cor;

/** Um local com a câmera ligada: uma leitura por segundo, com ruído. */
class Local {
  t = 0;
  m: Mudancas;
  lista: Mudanca[] = [];
  avisos = 0;
  private readonly r: () => number;
  /** Ruído de cada ponto; cada leitura começa num lugar sorteado da tabela. */
  private readonly ruido: Int8Array;
  private readonly limpas = new Map<Pintor, Uint8Array>();

  constructor(forca = 4, semente = 5, memoria?: unknown, versao = 'v1') {
    const r = (this.r = sorteio(semente));
    this.ruido = Int8Array.from({ length: 199_999 }, () => Math.round((r() + r() - 1) * 2 * forca));
    this.m = new Mudancas(versao, memoria);
  }

  /** `segundos` de imagem; `muda` recebe a cor da sala e o segundo. Devolve a última lista. */
  passar(segundos: number, muda: (s: number) => Pintor = () => VAZIA): Mudanca[] {
    for (let s = 0; s < segundos; s++) {
      const p = muda(s);
      const limpa = this.limpas.get(p) ?? pintar((x, y) => (y < 6 || y > 121 ? null : p(x, y, CORES[y * LADO + x]))); // fora do quadro da câmera
      this.limpas.set(p, limpa);
      const vista = Uint8ClampedArray.from(limpa);
      for (let i = 0, k = Math.floor(this.r() * 199_999); i < vista.length; i++) if ((i & 3) !== 3 && vista[i | 3]) {
        if (++k >= 199_999) k = 0;
        vista[i] += this.ruido[k];
      }
      this.lista = this.m.ler('facial', new Uint8Array(vista.buffer), molde, (this.t += 1_000));
      if (this.lista.length) this.avisos++;
    }
    return this.lista;
  }
}

const dentro = (x: number, y: number, [a, b, c, d]: number[]) => x >= a && x < c && y >= b && y < d;
const objeto = (onde: number[], cor: Cor): Pintor => (x, y, sala) => (dentro(x, y, onde) ? cor : sala);
const sempre = (p: Pintor) => () => p;
const CAIXA = [50, 52, 74, 76];
const COM_CAIXA = objeto(CAIXA, [40, 70, 150]);
const caixa = () => COM_CAIXA;

describe('mudanças no local', () => {
  it('objeto que aparece: acusa depois de 10 s, no lugar certo, uma vez só', () => {
    const l = new Local();
    expect(l.passar(120)).toEqual([]);
    expect(l.passar(CONFIRMA_MS / 1000 - 1, caixa)).toEqual([]);
    const lista = l.passar(5, caixa);
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ camera: 'facial', desde: 121_000 });
    expect(Math.abs(lista[0].centro.x - 62 / LADO)).toBeLessThan(0.06);
    expect(Math.abs(lista[0].centro.y - 64 / LADO)).toBeLessThan(0.06);
    // Só as células em que ele está ou encosta.
    for (const c of lista[0].celulas) {
      const [x, y] = [(c % GRADE) * 8, Math.floor(c / GRADE) * 8];
      expect(x + 9 > 50 && x - 1 < 74 && y + 9 > 52 && y - 1 < 76).toBe(true);
    }
  });

  it('objeto da mesma cor da parede: o contorno acusa', () => {
    const l = new Local();
    l.passar(120);
    expect(l.passar(15, sempre(objeto(CAIXA, [85, 84, 80])))).toHaveLength(1);
  });

  it('objeto que some acusa; se voltar, encerra na hora', () => {
    const l = new Local();
    l.passar(120, caixa);
    expect(l.passar(15)).toHaveLength(1);
    expect(l.passar(1, caixa)).toEqual([]);
    expect(l.passar(60, caixa)).toEqual([]);
  });

  it('dois objetos longe um do outro são duas mudanças', () => {
    const l = new Local();
    l.passar(120);
    expect(l.passar(15, sempre((x, y, cor) => (dentro(x, y, [10, 60, 30, 80]) || dentro(x, y, [95, 60, 115, 80]) ? [30, 120, 60] : cor)))).toHaveLength(2);
  });

  it('pessoa parada 5 s, ou passando, não acusa', () => {
    const l = new Local();
    l.passar(120);
    l.passar(5, sempre(objeto([40, 30, 65, 110], [20, 20, 60])));
    l.passar(60);
    l.passar(60, (s) => objeto([s * 8 - 20, 30, s * 8, 110], [20, 20, 60]));
    l.passar(30);
    expect(l.avisos).toBe(0);
  });

  it('gente na frente (alfa 0) não conta tempo nem apaga a mudança que está atrás', () => {
    const l = new Local();
    l.passar(120);
    const tampa = sempre((x, y, cor) => (dentro(x, y, [40, 30, 90, 110]) ? null : cor));
    expect(l.passar(60, tampa)).toEqual([]);
    l.passar(5, caixa);
    expect(l.passar(60, tampa)).toEqual([]);
    expect(l.passar(8, caixa)).toHaveLength(1);
    expect(l.passar(30, tampa)).toHaveLength(1);
  });

  it.each<[string, Cor]>([['metade da luz', [0.5, 0.5, 0.5]], ['mais luz', [1.3, 1.3, 1.3]], ['lâmpada amarela', [1.1, 1, 0.75]]])('%s na sala toda não acusa', (_, g) => {
    const l = new Local();
    l.passar(120);
    l.passar(180, sempre((_x, _y, cor) => cor.map((v, k) => v * g[k]) as Cor));
    l.passar(180);
    expect(l.avisos).toBe(0);
  });

  it('a luz geral muda a cada minuto, com ruído: não acusa', () => {
    const l = new Local(6, 301);
    l.passar(120);
    const luzes = [0.6, 1.3, 0.8, 0.65, 1.2, 1, 0.6, 1.4].map((g): Pintor => (_x, _y, cor) => cor.map((v) => v * g) as Cor);
    for (const p of luzes) l.passar(60, sempre(p));
    expect(l.avisos).toBe(0);
  });

  it('sombra que anda devagar pela sala não acusa', () => {
    const l = new Local();
    l.passar(120);
    // 40 % mais escuro, beirada de 12 pontos, atravessa a sala em 15 minutos.
    l.passar(900, (s) => (x, _, cor) => cor.map((v) => v * (1 - 0.4 * Math.min(1, Math.max(0, ((s * 140) / 900 - x) / 12)))) as Cor);
    expect(l.avisos).toBe(0);
  });

  it('muita coisa mudando junto é câmera ou luz: não acusa, e aprende o que ficou', () => {
    const l = new Local();
    l.passar(120);
    const outra: Pintor = (x, y) => sala((x + 37) % LADO, (y + 23) % LADO);
    l.passar(200, sempre(outra));
    expect(l.avisos).toBe(0);
    expect(l.passar(15, sempre((x, y, cor) => (dentro(x, y, CAIXA) ? [40, 70, 150] : outra(x, y, cor))))).toHaveLength(1);
  });

  it('30 minutos só com ruído: nenhum aviso', () => {
    const l = new Local(6);
    l.passar(1_800);
    expect(l.avisos).toBe(0);
  });

  it('ninguém tratou: vira o normal, e aí é tirar o objeto que é mudança', () => {
    const l = new Local();
    l.passar(120);
    expect(l.passar(VIRA_NORMAL_MS / 1000 - 5, caixa)).toHaveLength(1);
    expect(l.passar(10, caixa)).toEqual([]);
    expect(l.passar(60, caixa)).toEqual([]);
    expect(l.passar(15)).toHaveLength(1);
  });

  it('tratada: some da lista e não volta', () => {
    const l = new Local();
    l.passar(120);
    l.m.tratar(l.passar(15, caixa)[0]);
    expect(l.passar(60, caixa)).toEqual([]);
  });

  it('o que muda sempre (uma tela) deixa de ser novidade', () => {
    const l = new Local();
    l.passar(120);
    const [ligada, apagada] = [objeto([20, 60, 44, 78], [30, 60, 170]), objeto([20, 60, 44, 78], [170, 168, 160])];
    const tela = (s: number) => (s % 30 < 15 ? ligada : apagada);
    l.passar(1_800, tela);
    l.avisos = 0;
    l.passar(600, tela);
    expect(l.avisos).toBe(0);
    expect(l.passar(15, (s) => (x, y, cor) => (dentro(x, y, CAIXA) ? [40, 70, 150] : tela(s)(x, y, cor)))).toHaveLength(1); // o resto continua atento
  });

  it('a câmera mudou de lugar: recomeça sem acusar nada', () => {
    const l = new Local();
    l.passar(120);
    expect(l.passar(15, caixa)).toHaveLength(1);
    l.m.recomecar('facial');
    l.avisos = 0;
    l.passar(120, sempre((x, y) => sala(x + 6, y)));
    expect(l.avisos).toBe(0);
  });

  describe('memória', () => {
    const guardar = () => {
      const l = new Local();
      l.passar(150);
      return JSON.stringify(l.m.exportar());
    };

    it('de um dia para o outro: percebe na hora o que mudou com a tela fechada, e nada mais', () => {
      const texto = guardar();
      expect(texto.length).toBeLessThan(30_000);
      expect(new Local(4, 9, JSON.parse(texto)).passar(60)).toEqual([]);
      expect(new Local(4, 9, JSON.parse(texto)).passar(12, caixa)).toHaveLength(1);
    });

    it('molde novo: começa de novo', () => {
      const l = new Local(4, 9, JSON.parse(guardar()), 'v2');
      expect(l.passar(60, caixa)).toEqual([]);
      expect(l.m.exportar().molde).toBe('v2');
    });

    it('estragada: ignora sem quebrar', () => {
      const boa = JSON.parse(guardar());
      const ruins = [null, undefined, 7, 'x', [], {}, { ...boa, v: 2 }, { ...boa, cameras: null }, { ...boa, cameras: { facial: 'x' } }, { ...boa, cameras: { facial: [1, 2] } }, { ...boa, cameras: { facial: boa.cameras.facial.map(() => [[1], [null]]) } }, { ...boa, cameras: { facial: boa.cameras.facial.map(() => [['a', 1, 1, 1, 1], [1, 1, 1, 1, 1]]) } }];
      for (const r of ruins) expect(new Local(4, 9, r).passar(12, caixa)).toEqual([]);
    });
  });
});
