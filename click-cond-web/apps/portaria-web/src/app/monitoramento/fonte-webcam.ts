import { signal } from '@angular/core';
import { EstadoCamera } from './fonte-camera';

const MOTIVOS: Record<string, string> = {
  NotAllowedError: 'O navegador bloqueou a câmera. Libere no cadeado ao lado do endereço e tente de novo.',
  NotFoundError: 'Nenhuma webcam encontrada neste computador.',
  NotReadableError: 'A webcam está em uso por outro programa. Feche-o e tente de novo.',
  OverconstrainedError: 'A webcam escolhida não está mais conectada. Escolha outra.',
};

/** Depois disso sem resposta, a tela explica o que está havendo. O pedido continua: se a webcam responder, ela entra. */
const DEMORA_MS = 10_000;

/** Webcam deste computador, mostrada num <video>. A imagem não sai do navegador. */
export class FonteWebcam {
  readonly estado = signal<EstadoCamera>('desligada');
  readonly motivo = signal('');
  readonly tamanho = signal({ w: 1280, h: 720 });
  readonly aparelhos = signal<{ id: string; nome: string }[]>([]);
  readonly escolhido = signal('');

  private fluxo: MediaStream | null = null;
  /** Muda a cada ligar/desligar: a permissão pode ser aceita depois de a pessoa já ter saído da tela. */
  private geracao = 0;

  async iniciar(video: HTMLVideoElement, id = ''): Promise<boolean> {
    this.parar();
    const minha = this.geracao;
    this.estado.set('conectando');
    const demora = setTimeout(() => void this.avisarDemora(minha), DEMORA_MS);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('sem suporte');
      const fluxo = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, ...(id ? { deviceId: { exact: id } } : {}) },
      });
      if (minha !== this.geracao) {
        fluxo.getTracks().forEach((t) => t.stop());
        return false;
      }
      this.fluxo = fluxo;
      const trilha = fluxo.getVideoTracks()[0];
      trilha?.addEventListener('ended', () => {
        if (minha === this.geracao) this.falhar('A webcam foi desconectada.');
      });
      video.srcObject = fluxo;
      await video.play();
      if (minha !== this.geracao) return false;
      this.tamanho.set({ w: video.videoWidth || 1280, h: video.videoHeight || 720 });
      this.escolhido.set(trilha?.getSettings().deviceId ?? id);
      this.motivo.set('');
      this.estado.set('ao_vivo');
      await this.listar();
      return true;
    } catch (e) {
      if (minha !== this.geracao) return false;
      this.falhar(MOTIVOS[(e as Error)?.name] ?? 'Não consegui abrir a webcam.');
      return false;
    } finally {
      clearTimeout(demora);
    }
  }

  parar(): void {
    this.geracao++;
    this.soltar();
    this.estado.set('desligada');
    this.motivo.set('');
  }

  private async avisarDemora(minha: number): Promise<void> {
    const permissao = await navigator.permissions?.query({ name: 'camera' as PermissionName }).catch(() => null);
    if (minha !== this.geracao || this.estado() !== 'conectando') return;
    this.estado.set('sem_sinal');
    this.motivo.set(
      permissao?.state === 'prompt'
        ? 'O navegador está esperando você permitir a câmera, no aviso perto do endereço.'
        : 'A webcam não está respondendo. Tire e coloque o cabo USB; ela volta sozinha assim que responder.',
    );
  }

  private falhar(motivo: string): void {
    this.soltar();
    this.estado.set('sem_sinal');
    this.motivo.set(motivo);
  }

  private soltar(): void {
    this.fluxo?.getTracks().forEach((t) => t.stop());
    this.fluxo = null;
  }

  private async listar(): Promise<void> {
    const todos = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    this.aparelhos.set(
      todos.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, nome: d.label || `Câmera ${i + 1}` })),
    );
  }
}

/** Só neste navegador: a webcam que a pessoa deixou ligada volta sozinha na próxima visita. */
const CHAVE_WEBCAM = 'ps.monitoramento.webcam';

/** null = a pessoa não deixou a webcam ligada. */
export function lerWebcamSalva(): string | null {
  try {
    return localStorage.getItem(CHAVE_WEBCAM);
  } catch {
    return null;
  }
}

export function salvarWebcam(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(CHAVE_WEBCAM);
    else localStorage.setItem(CHAVE_WEBCAM, id);
  } catch {
    /* navegador sem armazenamento: só não lembra */
  }
}
