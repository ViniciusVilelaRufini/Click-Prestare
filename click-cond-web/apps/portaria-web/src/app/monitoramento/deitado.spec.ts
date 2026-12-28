import { CameraCalibrada, Cena, Ponto } from './cena';
import { deitadaEm } from './deitado';
import { JUNTA, montarEsqueleto } from './esqueleto';
import { posar } from './manequim';
import { POSES, PoseDeProva, pessoaDeProva, pontosNaCena } from './poses-de-prova';

const cama: Cena['caixas'][number] = { nome: 'Cama', min: [1, 0, -0.8], max: [3, 0.58, 0.8] };
const camera: CameraCalibrada = { foco: 950, distorcao: 0, posicao: [-0.4, 1.3, 0], giro: 0, inclinacao: -0.1, rolagem: 0 };
/** De costas na cama, pés para a câmera. */
const deitada: PoseDeProva = { bacia: [0, 0.7, 0], inclina: [-Math.PI / 2, 0], tornozelos: [[-0.1, 0.68, 0.8], [0.1, 0.68, 0.8]], joelhos: [[0, 1, 0], [0, 1, 0]], lugar: [1.9, 0.1], giro: Math.PI };
/** Como o detector a entrega: encolhida para o lado da câmera, e por isso perto e pequena. */
function encolhida(p = pessoaDeProva(deitada, camera)) {
  p.corpo.pontos = p.corpo.pontos.map((k) => ({ ...k, m: [k.m[0], k.m[1], k.m[2] * 0.4] as Ponto }));
  return { ...p, escala: 0.62, p: p.p.map((v, i) => camera.posicao[i] + (v - camera.posicao[i]) * 0.62) as Ponto };
}

describe('pessoa deitada na cama', () => {
  const real = pontosNaCena(deitada);

  it('fica em cima do colchão, do tamanho de gente, onde está mesmo', () => {
    const p = encolhida();
    expect(deitadaEm(p, camera, [cama])!.quanto).toBeGreaterThan(0.95);
    const e = montarEsqueleto(p, camera, [cama]);
    expect(e.escala).toBeGreaterThan(0.95);
    for (const [j, i] of [[JUNTA.ombro, 11], [JUNTA.quadril, 23], [JUNTA.joelho, 25]]) for (const s of [0, 1]) expect(Math.hypot(...e.juntas[j + s].map((v, k) => v - real[i + s][k]))).toBeLessThan(0.2);
    for (const q of posar(e)) if (q[0] > cama.min[0]) expect(q[1]).toBeGreaterThan(cama.max[1]);
  });

  it('pernas fora do quadro continuam na cama, e não descem para o chão', () => {
    const p = encolhida(pessoaDeProva({ ...deitada, escondidos: [27, 28, 29, 30, 31, 32] }, camera));
    const { juntas } = montarEsqueleto(p, camera, [cama]);
    for (const s of [0, 1]) expect(juntas[JUNTA.tornozelo + s][1]).toBeGreaterThan(cama.max[1]);
  });

  it('leitura ruim, com os joelhos tampados e o quadril dentro do colchão: ninguém fica afundado', () => {
    const p = pessoaDeProva({ ...deitada, bacia: [0, 0.4, 0], tornozelos: [[-0.1, 0.4, 0.8], [0.1, 0.4, 0.8]], escondidos: [25, 26, 27, 28, 29, 30, 31, 32] }, camera);
    expect(deitadaEm(p, camera, [cama])).toBeNull();
    for (const q of montarEsqueleto(p, camera, [cama]).juntas) if (q[0] > cama.min[0]) expect(q[1]).toBeGreaterThan(cama.max[1]);
  });

  it.each<[string, PoseDeProva]>([
    ['em pé na frente da cama', { lugar: [0.8, 0] }],
    ['abaixada na frente da cama', { ...POSES['abaixar para pegar'], lugar: [0.8, 0] }],
    ['sentada na beira', { ...POSES['sentar'], bacia: [0, 0.66, 0], lugar: [1.15, 0], giro: Math.PI }],
    ['sentada no meio da cama', { bacia: [0, 0.7, 0], tornozelos: [[-0.1, 0.65, 0.8], [0.1, 0.65, 0.8]], joelhos: [[0, 1, 0], [0, 1, 0]], lugar: [2.2, 0], giro: Math.PI }],
  ])('%s não é deitada', (_, pose) => expect(deitadaEm(pessoaDeProva(pose, camera), camera, [cama])?.quanto ?? 0).toBeLessThan(0.05));
});
