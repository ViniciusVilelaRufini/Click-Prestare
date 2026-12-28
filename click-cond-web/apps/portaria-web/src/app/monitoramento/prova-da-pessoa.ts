import { CameraCalibrada, IdCamera, Ponto, noQuadroDaCamera } from './cena';
import type { Corpo } from './corpo';
import { JUNTA } from './esqueleto';

/** A mesma hora nas duas câmeras: onde a que já tem lugar viu a pessoa (metros) e onde a outra a vê (no quadro). */
interface Amostra {
  em: number;
  /** Nariz e ombros. */
  la: Ponto[];
  aqui: [number, number][];
}

/** Junta do esqueleto e o ponto igual no detector. */
const PARES = [[JUNTA.nariz, 0], [JUNTA.ombro, 11], [JUNTA.ombro + 1, 12]] as const;
const VISTO_MIN = 0.6;
const A_CADA_MS = 700;
/** Mais velha que isto, a câmera pode já ter sido mexida de novo. */
const VALE_MS = 30_000;
const MINIMO = 4;
const MAXIMO = 16;
/** Folga no quadro: a distância até a pessoa, medida por uma câmera só, erra até 30 %. */
const FOLGA = { x: 0.3, y: 0.38 };
/** Parte das amostras que precisa cair no lugar. */
const CONCORDAM = 0.7;

/**
 * Uma câmera que já sabe onde está ajuda a outra a se achar: com uma pessoa só à vista das duas, ela tem de aparecer na
 * segunda onde a primeira diz que ela está. Medido em 27/12/2026: três lugares que a imagem aprovava punham a pessoa atrás
 * da câmera.
 */
export class ProvaDaPessoa {
  private readonly amostras: Record<IdCamera, Amostra[]> = { facial: [], webcam: [] };

  /** Está na hora de guardar mais uma? */
  quer(camera: IdCamera, agora: number): boolean {
    return agora - (this.amostras[camera].at(-1)?.em ?? -Infinity) >= A_CADA_MS;
  }

  viu(camera: IdCamera, juntas: Ponto[], corpo: Corpo, agora: number): void {
    const pares = PARES.filter(([, k]) => {
      const p = corpo.pontos[k];
      return p && p.visivel >= VISTO_MIN && p.x > 0.02 && p.x < 0.98 && p.y > 0.02 && p.y < 0.98;
    });
    if (!pares.length) return;
    const l = this.amostras[camera].filter((a) => agora - a.em < VALE_MS).slice(1 - MAXIMO);
    l.push({ em: agora, la: pares.map(([j]) => [...juntas[j]] as Ponto), aqui: pares.map(([, k]) => [corpo.pontos[k].x, corpo.pontos[k].y]) });
    this.amostras[camera] = l;
  }

  /** Diz se a câmera, posta em tal lugar, veria a pessoa onde a vê. null = ainda não há como saber. */
  de(camera: IdCamera, agora: number): ((c: CameraCalibrada) => boolean) | null {
    const l = this.amostras[camera].filter((a) => agora - a.em < VALE_MS);
    if (l.length < MINIMO) return null;
    return (c) => l.filter((a) => cai(a, c)).length >= CONCORDAM * l.length;
  }

  esquecer(camera: IdCamera): void {
    this.amostras[camera] = [];
  }
}

function cai({ la, aqui }: Amostra, c: CameraCalibrada): boolean {
  let [x, y] = [0, 0];
  for (const [i, p] of la.entries()) {
    const q = noQuadroDaCamera(p, c);
    if (!q || Math.abs(q[0] - 0.5) > 1.5) return false; // atrás ou muito fora: a lente nem chega lá
    x += (q[0] - aqui[i][0]) / la.length;
    y += (q[1] - aqui[i][1]) / la.length;
  }
  return Math.abs(x) < FOLGA.x && Math.abs(y) < FOLGA.y;
}
