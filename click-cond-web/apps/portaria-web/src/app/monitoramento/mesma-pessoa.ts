import { CameraCalibrada, IdCamera, Ponto, posicaoDoRosto } from './cena';
import { Identidades } from './identidades';
import { Rastro } from './rastros';
import { JANELA, Sincronia } from './sincronia';

export type Certeza = 'sim' | 'talvez';

export interface Contexto {
  /** Onde cada câmera está agora. Só entram as que o 3D conferiu: posição errada põe a pessoa no lugar errado. */
  noLugar: Partial<Record<IdCamera, CameraCalibrada>>;
  /** As duas câmeras ficam no mesmo cômodo. null = não se sabe. */
  mesmaSala: boolean | null;
  /** O que o 3D diz dos corpos que as duas câmeras veem agora. Serve também de perfil e de costas, sem rosto. */
  no3d?: (a: Rastro, b: Rastro) => 'juntos' | 'separados' | null;
}

/**
 * Duas câmeras veem a mesma pessoa se ela está a menos disto no chão; acima do outro, são duas. O tamanho do rosto erra a
 * distância em até 30 %, então os limites crescem com a soma das distâncias até as câmeras.
 */
const pertoM = (soma: number) => Math.min(0.7, 0.3 + 0.1 * soma);
const longeM = (soma: number) => 0.5 + 0.3 * soma;
/** Leituras seguidas para acreditar na posição: um quadro ruim não divide a pessoa em duas. */
const PROVAS = 3;
const TETO = 8;
/** Trechos de movimento, sem sobreposição, que precisam concordar: gente diferente às vezes se mexe junto por acaso. */
const TRECHOS = 2;
/** O movimento deixa de valer depois de tantas leituras sem prova nova (72 s). */
const CADUCA = 4 * JANELA;

type Prova = 'juntos' | 'separados' | null;

interface Par {
  /** Leituras desde que o par existe. */
  leituras: number;
  provas: number;
  posicao: Prova;
  /** Leituras em que o 3D pôs os dois corpos no mesmo lugar. */
  corpos: number;
  /** Trechos seguidos que disseram "juntos" (positivo) ou "separados" (negativo). */
  trechos: number;
  /** Leitura em que terminou o último trecho usado, e a da última prova. */
  usadoEm: number;
  provadoEm: number;
  certeza: Certeza | null;
  /** O nome certo nas duas câmeras decidiu: nada o contesta. */
  peloNome: boolean;
}

/** Decide se o que duas câmeras veem é a mesma pessoa, e não muda de ideia a cada quadro. Na dúvida, "talvez". */
export class MesmaPessoa {
  private readonly pares = new Map<string, Par>();
  private readonly sincronia = new Sincronia();

  /** Uma vez por rodada de análise. */
  ler(rastros: Rastro[], identidades: Identidades, contexto: Contexto): void {
    this.sincronia.anotar(rastros);
    const de = (c: IdCamera) => rastros.filter((r) => r.camera === c);
    const vivos = new Set<string>();
    for (const a of de('facial')) for (const b of de('webcam')) {
      const k = chave(a, b);
      vivos.add(k);
      const p = this.pares.get(k) ?? { leituras: 0, provas: 0, posicao: null, corpos: 0, trechos: 0, usadoEm: 0, provadoEm: 0, certeza: null, peloNome: false };
      this.pares.set(k, p);
      p.leituras++;
      this.lerPosicao(p, a, b, contexto);
      this.lerMovimento(p, a, b);
      const [ia, ib] = [identidades.de(a.id), identidades.de(b.id)];
      p.peloNome = ia?.nivel === 'certo' && ib?.nivel === 'certo';
      p.certeza = p.peloNome ? (ia?.pessoa?.chave === ib?.pessoa?.chave ? 'sim' : null) : pelasProvas(p, contexto);
    }
    for (const k of [...this.pares.keys()]) if (!vivos.has(k)) this.pares.delete(k);
  }

  readonly junta = (a: Rastro, b: Rastro): Certeza | null => {
    const p = a.camera === b.camera ? null : this.pares.get(chave(a, b));
    if (!p?.certeza || p.peloNome) return p?.certeza ?? null;
    // Ninguém está em dois lugares da mesma imagem: o par já formado exclui os outros, e dois candidatos iguais são dúvida.
    const rivais = [...this.pares].filter(([k, o]) => o !== p && o.certeza === 'sim' && temAlgum(k, a, b)).map(([, o]) => o);
    if (rivais.some((o) => o.peloNome || p.certeza === 'talvez')) return null;
    return rivais.length ? 'talvez' : p.certeza;
  };

  private lerPosicao(p: Par, a: Rastro, b: Rastro, { noLugar, no3d }: Contexto): void {
    const corpos = no3d?.(a, b);
    if (corpos) p.corpos = Math.max(0, Math.min(TETO, p.corpos + (corpos === 'juntos' ? 1 : -2)));
    const [ca, cb] = [noLugar[a.camera], noLugar[b.camera]];
    if (!ca || !cb || !a.rosto || !b.rosto) return;
    const [pa, pb] = [posicaoDoRosto(a.rosto, ca), posicaoDoRosto(b.rosto, cb)];
    const noChao = (x: Ponto, y: Ponto) => Math.hypot(x[0] - y[0], x[2] - y[2]);
    const [d, soma] = [noChao(pa, pb), noChao(pa, ca.posicao) + noChao(pb, cb.posicao)];
    p.provas = Math.max(-TETO, Math.min(TETO, p.provas + (d < pertoM(soma) ? 1 : d > longeM(soma) ? -1 : 0)));
    if (p.provas >= PROVAS) p.posicao = 'juntos';
    if (p.provas <= -PROVAS) p.posicao = 'separados';
  }

  /** Cada trecho só é usado uma vez: o mesmo gesto não pode valer por várias provas. */
  private lerMovimento(p: Par, a: Rastro, b: Rastro): void {
    if (p.leituras - p.provadoEm > CADUCA) p.trechos = 0;
    if (p.leituras - p.usadoEm < JANELA) return;
    const nota = this.sincronia.comparar(a.id, b.id);
    if (!nota) return; // pouco movimento ainda: espera mais
    p.usadoEm = p.leituras;
    if (nota === 'incerto') {
      if (Math.abs(p.trechos) < TRECHOS) p.trechos = 0;
      return;
    }
    p.provadoEm = p.leituras;
    p.trechos = nota === 'juntos' ? Math.max(0, p.trechos) + 1 : Math.min(0, p.trechos) - 1;
  }
}

function pelasProvas(p: Par, { mesmaSala }: Contexto): Certeza | null {
  // Uma pessoa só em cada imagem, no mesmo ponto do 3D, leitura após leitura: vale mais que o jeito de se mexer.
  if (p.corpos >= TETO) return 'sim';
  const movimento: Prova = p.trechos >= TRECHOS ? 'juntos' : p.trechos <= -TRECHOS ? 'separados' : null;
  if (p.posicao && movimento && p.posicao !== movimento) return 'talvez';
  const prova = p.posicao ?? movimento;
  return prova ? (prova === 'juntos' ? 'sim' : null) : mesmaSala === false ? null : 'talvez';
}

const chave = (a: Rastro, b: Rastro) => (a.camera === 'facial' ? `${a.id}:${b.id}` : `${b.id}:${a.id}`);
const temAlgum = (k: string, a: Rastro, b: Rastro) => k.split(':').some((id) => +id === a.id || +id === b.id);
