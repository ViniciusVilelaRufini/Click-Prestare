import { CameraCalibrada, Cena } from './cena';
import { Hipotese, procurarLugar, refinarLugar, serve } from './procurar-lugar';

const casa: CameraCalibrada = { foco: 950, distorcao: 0, posicao: [0, 1.2, 0], giro: 0, inclinacao: -0.1, rolagem: 0 };
const sala: Cena['sala'] = { min: [-0.2, 0, -2], max: [3, 2.8, 2] };

/** Nota que cai conforme se afasta do lugar certo, sobre um fundo de `acaso`. */
const notaEm = (certo: CameraCalibrada, porta = 0, pico = 0.75, acaso = 0.2) => (c: CameraCalibrada, portas: number[]) => {
  const giro = Math.atan2(Math.sin(c.giro - certo.giro), Math.cos(c.giro - certo.giro));
  const longe = Math.hypot(giro, c.inclinacao - certo.inclinacao, c.rolagem - certo.rolagem) / 0.35 + Math.hypot(...c.posicao.map((v, i) => v - certo.posicao[i])) / 0.7;
  return Math.max(acaso, pico * (1 - longe) - 0.3 * Math.abs((portas[0] ?? 0) - porta));
};
function rodar(nota: (c: CameraCalibrada, p: number[]) => number, atual = casa, portas: number[] = [], prova: ((c: CameraCalibrada) => boolean) | null = null, fina = nota): { h: Hipotese; passos: number } {
  const g = procurarLugar(nota, fina, atual, casa, portas, sala, prova);
  for (let passos = 1; ; passos++) {
    const r = g.next();
    if (r.done) return { h: r.value, passos };
  }
}

describe('procurarLugar', () => {
  it('virada poucos graus: acha logo, sem procurar longe', () => {
    const { h, passos } = rodar(notaEm({ ...casa, giro: 0.2 }));
    expect(h.camera.giro).toBeCloseTo(0.2, 1);
    expect(serve(h)).toBe(true);
    expect(passos).toBeLessThan(400);
  });

  it('abriram a porta junto com o esbarrão: acha os dois', () => {
    const { h } = rodar(notaEm({ ...casa, giro: 0.1 }, 0.65), casa, [0]);
    expect(h.portas[0]).toBeCloseTo(0.65, 1);
  });

  it.each([0.6, 1.57, 3.1, -2.2])('virada para qualquer lado no mesmo suporte (%s rad)', (giro) => {
    const { h, passos } = rodar(notaEm({ ...casa, giro, inclinacao: 0.1 }));
    expect(Math.cos(h.camera.giro - giro)).toBeGreaterThan(0.998);
    expect(serve(h)).toBe(true);
    expect(passos).toBeLessThan(1500);
  });

  it('levada para outro canto da mesa e virada', () => {
    const { h } = rodar(notaEm({ ...casa, giro: 1.2, posicao: [0.1, 1.5, 0.45] }));
    expect(serve(h)).toBe(true);
    expect(Math.hypot(h.camera.posicao[0] - 0.1, h.camera.posicao[1] - 1.5, h.camera.posicao[2] - 0.45)).toBeLessThan(0.12);
  });

  it('procura a partir de onde a câmera estava por último, não só da calibração', () => {
    const { passos } = rodar(notaEm({ ...casa, giro: 1.3 }), { ...casa, giro: 1.2 });
    expect(passos).toBeLessThan(400);
  });

  it('um lugar longe com nota de acaso não serve, mesmo que servisse perto', () => {
    const { h } = rodar(notaEm({ ...casa, giro: 2 }, 0, 0.44));
    expect(h.nota).toBeGreaterThan(0.38);
    expect(serve(h)).toBe(false);
  });

  it('perto de casa, mas outra direção explica quase tão bem: não sabe', () => {
    const [perto, longe] = [notaEm({ ...casa, giro: 0.2 }, 0, 0.5), notaEm({ ...casa, giro: 2.5 }, 0, 0.48)];
    expect(serve(rodar((c, p) => Math.max(perto(c, p), longe(c, p))).h)).toBe(false);
    expect(serve(rodar(perto).h)).toBe(true);
  });

  it('a pessoa desmente o lugar que a imagem aprova, e basta uma nota menor no que ela confirma', () => {
    const certo = { ...casa, giro: -1, posicao: [0.1, 1.2, 0.3] as CameraCalibrada['posicao'] };
    const [falsa, boa] = [notaEm({ ...casa, giro: 2 }, 0, 0.47, 0), notaEm(certo, 0.35, 0.45, 0)];
    const nota = (c: CameraCalibrada, p: number[]) => Math.max(falsa(c, p), boa(c, p));
    const ve = (c: CameraCalibrada) => Math.cos(c.giro - certo.giro) > 0.9;
    expect(serve(rodar(nota, casa, [0]).h)).toBe(false);
    const { h } = rodar(nota, casa, [0], ve);
    expect(serve(h)).toBe(true);
    expect(Math.cos(h.camera.giro - certo.giro)).toBeGreaterThan(0.99);
    expect(h.portas[0]).toBeGreaterThan(0.2);
  });

  it('porta que a câmera não vê fica como estava', () => {
    const nota = notaEm({ ...casa, giro: 0.2 });
    const semPorta = (c: CameraCalibrada) => nota(c, []);
    expect(rodar(semPorta, casa, [0, 0.4]).h.portas).toEqual([0, 0.4]);
    // Até quando a porta aberta ganha por um triz.
    expect(rodar((c, p) => semPorta(c) + (p[0] ? 0.01 : 0), casa, [0]).h.portas).toEqual([0]);
  });

  it('não para no primeiro morro: sobe também a partir dos lados', () => {
    const certo = { ...casa, giro: 1.5, posicao: [0.1, 1.2, 0.55] as CameraCalibrada['posicao'] };
    const degrau = notaEm({ ...certo, posicao: [0.1, 1.2, 0.33] }, 0, 0.75);
    const topo = (c: CameraCalibrada) => 0.9 - Math.hypot(...c.posicao.map((v, i) => v - certo.posicao[i])) * 2 - Math.abs(c.giro - certo.giro);
    const { h } = rodar((c, p) => Math.max(degrau(c, p), topo(c)));
    expect(h.nota).toBeGreaterThan(0.85);
  });

  it('virada para uma janela que o 3D ainda mostra fechada, sem ninguém para confirmar', () => {
    const { h } = rodar(notaEm({ ...casa, giro: -1.2, posicao: [0.1, 1.2, 0.4] }, 0.4), casa, [0]);
    expect(serve(h)).toBe(true);
    expect(h.portas[0]).toBeCloseTo(0.4, 1);
  });

  it('a parede lisa que ganha de longe perde quando se olha de perto', () => {
    const [falsa, boa] = [notaEm({ ...casa, giro: 2 }, 0, 0.55, 0), notaEm({ ...casa, giro: -1 }, 0, 0.5, 0)];
    const nota = (c: CameraCalibrada, p: number[]) => Math.max(falsa(c, p), boa(c, p));
    const { h } = rodar(nota, casa, [], null, (c, p) => (boa(c, p) > falsa(c, p) ? 0.56 : 0.2));
    expect(serve(h)).toBe(true);
    expect(Math.cos(h.camera.giro + 1)).toBeGreaterThan(0.99);
  });

  it('nenhum lugar de onde a pessoa seria vista assim: não sabe', () => {
    expect(serve(rodar(notaEm(casa), casa, [], () => false).h)).toBe(false);
  });

  it('nunca põe a câmera do outro lado da parede', () => {
    const vistos: CameraCalibrada[] = [];
    rodar((c) => (vistos.push(c), 0));
    expect(Math.min(...vistos.map((c) => c.posicao[0]))).toBeGreaterThan(-0.2);
  });
});

