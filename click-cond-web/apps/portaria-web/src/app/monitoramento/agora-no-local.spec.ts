import { RostoNoQuadro } from '../shared/rosto-guia/dica-rosto';
import { MelhorCamera, agoraNoLocal, pessoaNaCaixa } from './agora-no-local';
import { CameraCalibrada, Cena, IdCamera, noQuadroDaCamera } from './cena';
import { Identidades } from './identidades';
import { Rastro } from './rastros';
import { serveParaNome } from './recorte-rosto';

const cam = (giro: number, posicao: [number, number, number]): CameraCalibrada => ({ foco: 950, distorcao: -0.1, posicao, giro, inclinacao: 0, rolagem: 0 });
// Uma de cada lado da sala, olhando uma para a outra.
const cena = { cameras: { facial: cam(0, [0, 1.5, 0]), webcam: cam(Math.PI, [4, 1.5, 0]) } } as unknown as Cena;
const rosto = (x: number, larg: number, giro = 0): RostoNoQuadro => ({ esq: x - larg / 2, topo: 0.45, larg, alt: 0.1, confianca: 0.9, giro });
const rastro = (id: number, camera: IdCamera, r: RostoNoQuadro | null, x = 0.5): Rastro => ({ id, camera, rosto: r, cabeca: { x: r ? r.esq + r.larg / 2 : x, y: 0.5, larg: r?.larg ?? 0.06 }, desde: id * 100, vistoEm: 0, leituras: 5 });
const pessoa = (n: number) => ({ chave: `morador:${n}`, tipo: 'morador', nome: `P${n}`, unidade: null });
const NO_MEIO = (0.16 * 950) / 1280 / 2; // rosto a 2 m
const dizer = (i: Identidades, id: number, n: number) => { i.consultando(id, 1, 0); i.respondeu(id, { estado: 'certo', pessoa: pessoa(n) }); };

describe('agora no local', () => {
  it('com o molde, a mesma pessoa vista pelas duas câmeras é uma linha só', () => {
    const l = agoraNoLocal([rastro(2, 'webcam', rosto(0.5, NO_MEIO)), rastro(1, 'facial', rosto(0.5, NO_MEIO))], new Identidades(), cena);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id: 1, desde: 100, titulo: 'Pessoa' });
  });

  it('sem molde só o nome certo junta; nomes diferentes nunca se juntam', () => {
    const [a, b] = [rastro(1, 'facial', rosto(0.5, NO_MEIO)), rastro(2, 'webcam', rosto(0.5, NO_MEIO))];
    const i = new Identidades();
    expect(agoraNoLocal([a, b], i, null)).toHaveLength(2);
    dizer(i, 1, 1);
    dizer(i, 2, 1);
    expect(agoraNoLocal([a, b], i, null).map((p) => p.titulo)).toEqual(['P1']);
    const j = new Identidades();
    dizer(j, 1, 1);
    dizer(j, 2, 2);
    expect(agoraNoLocal([a, b], j, cena)).toHaveLength(2);
  });

  it('o clique no boneco acha de quem ele é, e longe de todos não acha ninguém', () => {
    const [a, b] = [rastro(1, 'webcam', rosto(0.3, NO_MEIO)), rastro(2, 'webcam', rosto(0.7, NO_MEIO))];
    const lista = agoraNoLocal([a, b], new Identidades(), cena);
    const caixa = { esq: 0.6, dir: 0.8, topo: 0.4, base: 1 };
    expect(pessoaNaCaixa(lista, 'webcam', caixa)?.id).toBe(2);
    expect(pessoaNaCaixa(lista, 'facial', caixa)).toBeNull();
    expect(pessoaNaCaixa(lista, 'webcam', { ...caixa, esq: 0.85, dir: 0.95 })).toBeNull();
  });

  it('noQuadroDaCamera recusa ponto atrás da câmera', () => {
    expect(noQuadroDaCamera([-1, 1.5, 0], cena.cameras.facial)).toBeNull();
    expect(noQuadroDaCamera([2, 1.5, 0], cena.cameras.facial)).toEqual([0.5, 0.5]);
  });

  it('troca de câmera só depois de 1,5 s vendo melhor', () => {
    const m = new MelhorCamera();
    const larg = { facial: 1280, webcam: 1280 };
    const [f, w] = [rastro(1, 'facial', rosto(0.5, 0.1)), rastro(2, 'webcam', rosto(0.5, 0.08))];
    expect(m.escolher([f, w], larg, 0)?.id).toBe(1);
    const costas = { ...f, rosto: null };
    expect(m.escolher([costas, w], larg, 1000)?.id).toBe(1);
    expect(m.escolher([f, w], larg, 1500)?.id).toBe(1); // voltou: recomeça a contar
    expect(m.escolher([costas, w], larg, 2000)?.id).toBe(1);
    expect(m.escolher([costas, w], larg, 3500)?.id).toBe(2);
    expect(m.escolher([w], larg, 3600)?.id).toBe(2);
    expect(m.escolher([], larg, 3700)).toBeNull();
  });

  it('só pergunta o nome com rosto de 80 px, de frente e nítido', () => {
    expect(serveParaNome(rosto(0.5, 0.0625), 1280, 100)).toBe(true);
    expect(serveParaNome(rosto(0.5, 0.06), 1280, 100)).toBe(false);
    expect(serveParaNome(rosto(0.5, 0.1, 0.5), 1280, 100)).toBe(false);
    expect(serveParaNome(rosto(0.5, 0.1), 1280, 20)).toBe(false);
  });
});
