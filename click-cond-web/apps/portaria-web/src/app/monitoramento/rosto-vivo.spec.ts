import * as THREE from 'three';
import { TRACOS, encaixarCabeca } from './cabeca';
import { CameraCalibrada, Ponto, noQuadroDaCamera } from './cena';
import { PessoaNaCena } from './corpo';
import { Desenrolador, PRENDE, RostoVivo, influencia, notaDoRosto, puxoes, repartir } from './rosto-vivo';

// O three só existe como módulo ES e pede WebGL: aqui a placa é de mentira, só as decisões contam.
jest.mock('three', () => ({ Texture: class {}, WebGLRenderTarget: class {} }));

const camera: CameraCalibrada = { foco: 950, distorcao: -0.05, posicao: [0, 1.2, 0], giro: 0, inclinacao: 0, rolagem: 0 };

/** Pessoa olhando para a câmera, virada `giro` radianos, a `longe` metros. */
function pessoa({ giro = 0, longe = 1, de = 'webcam' as 'webcam' | 'facial', boca = 0 } = {}): PessoaNaCena {
  const centro: Ponto = [longe, 1.2, 0];
  const [c, s] = [Math.cos(giro), Math.sin(giro)];
  const [frente, direita]: Ponto[] = [[-c, 0, -s], [s, 0, -c]];
  const pontos = Array.from({ length: 33 }, (_, i) => {
    const [d, u, f] = TRACOS[i] ?? [0, -0.5, 0];
    const p = centro.map((v, k) => v + d * direita[k] + (k === 1 ? u - (i === 9 || i === 10 ? boca : 0) : 0) + f * frente[k]) as Ponto;
    const q = noQuadroDaCamera(p, camera)!;
    return { x: q[0], y: q[1], m: [0, 0, 0] as Ponto, visivel: 0.95 };
  });
  return { de, corpo: { pontos, caixa: { esq: 0, dir: 1, topo: 0, base: 1 } }, p: centro, escala: 1 };
}
const cabecaDe = (p: PessoaNaCena, longe = 1) => encaixarCabeca(p.corpo.pontos, camera, longe, 1)!;

describe('rosto ao vivo no boneco', () => {
  it('de frente e perto vale mais; de lado ou longe demais não serve', () => {
    const nota = (o: Parameters<typeof pessoa>[0]) => {
      const p = pessoa(o);
      const h = cabecaDe(p, o?.longe ?? 1);
      return h ? notaDoRosto(p, camera, h) : 0;
    };
    expect(nota({})).toBeGreaterThan(nota({ giro: 0.7 }));
    expect(nota({ longe: 1 })).toBeGreaterThan(nota({ longe: 2.5 }));
    expect(nota({ longe: 9 })).toBe(0);
    expect(nota({ giro: 1.45 })).toBe(0);
  });

  it('rosto igual ao médio não é puxado; boca mais baixa puxa a imagem para baixo, sem exagero', () => {
    const p = pessoa();
    for (const [x, y] of puxoes(p, camera, cabecaDe(p))) expect(Math.hypot(x, y)).toBeLessThan(0.003);
    const q = pessoa({ boca: 0.012 });
    const [, , , e, d] = puxoes(q, camera, cabecaDe(p));
    expect(e[1]).toBeLessThan(-0.005);
    expect(d[1]).toBeLessThan(-0.005);
    expect(Math.abs(puxoes(pessoa({ boca: 0.3 }), camera, cabecaDe(p))[3][1])).toBeLessThanOrEqual(0.08);
  });

  it('cada traço cai exatamente no lugar, mesmo com os vizinhos puxando para outro lado', () => {
    const puxa: [number, number][] = [[0.02, -0.01], [-0.01, 0.005], [0.004, 0.012], [0, -0.02], [0.015, 0]];
    const { todo, cada } = repartir(puxa);
    PRENDE.forEach((i, n) => {
      for (const k of [0, 1]) expect(todo[k] + cada.reduce((s, v, m) => s + v[k] * influencia(TRACOS[i], TRACOS[PRENDE[m]]), 0)).toBeCloseTo(puxa[n][k], 6);
    });
  });

  const video = new THREE.Texture();
  const rodar = () => {
    const usadas: string[] = [];
    const placa = { pintar: (_: unknown, { p }: { p: PessoaNaCena }) => usadas.push(p.de) } as unknown as Desenrolador;
    const r = new RostoVivo();
    const ler = (t: number, ...ps: PessoaNaCena[]) => r.ler(ps.map((p) => ({ p, c: camera, video })), placa, t);
    return { r, ler, usadas };
  };

  it('aparece aos poucos, só depois de haver um rosto', () => {
    const { r, ler } = rodar();
    r.andar(0.5);
    expect(r.forca).toBe(0);
    ler(0, pessoa());
    r.andar(0.1);
    expect(r.forca).toBeGreaterThan(0);
    expect(r.forca).toBeLessThan(0.5);
  });

  it('não fica trocando de câmera: só muda se a outra for bem melhor por um tempo, ou se esta parar de ver', () => {
    const { ler, usadas } = rodar();
    const [boa, ruim] = [pessoa({ de: 'facial' }), pessoa({ giro: 0.9 })];
    ler(0, ruim);
    ler(100, ruim, boa);
    expect(usadas.at(-1)).toBe('webcam');
    for (let t = 200; t <= 1_400; t += 100) ler(t, ruim, boa);
    expect(usadas.at(-1)).toBe('facial');
    ler(1_500, ruim); // falhou uma leitura: espera
    expect(usadas.at(-1)).toBe('facial');
    ler(2_500, ruim);
    expect(usadas.at(-1)).toBe('webcam');
  });
});
