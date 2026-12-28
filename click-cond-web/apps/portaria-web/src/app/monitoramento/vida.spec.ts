import { Ponto } from './cena';
import { Acompanhamento, Esqueleto, JUNTA, emPe, montarEsqueleto } from './esqueleto';
import { posar } from './manequim';
import { MAO_RELAXADA, lerMao } from './maos';
import { Passada } from './passada';
import { juntarPorte, lerPorte } from './porte';
import { CAMERA_DE_PROVA, POSES, PoseDeProva, pessoaDeProva } from './poses-de-prova';
import { Vida } from './vida';

const QUADRO_MS = 1000 / 60;
const J = JUNTA;
const plano = (a: Ponto, b: Ponto) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** Desenha quadro a quadro, com a câmera a 15 por segundo e o ruído do detector em cada ponto. */
function filmar(leitura: (t: number) => Esqueleto, segundos: number): Ponto[][] {
  const [a, passada, vida] = [new Acompanhamento(), new Passada(), new Vida(0)];
  return Array.from({ length: Math.round(segundos * 60) }, (_, i) => {
    const t = i * QUADRO_MS;
    if (i % 4 === 0) a.ler([leitura(t / 1000)], t);
    a.andar(t);
    return vida.viver(posar(passada.mexer(a.pessoas[0].esqueleto, t)), 1, t);
  });
}
function sorteio(semente: number, tamanho: number): () => number {
  let s = semente;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * tamanho;
}

describe('Vida', () => {
  it('parado: respira e troca o peso, sem tremer e sem os pés saírem do lugar', () => {
    const ruido = sorteio(11, 0.014);
    const q = filmar(() => montarEsqueleto(pessoaDeProva({}, CAMERA_DE_PROVA, ruido), CAMERA_DE_PROVA), 14).slice(240);
    for (const s of [0, 1]) {
      const pes = q.map((j) => j[J.tornozelo + s]);
      expect(Math.max(...pes.map((p) => plano(p, pes[0])))).toBeLessThan(0.002);
    }
    const bacia = q.map((j) => j[J.quadril][2]);
    expect(Math.max(...bacia) - Math.min(...bacia)).toBeGreaterThan(0.01);
    expect(Math.max(...bacia) - Math.min(...bacia)).toBeLessThan(0.06);
    for (let i = 1; i < q.length; i++) q[i].forEach((p, k) => expect(Math.hypot(...p.map((v, e) => v - q[i - 1][k][e]))).toBeLessThan(0.008));
  });

  it('andando e parando, o pé apoiado nunca escorrega', () => {
    const lugar = (t: number) => (t < 1 ? 0 : t < 3.2 ? 1.2 * (t - 1) : 2.64);
    const q = filmar((t) => emPe([lugar(t), 1.62, 0]), 6);
    let [apoiado, maior] = [0, 0];
    for (let i = 1; i < q.length; i++) for (const s of [0, 1]) {
      const [a, b] = [q[i - 1][J.tornozelo + s], q[i][J.tornozelo + s]];
      if (a[1] > 0.078 || b[1] > 0.078) continue;
      apoiado++;
      maior = Math.max(maior, plano(a, b));
    }
    expect(apoiado).toBeGreaterThan(200);
    expect(maior).toBeLessThan(0.008); // quem desliza anda 2 cm por quadro
    const fim = q[q.length - 1];
    expect(Math.abs(fim[J.tornozelo][0] - fim[J.tornozelo + 1][0])).toBeLessThan(0.09);
  });

  it('meia-volta: gira dando passos, sem o corpo dar um salto', () => {
    const q = filmar((t) => emPe([t < 2 ? 1.2 * t : 4.8 - 1.2 * t, 1.62, 0]), 4);
    for (let i = 1; i < q.length; i++) q[i].forEach((p, k) => expect(Math.hypot(...p.map((v, e) => v - q[i - 1][k][e]))).toBeLessThan(0.13));
    const fim = q[q.length - 1];
    expect(fim[J.nariz][0]).toBeLessThan(fim[J.cabeca][0] - 0.1);
  });
});

describe('mãos', () => {
  const ler = (p: PoseDeProva) => lerMao(pessoaDeProva(p, CAMERA_DE_PROVA).corpo.pontos, 1);
  it('abre, fecha e aponta conforme os pontos vistos', () => {
    expect(ler({ ...POSES['acenar'], mao: 'aberta' }).dobra).toBeLessThan(0.12);
    expect(ler({ mao: 'fechada' }).dobra).toBeGreaterThan(0.85);
    expect(ler(POSES['apontar']).aponta).toBeGreaterThan(0.8);
    expect(ler({ mao: 'relaxada' })).toEqual({ dobra: expect.closeTo(MAO_RELAXADA.dobra), aponta: 0 });
  });
  it('na dúvida, relaxada: ponto escondido ou antebraço de ponta para a câmera', () => {
    expect(ler({ mao: 'aponta', escondidos: [18] })).toEqual(MAO_RELAXADA);
    const e = montarEsqueleto(pessoaDeProva({ mao: 'fechada', escondidos: [16] }, CAMERA_DE_PROVA), CAMERA_DE_PROVA);
    expect(e.maos![1]).toEqual(MAO_RELAXADA);
  });
  it('uma leitura errada só não chega a fechar a mão', () => {
    const a = new Acompanhamento();
    const e = (mao: PoseDeProva['mao']) => montarEsqueleto(pessoaDeProva({ mao }, CAMERA_DE_PROVA), CAMERA_DE_PROVA);
    a.ler([e('relaxada')], 0);
    a.andar(0);
    a.ler([e('fechada')], 66);
    for (const t of [66, 83, 100, 116]) a.andar(t);
    expect(a.pessoas[0].esqueleto.maos![0].dobra).toBeLessThan(0.6);
  });
});

describe('porte', () => {
  const ler = (p: PoseDeProva) => lerPorte(pessoaDeProva(p, CAMERA_DE_PROVA).corpo.pontos);
  it('ombro largo e estreito, sempre dentro da faixa; de lado ou sem quadril não mede', () => {
    expect(ler({ ombros: 0.4 })!.ombros).toBeGreaterThan(1.05);
    expect(ler({ ombros: 0.7 })!.ombros).toBeLessThanOrEqual(1.12);
    expect(ler({ ombros: 0.2 })!.ombros).toBeGreaterThanOrEqual(0.9);
    expect(ler({ giro: Math.PI / 2 })).toBeNull();
    expect(ler({ escondidos: [23, 24] })).toBeNull();
  });
  it('muda aos poucos', () => {
    expect(juntarPorte(undefined, { ombros: 1.12, quadris: 1 })!.ombros).toBeLessThan(1.01);
    expect(juntarPorte({ ombros: 1.1, quadris: 1 }, null)).toEqual({ ombros: 1.1, quadris: 1 });
  });
});
