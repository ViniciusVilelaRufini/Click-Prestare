import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { quantasPessoas, agoraNoLocal } from './agora-no-local';
import { CameraCalibrada, IdCamera } from './cena';
import { Identidades } from './identidades';
import { Contexto, MesmaPessoa } from './mesma-pessoa';
import { Rastro } from './rastros';

const cam = (giro: number, posicao: [number, number, number]): CameraCalibrada => ({ foco: 950, distorcao: -0.1, posicao, giro, inclinacao: 0, rolagem: 0 });
// Uma de cada lado da sala, olhando uma para a outra.
const lugares = { facial: cam(0, [0, 1.5, 0]), webcam: cam(Math.PI, [4, 1.5, 0]) };
const NO_MEIO = (0.16 * 950) / 1280 / 2; // rosto a 2 m
const rosto = (x: number, larg = NO_MEIO): RostoNoQuadro => ({ esq: x - larg / 2, topo: 0.45, larg, alt: 0.1, confianca: 0.9, giro: 0 });
const rastro = (id: number, camera: IdCamera, x = 0.5, vistoEm = 0, larg = NO_MEIO): Rastro => ({ id, camera, rosto: rosto(x, larg), cabeca: { x, y: 0.5, larg: NO_MEIO }, desde: 0, vistoEm, leituras: 5 });
const pessoa = (n: number) => ({ chave: `morador:${n}`, tipo: 'morador', nome: `P${n}`, unidade: null });
const dizer = (i: Identidades, id: number, n: number) => { i.consultando(id, 1, 0); i.respondeu(id, { estado: 'certo', pessoa: pessoa(n) }); };

const conferidas: Contexto = { noLugar: lugares, mesmaSala: true };
const umaFora: Contexto = { noLugar: { webcam: lugares.webcam }, mesmaSala: true };
const [F, W] = [rastro(1, 'facial'), rastro(2, 'webcam')];
/** A 4 m da webcam e 2,6 m para o lado. */
const LONGE = rastro(2, 'webcam', 0.02, 0, NO_MEIO / 2);

const sorteio = (semente: number) => () => (semente = (semente * 16807) % 2147483647) / 2147483647;
type Passo = [number, number, number];

/** Gente sentada: para, mexe-se por um instante, para de novo. */
function jeito(r: () => number, n: number): Passo[] {
  const v: Passo[] = [];
  while (v.length < n) {
    for (let k = 3 + Math.floor(r() * 12); k > 0; k--) v.push([0, 0, 0]);
    const d = [(r() - 0.5) * 0.9, (r() - 0.5) * 0.5, (r() - 0.5) * 0.4];
    for (let k = 1 + Math.floor(r() * 4); k > 0; k--) v.push(d.map((q) => q * (0.6 + 0.8 * r())) as Passo);
  }
  return v.slice(0, n);
}

/** O que uma câmera mede: vista do lado dela, com tremida do detector e falhas. */
function filmar(id: number, camera: IdCamera, v: Passo[], r: () => number): Rastro[] {
  const [a, larg, c] = [r() * 6.28, 0.05 + r() * 0.1, { x: 0.5, y: 0.5 }];
  const t = () => (r() - 0.5) * 0.06 * larg;
  let vistoEm = 0;
  return v.map(([x, y, z], i) => {
    c.x += (x * Math.cos(a) + z * Math.sin(a)) * larg;
    c.y += y * larg;
    if (r() > 0.08) vistoEm = (i + 1) * 300;
    return { id, camera, rosto: null, cabeca: { x: c.x + t(), y: c.y + t(), larg: larg * (1 + (z * Math.cos(a) - x * Math.sin(a)) * 0.3) + t() }, desde: 0, vistoEm, leituras: 9 };
  });
}

/** O par `k`: a mesma pessoa nas duas câmeras, ou uma em cada. */
function duasCameras(k: number, leituras: number, mesma: boolean): [Rastro[], Rastro[]] {
  const r = sorteio(1000 + k * 77);
  for (let q = 0; q < 9; q++) r();
  const v = jeito(r, leituras);
  return [filmar(1, 'facial', v, r), filmar(2, 'webcam', mesma ? v : jeito(r, leituras), r)];
}

function depois(m: MesmaPessoa, l: Rastro[], c: Contexto, vezes = 4, i = new Identidades()) {
  for (let k = 0; k < vezes; k++) m.ler(l, i, c);
  return m.junta(l[0], l[1]);
}

