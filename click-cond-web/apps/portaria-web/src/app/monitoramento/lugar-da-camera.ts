import type { CameraCalibrada } from './cena';

/** `conferindo`: ainda não se sabe. `fora`: o que a câmera vê não é o que ela veria do lugar em que o 3D acha que ela está. */
export type EstadoDoLugar = 'conferindo' | 'no_lugar' | 'fora';

/**
 * Medido em 27/12/2026 com imagens reais: no lugar, 0,34 a 0,76; terminal virado, 0,06; mil posições erradas sorteadas,
 * 95% abaixo de 0,21. Entre os dois limites a nota não diz nada (luz mudou, móvel saiu do lugar): fica como estava.
 */
export const CASA = 0.3;
export const NAO_CASA = 0.2;
const BOAS = 2;
const RUINS = 3;

/** Sabe se dá para acreditar no lugar de uma câmera. Quem está fora do lugar não pinta o 3D nem põe gente nele. */
export class LugarDaCamera {
  estado: EstadoDoLugar = 'conferindo';
  private boas = 0;
  private ruins = 0;

  /** `nota` de `compararComMolde`; null = não deu para dizer. */
  ler(nota: number | null): EstadoDoLugar {
    if (nota === null) return this.estado;
    this.boas = nota >= CASA ? this.boas + 1 : 0;
    this.ruins = nota < NAO_CASA ? this.ruins + 1 : 0;
    if (this.boas >= BOAS) this.estado = 'no_lugar';
    if (this.ruins >= RUINS) this.estado = 'fora';
    return this.estado;
  }

  /** O lugar novo já foi conferido com duas imagens. */
  achado(): void {
    this.estado = 'no_lugar';
    this.boas = this.ruins = 0;
  }

  /** Câmera que caiu e voltou pode estar em outro lugar. */
  recomecar(): void {
    this.estado = 'conferindo';
    this.boas = this.ruins = 0;
  }
}

/** Câmera que andou ou girou mais que isto vê outra coisa em cada canto da imagem. */
const OUTRO_LUGAR_M = 0.05;
const OUTRO_LUGAR_RAD = 0.03;

export function mudouDeLugar(de: CameraCalibrada, para: CameraCalibrada): boolean {
  const volta = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  return (
    Math.hypot(...de.posicao.map((v, k) => v - para.posicao[k])) > OUTRO_LUGAR_M ||
    Math.hypot(volta(de.giro - para.giro), de.inclinacao - para.inclinacao, volta(de.rolagem - para.rolagem)) > OUTRO_LUGAR_RAD
  );
}

/** Queda, em relação ao normal desta câmera, que pede para conferir se ela saiu do lugar. */
const QUEDA = 0.12;
/** Quanto o lugar novo precisa ganhar do atual para valer. */
export const GANHO_DO_LUGAR = 0.08;

/**
 * O normal de cada câmera: quanto ela costuma combinar com o molde de onde está. Cada local tem o seu (luz, lente, quanto
 * o molde é fiel), por isso a queda é medida contra ele, e não contra um número fixo.
 */
export class NormalDaCamera {
  private normal: number | null = null;
  private quedas = 0;

  /** Verdadeiro quando a imagem deixou de combinar como combinava, em duas leituras seguidas. */
  caiu(nota: number): boolean {
    if (this.normal === null) this.normal = nota;
    if (nota > this.normal) this.normal += (nota - this.normal) * 0.3;
    const caiu = nota < this.normal - QUEDA;
    if (!caiu && nota < this.normal) this.normal += (nota - this.normal) * 0.1; // uma nota alta por acaso não fica valendo
    this.quedas = caiu ? this.quedas + 1 : 0;
    return this.quedas >= 2;
  }

  /** Procurou e não achou lugar melhor (mudou a luz ou o local), ou acabou de mudar de lugar: este é o novo normal. */
  aprender(nota: number | null): void {
    this.normal = nota;
    this.quedas = 0;
  }
}
