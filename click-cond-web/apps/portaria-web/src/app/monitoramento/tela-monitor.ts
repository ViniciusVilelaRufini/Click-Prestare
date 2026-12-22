/** O que aparece no monitor da cena: as câmeras deste console ao vivo ou, se a pessoa escolher, a tela dela. */
export interface Quadro {
  nome: string;
  fonte: HTMLCanvasElement | HTMLVideoElement;
  noAr: boolean;
}

export const TELA_LARG = 960;
export const TELA_ALT = 578;
const RITMO_MS = 200;
const FONTE = '"Barlow Condensed", "Arial Narrow", sans-serif';

const medida = (f: Quadro['fonte']): [number, number] => (f instanceof HTMLVideoElement ? [f.videoWidth, f.videoHeight] : [f.width, f.height]);

export class TelaMonitor {
  readonly canvas = Object.assign(document.createElement('canvas'), { width: TELA_LARG, height: TELA_ALT });
  private readonly ctx = this.canvas.getContext('2d');
  private readonly video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  private captura: MediaStream | null = null;
  private ultimo = -Infinity;

  /** Pede ao navegador a tela a espelhar. Quem escolhe é a pessoa; a imagem não sai deste computador. */
  async espelhar(aoParar: () => void): Promise<boolean> {
    let captura: MediaStream;
    try {
      captura = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 10 }, audio: false });
    } catch {
      return false; // desistiu ou o navegador não deixa
    }
    this.parar();
    this.captura = captura;
    captura.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (this.captura !== captura) return;
      this.parar();
      aoParar();
    });
    this.video.srcObject = captura;
    await this.video.play().catch(() => undefined);
    return true;
  }

  parar(): void {
    this.captura?.getTracks().forEach((t) => t.stop());
    this.captura = null;
    this.video.srcObject = null;
  }

  /** Redesenha se já passou o intervalo. Devolve se mudou. */
  desenhar(quadros: Quadro[], agora: number, relogio = new Date()): boolean {
    if (!this.ctx || agora - this.ultimo < RITMO_MS) return false;
    this.ultimo = agora;
    if (this.captura && this.video.videoWidth) {
      this.encaixar(this.video, 0, 0, TELA_LARG, TELA_ALT);
      return true;
    }
    const c = this.ctx;
    c.fillStyle = '#101113';
    c.fillRect(0, 0, TELA_LARG, TELA_ALT);
    c.textBaseline = 'middle';
    c.fillStyle = '#f5b010';
    c.fillRect(32, 34, 8, 36);
    c.fillStyle = '#ffffff';
    c.font = `600 38px ${FONTE}`;
    c.textAlign = 'left';
    c.fillText('MONITORAMENTO', 56, 53);
    c.textAlign = 'right';
    c.fillText(relogio.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' }), TELA_LARG - 32, 53);
    const larg = (TELA_LARG - 64 - 24 * (quadros.length - 1)) / quadros.length;
    const alt = (larg * 9) / 16;
    quadros.forEach((q, i) => {
      const [x, y] = [32 + i * (larg + 24), 150];
      c.fillStyle = '#1d1f23';
      c.fillRect(x, y, larg, alt);
      const [w, h] = medida(q.fonte);
      if (q.noAr && w && h) this.encaixar(q.fonte, x, y, larg, alt);
      c.textAlign = 'left';
      c.font = `500 28px ${FONTE}`;
      c.fillStyle = '#ffffff';
      c.fillText(q.nome, x, y - 26);
      c.fillStyle = q.noAr ? '#3fb27f' : '#8a8d93';
      c.fillText(q.noAr ? 'Ao vivo' : 'Sem imagem', x, y + alt + 28);
    });
    return true;
  }

  private encaixar(f: Quadro['fonte'], x: number, y: number, larg: number, alt: number): void {
    const [w, h] = medida(f);
    const k = Math.min(larg / w, alt / h);
    if (this.ctx && x === 0) {
      this.ctx.fillStyle = '#000000';
      this.ctx.fillRect(x, y, larg, alt);
    }
    this.ctx?.drawImage(f, x + (larg - w * k) / 2, y + (alt - h * k) / 2, w * k, h * k);
  }
}
