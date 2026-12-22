const CHEIO_MS = 16;
const LENTO_MS = 33;
/** Tela que demora mais que isto por quadro não aguenta o desenho a cada atualização. */
const PESADO_MS = 24;
const DESCANSA_MS = 20_000;

/** Com gente na cena desenha uns 60 quadros por segundo; vazia, ou em placa de vídeo fraca, 30. */
export class RitmoDoDesenho {
  private antes = 0;
  private ultimo = -Infinity;
  private media = 16;
  private lentoAte = 0;

  desenhar(agora: number, temGente: boolean): boolean {
    const passou = agora - this.antes;
    this.antes = agora;
    const cheio = temGente && agora >= this.lentoAte;
    if (!cheio) this.media = 16;
    else if (passou < 250) this.media += (passou - this.media) * 0.03; // aba escondida não conta
    if (cheio && this.media > PESADO_MS) this.lentoAte = agora + DESCANSA_MS;
    if (agora - this.ultimo < (cheio ? CHEIO_MS : LENTO_MS) - 4) return false;
    this.ultimo = agora;
    return true;
  }
}
