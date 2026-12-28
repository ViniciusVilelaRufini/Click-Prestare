import { Desvio, girar } from './alinhamento';
import { CameraCalibrada, Ponto, baseDaCamera } from './cena';
import { CASA, NAO_CASA } from './lugar-da-camera';
import { MEIO_CAMPO } from './luz';
import { ImagemDaCamera, VerMolde, compararComMolde, compararDePerto } from './semelhanca';

const camera: CameraCalibrada = { foco: 980, distorcao: -0.28, posicao: [0, 1, 0], giro: 0.4, inclinacao: 0.1, rolagem: 0.02 };
const [LARG, ALT] = [320, 180];
type Cor = [number, number, number];

/** Sorteio com semente: a cena é sempre a mesma. */
function sorteio(semente: number): () => number {
  let s = semente;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

/** Retângulos coloridos espalhados em volta da câmera (quadros, portas, móveis), sem repetição de um lado para o outro. */
const pecas = (() => {
  const r = sorteio(2027);
  return Array.from({ length: 90 }, () => {
    const [giro, altura, tomba] = [r() * 2 * Math.PI, r() * 1.8 - 0.9, r() * Math.PI];
    return { ...baseDaCamera({ ...camera, giro, inclinacao: altura, rolagem: tomba }), larg: 0.08 + r() * 0.22, alt: 0.08 + r() * 0.22, cor: [r(), r(), r()].map((v) => 20 + v * 210) as Cor };
  });
})();

const escalar = (a: Ponto, b: Ponto) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A cor do que há naquela direção. A última peça fica na frente. */
function cenario(d: Ponto): Cor {
  let cor: Cor = [150, 145, 135];
  for (const p of pecas) {
    const z = escalar(d, p.frente);
    if (z > 0 && Math.abs(escalar(d, p.direita)) < p.larg * z && Math.abs(escalar(d, p.cima)) < p.alt * z) cor = p.cor;
  }
  return cor;
}

function pintar(larg: number, alt: number, c: CameraCalibrada, direcao: (x: number, y: number) => [number, number]): Uint8Array {
  const b = baseDaCamera(c);
  const px = new Uint8Array(larg * alt * 4);
  for (let y = 0; y < alt; y++) for (let x = 0; x < larg; x++) {
    const [u, v] = direcao(x, y);
    px.set([...cenario([0, 1, 2].map((i) => b.frente[i] + b.direita[i] * u + b.cima[i] * v) as Ponto), 255], (y * larg + x) * 4);
  }
  return px;
}

/** O molde: vista quadrada, sem distorção, primeira linha embaixo. */
const ver: VerMolde = (c, lado) => pintar(lado, lado, c, (x, y) => [((x + 0.5) / lado) * 2 - 1, ((y + 0.5) / lado) * 2 - 1].map((v) => v * MEIO_CAMPO) as [number, number]);

/** O que a câmera de verdade filma: com a distorção da lente, primeira linha em cima. */
function filmar(c: CameraCalibrada): ImagemDaCamera {
  const px = pintar(LARG, ALT, c, (x, y) => {
    const [a, b] = [(((x + 0.5) / LARG) * 1280 - 640) / c.foco, (360 - ((y + 0.5) / ALT) * 720) / c.foco];
    let [u, v] = [a, b];
    for (let i = 0; i < 20; i++) {
      const k = 1 + c.distorcao * (u * u + v * v);
      [u, v] = [a / k, b / k];
    }
    return [u, v];
  });
  return { px, larg: LARG, alt: ALT };
}

/** Repinta a imagem; o alfa também pode mudar. */
function mudar(i: ImagemDaCamera, f: (cor: Cor, x: number, y: number) => number[]): ImagemDaCamera {
  const px = Uint8ClampedArray.from(i.px);
  for (let k = 0; k < i.larg * i.alt; k++) px.set(f([px[k * 4], px[k * 4 + 1], px[k * 4 + 2]], k % i.larg, Math.floor(k / i.larg)), k * 4);
  return { ...i, px };
}

/** Ângulo entre os eixos das duas câmeras, o maior dos três. */
function longe(a: CameraCalibrada, b: CameraCalibrada): number {
  const [p, q] = [baseDaCamera(a), baseDaCamera(b)];
  return Math.max(...(['frente', 'direita', 'cima'] as const).map((e) => Math.acos(Math.min(1, escalar(p[e], q[e])))));
}

const nota = (i: ImagemDaCamera, c = camera) => compararComMolde(i, c, ver)!.nota;

describe('semelhança com o molde', () => {
  const noLugar = filmar(camera);
  const virada = filmar({ ...camera, giro: camera.giro + 1.5 });

  it('a imagem do próprio lugar combina, e sem passos a câmera não sai de onde está', () => {
    const r = compararComMolde(noLugar, camera, ver)!;
    expect(r.nota).toBeGreaterThan(0.8);
    expect(r.nota).toBeLessThanOrEqual(1.0001);
    expect(longe(r.camera, camera)).toBeLessThan(1e-3);
  });

  it.each([0.8, 1.5, 2.2, Math.PI, -0.8, -1.5, -2.2])('virada %f rad para o lado, não combina', (giro) => {
    expect(nota(filmar({ ...camera, giro: camera.giro + giro }))).toBeLessThan(NAO_CASA);
  });

  it('de cabeça para baixo, não combina', () => {
    expect(nota(filmar({ ...camera, rolagem: camera.rolagem + Math.PI }))).toBeLessThan(NAO_CASA);
  });

  it.each<[string, Cor]>([
    ['metade da luz', [0.5, 0.5, 0.5]],
    ['luz forte', [1.35, 1.35, 1.35]],
    ['lâmpada amarelada', [1.1, 0.95, 0.65]],
  ])('%s não derruba a nota', (_, ganho) => {
    const clareada = mudar(noLugar, (cor) => [...cor.map((v, k) => v * ganho[k]), 255]);
    expect(nota(clareada)).toBeGreaterThan(nota(noLugar) - 0.15);
    // E a luz também não faz o lugar errado parecer certo.
    expect(nota(mudar(virada, (cor) => [...cor.map((v, k) => v * ganho[k]), 255]))).toBeLessThan(NAO_CASA);
  });

  it.each<Desvio>([[0.04, 0, 0], [-0.05, 0.03, 0], [0.03, -0.03, 0.03]])('acha o giro pequeno (%f, %f, %f)', (...d) => {
    const verdadeira = girar(camera, d);
    const imagem = filmar(verdadeira);
    const r = compararComMolde(imagem, camera, ver, [0.04, 0.015, 0.005])!;
    expect(r.nota).toBeGreaterThan(nota(imagem));
    expect(r.nota).toBeGreaterThanOrEqual(CASA);
    expect(longe(r.camera, verdadeira)).toBeLessThan(longe(camera, verdadeira) / 2);
    expect(longe(r.camera, verdadeira)).toBeLessThan(0.015);
  });

  it('procurar giros pequenos não faz o lugar errado combinar', () => {
    expect(compararComMolde(virada, camera, ver, [0.04, 0.015, 0.005])!.nota).toBeLessThan(CASA);
  });

  it('de perto: o lugar certo passa com folga e o errado não', () => {
    expect(compararDePerto(noLugar, camera, ver)!).toBeGreaterThan(0.7);
    expect(compararDePerto(virada, camera, ver)!).toBeLessThan(0.3);
    expect(compararDePerto(mudar(noLugar, (cor) => [...cor, 0]), camera, ver)).toBeNull();
  });

  it('de perto: parede lisa não passa por janela de ripas', () => {
    // Metade da vista é claro-escuro em ripas finas; o molde falso tem, no lugar, a cor média delas.
    const ripa = (y: number) => (Math.floor(y * 90) % 2 ? 60 : 160);
    const cena = (ripas: boolean): VerMolde => (_, lado) => {
      const px = new Uint8Array(lado * lado * 4);
      for (let y = 0; y < lado; y++) for (let x = 0; x < lado; x++) {
        const v = x < lado / 2 ? (ripas ? ripa(y / lado) : 105) : 40;
        px.set([v, v, v, 255], (y * lado + x) * 4);
      }
      return px;
    };
    const reta = { ...camera, distorcao: 0 };
    const px = new Uint8Array(LARG * ALT * 4);
    for (let y = 0; y < ALT; y++) for (let x = 0; x < LARG; x++) {
      const v = x < LARG / 2 ? ripa(0.5 + (0.5 - y / ALT) * 0.7) : 40;
      px.set([v, v, v, 255], (y * LARG + x) * 4);
    }
    const imagem = { px, larg: LARG, alt: ALT };
    expect(compararDePerto(imagem, reta, cena(true))!).toBeGreaterThan(compararDePerto(imagem, reta, cena(false))! + 0.2);
  });

  it('gente demais na frente: não diz nada', () => {
    const tampar = (ate: number) => mudar(noLugar, (cor, x) => [...cor, x < LARG * ate ? 0 : 255]);
    expect(compararComMolde(tampar(1), camera, ver)).toBeNull();
    expect(compararComMolde(tampar(0.8), camera, ver)).toBeNull();
    expect(compararComMolde(tampar(0.4), camera, ver)).not.toBeNull();
  });

  it('uma pessoa pequena apagada não muda a conclusão, seja qual for a roupa dela', () => {
    const comPessoa = (i: ImagemDaCamera, roupa: Cor) => mudar(i, (cor, x, y) => (x > 140 && x < 185 && y > 50 ? [...roupa, 0] : [...cor, 255]));
    for (const roupa of [[255, 0, 0], [0, 0, 0], [255, 255, 255]] as Cor[]) {
      expect(Math.abs(nota(comPessoa(noLugar, roupa)) - nota(noLugar))).toBeLessThan(0.1);
      expect(nota(comPessoa(virada, roupa))).toBeLessThan(NAO_CASA);
    }
  });
});
