import { signal } from '@angular/core';
import { EstadoCamera } from './fonte-camera';
import { SeparadorMjpeg } from './separador-mjpeg';

export const LIVEVIEW_LOCAL = 'http://localhost:8788/liveview';
/** O agente mantém o fluxo aberto mesmo com o aparelho fora: sem quadro neste prazo, é "sem sinal". */
export const SEM_QUADRO_MS = 8_000;
const ESPERA_NOVA_TENTATIVA_MS = 4_000;
const INTERVALO_NUVEM_MS = 1_000;
/** Pela nuvem, de quanto em quanto tempo tenta voltar ao agente deste computador. */
const VOLTAR_AO_LOCAL_MS = 60_000;

/**
 * Vídeo do terminal facial, desenhado num canvas.
 *
 * Preferência: agente neste computador (~3 quadros/s, não passa pela nuvem). Navegador em outro lugar: fotos em
 * sequência pela nuvem (`fotoDaNuvem`), pausadas com a aba escondida. Reconecta sozinho até `parar()`.
 */
export class FonteFacial {
  readonly estado = signal<EstadoCamera>('desligada');
  readonly via = signal<'local' | 'nuvem' | null>(null);
  readonly motivo = signal('');
  readonly tamanho = signal({ w: 640, h: 360 });

  /** Chamado a cada imagem nova já desenhada. */
  aoQuadro: (() => void) | null = null;

  /** Há um agente neste computador: se a imagem parar, foi a câmera. */
  readonly agenteAqui = signal(false);

  private controle: AbortController | null = null;

  /** `fotoDaNuvem` null = só pelo agente deste computador. */
  constructor(private readonly fotoDaNuvem: ((sinal: AbortSignal) => Promise<Blob>) | null) {}

  iniciar(canvas: HTMLCanvasElement): void {
    this.parar();
    const controle = new AbortController();
    this.controle = controle;
    this.estado.set('conectando');
    void this.rodar(canvas, controle.signal);
  }

  parar(): void {
    this.controle?.abort();
    this.controle = null;
    this.estado.set('desligada');
    this.via.set(null);
    this.motivo.set('');
  }

  private async rodar(canvas: HTMLCanvasElement, sinal: AbortSignal): Promise<void> {
    while (!sinal.aborted) {
      const agenteRespondeu = await this.peloAgente(canvas, sinal);
      if (sinal.aborted) return;
      this.agenteAqui.set(agenteRespondeu);
      if (agenteRespondeu) await esperar(ESPERA_NOVA_TENTATIVA_MS, sinal);
      else if (this.fotoDaNuvem) await this.pelaNuvem(canvas, sinal, this.fotoDaNuvem);
      else {
        this.estado.set('desligada');
        await esperar(VOLTAR_AO_LOCAL_MS, sinal);
      }
    }
  }

  /** false = não há agente neste computador. true = há, mas o vídeo acabou ou não veio (tentar de novo). */
  private async peloAgente(canvas: HTMLCanvasElement, sinal: AbortSignal): Promise<boolean> {
    const tentativa = new AbortController();
    const abortar = () => tentativa.abort();
    sinal.addEventListener('abort', abortar);
    let vigia: ReturnType<typeof setTimeout> | undefined;
    const renovarVigia = () => {
      clearTimeout(vigia);
      vigia = setTimeout(abortar, SEM_QUADRO_MS);
    };
    let respondeu = false;
    try {
      renovarVigia();
      const resp = await fetch(LIVEVIEW_LOCAL, { signal: tentativa.signal, cache: 'no-store' });
      respondeu = true;
      if (!resp.ok || !resp.body) {
        this.falhar(sinal, resp.status === 503 ? 'O agente está ligado, mas não encontrou um terminal facial.' : 'O agente recusou o vídeo do facial.');
        return true;
      }
      const leitor = resp.body.getReader();
      const separador = new SeparadorMjpeg();
      for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        const quadro = separador.receber(value).pop(); // atrasou: só o mais novo interessa
        if (quadro && (await this.desenhar(canvas, new Blob([quadro], { type: 'image/jpeg' }), sinal))) {
          renovarVigia();
          this.noAr('local');
        }
      }
      this.falhar(sinal, 'O vídeo do facial foi interrompido.');
    } catch {
      if (respondeu) this.falhar(sinal, 'O facial parou de mandar imagem. Confira a energia e a rede do aparelho.');
    } finally {
      clearTimeout(vigia);
      tentativa.abort(); // fecha o fluxo: o agente só para de fotografar quando a conexão cai
      sinal.removeEventListener('abort', abortar);
    }
    return respondeu;
  }

  private async pelaNuvem(canvas: HTMLCanvasElement, sinal: AbortSignal, fotoDaNuvem: (sinal: AbortSignal) => Promise<Blob>): Promise<void> {
    const ate = Date.now() + VOLTAR_AO_LOCAL_MS;
    while (!sinal.aborted && Date.now() < ate) {
      if (document.hidden) {
        await esperar(INTERVALO_NUVEM_MS, sinal);
        continue;
      }
      try {
        if (await this.desenhar(canvas, await fotoDaNuvem(sinal), sinal)) this.noAr('nuvem');
        await esperar(INTERVALO_NUVEM_MS, sinal);
      } catch {
        this.falhar(sinal, 'Não consegui imagem do facial, nem por este computador nem pela nuvem.');
        await esperar(ESPERA_NOVA_TENTATIVA_MS, sinal);
      }
    }
  }

  private async desenhar(canvas: HTMLCanvasElement, jpeg: Blob, sinal: AbortSignal): Promise<boolean> {
    const img = await createImageBitmap(jpeg).catch(() => null);
    if (!img) return false;
    try {
      if (sinal.aborted) return false;
      if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
        this.tamanho.set({ w: img.width, h: img.height });
      }
      // O terminal manda a imagem espelhada (conferido no SS 3530): desvira para esquerda e direita baterem com o local.
      const ctx = canvas.getContext('2d');
      ctx?.setTransform(-1, 0, 0, 1, img.width, 0);
      ctx?.drawImage(img, 0, 0);
      return true;
    } finally {
      img.close();
    }
  }

  private noAr(via: 'local' | 'nuvem'): void {
    this.estado.set('ao_vivo');
    this.via.set(via);
    this.motivo.set('');
    this.aoQuadro?.();
  }

  private falhar(sinal: AbortSignal, motivo: string): void {
    if (sinal.aborted) return;
    this.estado.set('sem_sinal');
    this.motivo.set(motivo);
  }
}

function esperar(ms: number, sinal: AbortSignal): Promise<void> {
  return new Promise((resolver) => {
    if (sinal.aborted) return resolver();
    const fim = () => {
      clearTimeout(t);
      sinal.removeEventListener('abort', fim);
      resolver();
    };
    const t = setTimeout(fim, ms);
    sinal.addEventListener('abort', fim);
  });
}
