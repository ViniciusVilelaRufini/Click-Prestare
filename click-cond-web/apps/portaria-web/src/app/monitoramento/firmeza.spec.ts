import { CameraCalibrada, Cena, Ponto, baseDaCamera } from './cena';
import { Corpo, LeituraCorpos, corposNaCena } from './corpo';
import { Firmeza } from './firmeza';

const camera = (muda: Partial<CameraCalibrada> = {}): CameraCalibrada => ({ foco: 900, distorcao: -0.1, posicao: [0, 1.5, 0], giro: 0, inclinacao: -0.1, rolagem: 0, ...muda });
const facial = camera();
const webcam = camera({ posicao: [2.5, 1.4, -2.4], giro: Math.PI / 2 });
const cena = { sala: { min: [0, 0, -3], max: [6, 3, 3] }, caixas: [], cameras: { facial, webcam } } as unknown as Cena;
/** Do quadril, no mundo: nariz, ombros, cotovelos, quadris e joelhos nos lugares do detector. */
const FORMA: Record<number, Ponto> = { 0: [-0.05, 0.65, 0], 11: [0, 0.45, 0.2], 12: [0, 0.45, -0.2], 13: [0, 0.2, 0.25], 14: [0, 0.2, -0.25], 23: [0, 0, 0.1], 24: [0, 0, -0.1], 25: [0, -0.45, 0.1], 26: [0, -0.45, -0.1] };

/** O que a câmera lê da pessoa em `p`. `maior`: ela é maior que o esqueleto médio do detector, e a câmera sozinha erra a distância. */
function ler(p: Ponto, c: CameraCalibrada, { maior = 1, tremeZ = 0, vistos = 33, extras = false } = {}): LeituraCorpos {
  const b = baseDaCamera(c);
  const em = (v: Ponto, e: Ponto) => v[0] * e[0] + v[1] * e[1] + v[2] * e[2];
  const pontos = Array.from({ length: 33 }, (_, i) => {
    const f = FORMA[i];
    if (!f) return { x: 0, y: 0, m: [0, 0, 0] as Ponto, visivel: extras ? 0.95 : 0 };
    const v = f.map((x, k) => x * maior + p[k] - c.posicao[k]) as Ponto;
    const z = em(v, b.frente);
    const [u, w] = [em(v, b.direita) / z, -em(v, b.cima) / z];
    const k = 1 + c.distorcao * (u * u + w * w);
    return { x: 0.5 + (c.foco * u * k) / 1280, y: 0.5 + (c.foco * w * k) / 720, m: [em(f, b.direita), -em(f, b.cima), em(f, b.frente) + tremeZ] as Ponto, visivel: i < vistos ? 0.95 : 0.1 };
  });
  const c0: Corpo = { pontos, caixa: { esq: 0.4, dir: 0.6, topo: 0, base: 0.5 } };
  return { corpos: [c0], mascara: new Uint8Array(1), larg: 1, alt: 1 };
}

const certo: Ponto = [2.5, 0.7, 0.3];
const espalha = (ps: Ponto[]) => Math.max(...[0, 1, 2].map((e) => Math.max(...ps.map((p) => p[e])) - Math.min(...ps.map((p) => p[e]))));

describe('pessoa firme no lugar', () => {
  it('as duas câmeras juntas acham a distância que uma só erra', () => {
    const por = new Firmeza();
    let p: Ponto = [0, 0, 0];
    for (let t = 0; t < 6_000; t += 100) [{ p }] = corposNaCena({ facial: ler(certo, facial, { maior: 1.2 }), webcam: ler(certo, webcam, { maior: 1.2 }) }, cena, 0.8, { por, agora: t });
    expect(Math.hypot(...p.map((v, i) => v - certo[i]))).toBeLessThan(0.08);
    const [so] = corposNaCena({ facial: ler(certo, facial, { maior: 1.2 }), webcam: null }, cena);
    expect(Math.hypot(...so.p.map((v, i) => v - certo[i]))).toBeGreaterThan(0.25);
  });

  it('parada, com a leitura tremendo e uma câmera falhando, o boneco quase não anda', () => {
    const [firmes, soltas]: Ponto[][] = [[], []];
    const por = new Firmeza();
    for (let k = 0; k < 120; k++) {
      const treme = 0.12 * Math.sin(k * 2.4);
      const leituras = { facial: k % 7 === 3 ? null : ler(certo, facial, { maior: 1.2 + treme * 0.6, vistos: k % 2 ? 33 : 14 }), webcam: ler(certo, webcam, { maior: 1.2 - treme * 0.6, vistos: k % 3 ? 33 : 14 }) };
      const [a] = corposNaCena(leituras, cena, 0.8, { por, agora: k * 100 });
      const [b] = corposNaCena(leituras, cena);
      if (k > 50) (firmes.push(a.p), soltas.push(b.p));
    }
    expect(espalha(soltas)).toBeGreaterThan(0.25);
    expect(espalha(firmes)).toBeLessThan(0.06);
  });

  it('quem anda é acompanhado: em meio segundo parado já está no lugar', () => {
    const por = new Firmeza();
    let p: Ponto = [0, 0, 0];
    for (let k = 0; k <= 45; k++) {
      const x = 2 + Math.min(2, Math.max(0, k - 20) * 0.1);
      [{ p }] = corposNaCena({ facial: ler([x, 0.95, 0], facial), webcam: null }, cena, 0.8, { por, agora: k * 100 });
    }
    expect(Math.abs(p[0] - 4)).toBeLessThan(0.25);
  });

  it('a câmera que manda não troca por uma leitura melhor de passagem; troca se durar', () => {
    const por = new Firmeza();
    const ver = (t: number, naWebcam: number) => corposNaCena({ facial: ler(certo, facial, { extras: true }), webcam: ler(certo, webcam, { vistos: naWebcam, extras: naWebcam === 33 }) }, cena, 0.8, { por, agora: t })[0].de;
    expect(ver(0, 33)).toBe('webcam');
    expect(ver(100, 14)).toBe('webcam');
    expect(ver(200, 33)).toBe('webcam');
    for (let t = 300; t < 1_000; t += 100) expect(ver(t, 14)).toBe('webcam');
    expect(ver(1_200, 14)).toBe('facial');
  });
});