describe('a mesma pessoa em duas câmeras', () => {
  it('com as câmeras no lugar, a posição decide', () => {
    expect(depois(new MesmaPessoa(), [F, W], conferidas)).toBe('sim');
    expect(depois(new MesmaPessoa(), [F, LONGE], conferidas)).toBeNull();
  });

  it('um quadro ruim não divide a pessoa em duas', () => {
    const m = new MesmaPessoa();
    depois(m, [F, W], conferidas, 8);
    expect(depois(m, [F, LONGE], conferidas, 2)).toBe('sim');
    expect(depois(m, [F, LONGE], conferidas, 12)).toBeNull();
  });

  it('câmera fora do lugar: sozinhos na mesma sala é talvez; em lugares diferentes, nunca', () => {
    expect(depois(new MesmaPessoa(), [F, W], umaFora, 20)).toBe('talvez');
    expect(depois(new MesmaPessoa(), [F, W], { noLugar: {}, mesmaSala: false }, 20)).toBeNull();
  });

  it('câmera fora do lugar: mexer-se junto prova que é a mesma; mexer-se sozinho, que são duas', () => {
    const passos = [0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0];
    const rodar = (junto: boolean) => {
      const m = new MesmaPessoa();
      let x = 0.3;
      [...passos, ...passos, ...passos].forEach((p, i) => {
        x += p * 0.02;
        m.ler([rastro(1, 'facial', 1 - x, i + 1), rastro(2, 'webcam', junto ? x : 0.5, i + 1)], new Identidades(), umaFora);
      });
      return m.junta(F, W);
    };
    expect(rodar(true)).toBe('sim');
    expect(rodar(false)).toBeNull();
  });

  it('chega uma terceira pessoa: quem já estava junto continua, e a nova não entra no talvez', () => {
    const m = new MesmaPessoa();
    depois(m, [F, W], conferidas);
    const nova = rastro(3, 'webcam', 0.9);
    m.ler([F, W, nova], new Identidades(), umaFora);
    expect([m.junta(F, W), m.junta(F, nova)]).toEqual(['sim', null]);
  });

  /** Uma câmera erra a distância em até 30 %: o rosto parece maior ou menor do que é. */
  it('longe das câmeras, o erro da distância não divide a pessoa em duas', () => {
    const sala = { facial: cam(0, [0, 1.5, 0]), webcam: cam(Math.PI, [8, 1.5, 0]) }; // a pessoa está a 4 m das duas
    const [f, w] = [rastro(1, 'facial', 0.5, 0, NO_MEIO / 2 / 1.3), rastro(2, 'webcam', 0.5, 0, NO_MEIO / 2 / 1.3)];
    expect(depois(new MesmaPessoa(), [f, w], { noLugar: sala, mesmaSala: true }, 20)).not.toBeNull();
  });

  it('de perfil, sem rosto numa das câmeras: o 3D junta os corpos, mesmo com o movimento dizendo que não', () => {
    const inquieto = Array.from({ length: 200 }, (_, i): Passo => (i % 8 < 2 ? [0.3, 0.1, 0] : [0, 0, 0]));
    const [a, b] = [filmar(1, 'facial', inquieto, sorteio(5)), filmar(2, 'webcam', inquieto.map((): Passo => [0, 0, 0]), sorteio(9))];
    const ver = (no3d: Contexto['no3d']) => {
      const m = new MesmaPessoa();
      a.forEach((r, i) => m.ler([r, b[i]], new Identidades(), { ...conferidas, no3d }));
      return m.junta(a[0], b[0]);
    };
    expect(ver(() => 'juntos')).toBe('sim');
    expect(ver(() => null)).toBeNull();
    expect(ver(() => 'separados')).toBeNull();
  });

  it('juntos no 3D só por um instante (cruzaram-se) não basta', () => {
    const m = new MesmaPessoa();
    const [f, w] = [{ ...F, rosto: null }, { ...W, rosto: null }];
    for (let k = 0; k < 40; k++) m.ler([f, w], new Identidades(), { ...conferidas, no3d: () => (k % 8 < 4 ? 'juntos' : 'separados') });
    expect(m.junta(f, w)).toBe('talvez');
  });

  it('posição e movimento discordam: talvez', () => {
    const ver = (mesma: boolean, onde: number) => {
      const m = new MesmaPessoa();
      const inquieto = Array.from({ length: 200 }, (_, i): Passo => (i % 8 < 2 ? [0.3, 0.1, 0] : [0, 0, 0]));
      const parado = inquieto.map((): Passo => [0, 0, 0]);
      const [a, b] = mesma ? duasCameras(3, 200, true) : [filmar(1, 'facial', inquieto, sorteio(5)), filmar(2, 'webcam', parado, sorteio(9))];
      const naWebcam = rosto(onde, onde === 0.5 ? NO_MEIO : NO_MEIO / 2);
      a.forEach((r, i) => m.ler([{ ...r, rosto: rosto(0.5) }, { ...b[i], rosto: naWebcam }], new Identidades(), conferidas));
      return m.junta(a[0], b[0]);
    };
    expect(ver(true, 0.5)).toBe('sim');
    expect(ver(true, 0.02)).toBe('talvez');
    expect(ver(false, 0.5)).toBe('talvez');
    expect(ver(false, 0.02)).toBeNull();
  });

  it('só pelo movimento: em 10 minutos quase nunca junta duas pessoas, e acha a mesma em uns 40 s', () => {
    const N = 200;
    /** Em quantos pares (%) chegou a dizer "sim" dentro das leituras dadas. */
    const disseSim = (mesma: boolean, leituras: number) => {
      let n = 0;
      for (let k = 0; k < N; k++) {
        const [a, b] = duasCameras(k, leituras, mesma);
        const [m, i] = [new MesmaPessoa(), new Identidades()];
        if (a.some((r, t) => (m.ler([r, b[t]], i, umaFora), m.junta(r, b[t]) === 'sim'))) n++;
      }
      return (100 * n) / N;
    };
    expect(disseSim(false, 2_000)).toBeLessThanOrEqual(1);
    expect(disseSim(true, 137)).toBeGreaterThan(50);
  });

  it('o "sim" do movimento caduca quando as duas param', () => {
    const [a, b] = duasCameras(3, 200, true);
    const [m, i] = [new MesmaPessoa(), new Identidades()];
    a.forEach((r, t) => m.ler([r, b[t]], i, umaFora));
    expect(m.junta(a[0], b[0])).toBe('sim');
    const [pa, pb] = [a[199], b[199]];
    for (let t = 0; t < 1_000; t++) m.ler([pa, pb].map((r) => ({ ...r, vistoEm: 1e6 + t })), i, umaFora);
    expect(m.junta(pa, pb)).toBe('talvez');
  });

  it('uma no terminal e duas na webcam: qualquer uma das duas pode ser ela', () => {
    const m = new MesmaPessoa();
    const l = [F, rastro(2, 'webcam', 0.3), rastro(3, 'webcam', 0.7)];
    m.ler(l, new Identidades(), umaFora);
    expect([m.junta(l[0], l[1]), m.junta(l[0], l[2]), m.junta(l[1], l[2])]).toEqual(['talvez', 'talvez', null]);
    expect(quantasPessoas(agoraNoLocal(l, new Identidades(), m.junta))).toBe('2 a 3 pessoas');
  });

  it('duas na webcam perto da mesma do terminal: não escolhe uma', () => {
    const l = [F, rastro(2, 'webcam', 0.5), rastro(3, 'webcam', 0.52)];
    const m = new MesmaPessoa();
    depois(m, l, conferidas, 9);
    expect([m.junta(l[0], l[1]), m.junta(l[0], l[2])]).toEqual(['talvez', 'talvez']);
  });

  it('nome certo vence tudo', () => {
    const i = new Identidades();
    dizer(i, 1, 1);
    dizer(i, 2, 2);
    expect(depois(new MesmaPessoa(), [F, W], conferidas, 9, i)).toBeNull();
  });

  it('a lista conta a dúvida: 1 a 2 pessoas', () => {
    const l = agoraNoLocal([F, W], new Identidades(), () => 'talvez');
    expect(l).toHaveLength(1);
    expect(l[0].talvez.map((p) => p.rastros)).toEqual([[W]]);
    expect(l[0].rastros).toEqual([F]);
    expect(quantasPessoas(l)).toBe('1 a 2 pessoas');
    expect(quantasPessoas(agoraNoLocal([F, W], new Identidades(), () => 'sim'))).toBe('1 pessoa');
    expect(quantasPessoas([])).toBe('0 pessoas');
  });
});