describe('refinarLugar', () => {
  const rodarAte = (certo: CameraCalibrada, atual: CameraCalibrada, prova: ((c: CameraCalibrada) => boolean) | null = null) => {
    // Subir a câmera e baixar o olhar quase não muda a nota rápida: só a fina percebe.
    const erro = (c: CameraCalibrada) => Math.abs(c.inclinacao - certo.inclinacao + (c.posicao[1] - certo.posicao[1]) / 3) / 0.35 + Math.hypot(c.posicao[0] - certo.posicao[0], c.posicao[2] - certo.posicao[2]) / 0.7;
    const alto = (c: CameraCalibrada) => Math.abs(c.posicao[1] - certo.posicao[1]);
    const g = refinarLugar((c) => 0.8 - erro(c) - 0.04 * alto(c), (c) => 0.8 - erro(c) - 0.5 * alto(c), atual, [0.5], sala, prova);
    for (;;) {
      const r = g.next();
      if (r.done) return r.value;
    }
  };

  it('meio metro alto demais, escondido atrás da inclinação: desce até o lugar', () => {
    const h = rodarAte({ ...casa, posicao: [0, 0.93, 0.4], inclinacao: 0.2 }, { ...casa, posicao: [0, 1.45, 0.4], inclinacao: 0.03 });
    expect(Math.abs(h.camera.posicao[1] - 0.93)).toBeLessThan(0.08);
    expect(h.portas).toEqual([0.5]); // refinar não mexe em porta
  });

  it('já no melhor encaixe, fica; e não vai aonde a pessoa vista não caberia', () => {
    expect(rodarAte(casa, casa).camera).toEqual(casa);
    const atual = { ...casa, posicao: [0, 1.45, 0.4] as [number, number, number] };
    expect(rodarAte({ ...casa, posicao: [0, 0.93, 0.4] }, atual, (c) => c.posicao[1] > 1.3).camera.posicao[1]).toBeGreaterThan(1.3);
  });
});
