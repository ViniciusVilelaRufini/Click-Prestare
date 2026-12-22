import { InjectionToken } from '@angular/core';
import type { PoseLandmarker, PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import { Corpo, LeituraCorpos } from './corpo';

/**
 * Corpo inteiro no navegador (MediaPipe Pose, WASM): esqueleto e silhueta de cada pessoa, de frente ou de costas.
 * Modelo servido pelo próprio console; o quadro não sai do navegador. Qualquer falha vira `null` e a tela segue só
 * com a contagem de rostos.
 */
export interface DetectorCorpo {
  analisar(fonte: HTMLCanvasElement | HTMLVideoElement, agoraMs: number): LeituraCorpos | null;
  fechar(): void;
}

const CAMINHO_WASM = '/mediapipe/wasm';
const CAMINHO_MODELO = '/mediapipe/pose_landmarker_full.task';
const LARG = 960;
const ALT = 540;
const MAX_PESSOAS = 4;
const NA_SILHUETA = 128;

/** Junta as silhuetas numa só e mede o retângulo de cada uma. Silhueta vazia = sem pessoa. */
export function juntarSilhuetas(mascaras: Uint8Array[], larg: number, alt: number): { mascara: Uint8Array; caixas: (Corpo['caixa'] | null)[] } {
  const mascara = new Uint8Array(larg * alt);
  const caixas = mascaras.map((m) => {
    let [x0, x1, y0, y1] = [larg, -1, alt, -1];
    for (let y = 0, i = 0; y < alt; y++) {
      for (let x = 0; x < larg; x++, i++) {
        const v = m[i];
        if (v > mascara[i]) mascara[i] = v;
        if (v < NA_SILHUETA) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
    return x1 < 0 ? null : { esq: x0 / larg, dir: (x1 + 1) / larg, topo: y0 / alt, base: (y1 + 1) / alt };
  });
  return { mascara, caixas };
}

const novaTela = () => Object.assign(document.createElement('canvas'), { width: LARG, height: ALT });

/** Folga em volta da silhueta: sombra e borda da pessoa não podem ficar gravadas na parede. */
const FOLGA_FUNDO = 14;

/** Guarda, quadro a quadro, só o que não é pessoa. */
class MemoriaDoFundo {
  readonly tela = novaTela();
  private readonly recorte = novaTela();
  private readonly silhueta = novaTela();

  lembrar(quadro: HTMLCanvasElement, mascara: Uint8Array, temGente: boolean): void {
    const fundo = this.tela.getContext('2d');
    const rec = this.recorte.getContext('2d');
    const sil = this.silhueta.getContext('2d');
    if (!fundo || !rec || !sil) return;
    if (!temGente) {
      fundo.drawImage(quadro, 0, 0);
      return;
    }
    const img = sil.createImageData(LARG, ALT);
    for (let i = 0; i < mascara.length; i++) img.data[i * 4 + 3] = mascara[i] > 24 ? 255 : 0;
    sil.putImageData(img, 0, 0);
    rec.globalCompositeOperation = 'copy';
    rec.drawImage(quadro, 0, 0);
    rec.globalCompositeOperation = 'destination-out';
    for (let a = 0; a < 8; a++) rec.drawImage(this.silhueta, FOLGA_FUNDO * Math.cos((a * Math.PI) / 4), FOLGA_FUNDO * Math.sin((a * Math.PI) / 4));
    rec.drawImage(this.silhueta, 0, 0);
    fundo.drawImage(this.recorte, 0, 0);
  }
}

function ler(r: PoseLandmarkerResult, quadro: HTMLCanvasElement, memoria: MemoriaDoFundo): LeituraCorpos {
  const { mascara, caixas } = juntarSilhuetas((r.segmentationMasks ?? []).map((m) => m.getAsUint8Array()), LARG, ALT);
  const corpos: Corpo[] = [];
  r.landmarks.forEach((pontos, i) => {
    const [caixa, metros] = [caixas[i], r.worldLandmarks[i]];
    if (!caixa || !metros) return;
    corpos.push({ caixa, pontos: pontos.map((p, j) => ({ x: p.x, y: p.y, visivel: p.visibility ?? 0, m: [metros[j].x, metros[j].y, metros[j].z] })) });
  });
  memoria.lembrar(quadro, mascara, corpos.length > 0);
  return { corpos, mascara, larg: LARG, alt: ALT, quadro, fundo: memoria.tela };
}

function embrulhar(pose: PoseLandmarker): DetectorCorpo {
  // Dois quadros em rodízio: o que está na tela não muda enquanto o próximo é analisado.
  const quadros = [novaTela(), novaTela()];
  const memoria = new MemoriaDoFundo();
  let vez = 0;
  let ultimoMs = -Infinity;
  return {
    analisar(fonte, agoraMs) {
      if (fonte instanceof HTMLVideoElement && fonte.readyState < 2) return null;
      const quadro = quadros[(vez ^= 1)];
      const ctx = quadro.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(fonte, 0, 0, LARG, ALT);
      ultimoMs = Math.max(agoraMs, ultimoMs + 1); // o modo VIDEO exige instantes crescentes
      const r = pose.detectForVideo(quadro, ultimoMs);
      try {
        return ler(r, quadro, memoria);
      } finally {
        r.close();
      }
    },
    fechar: () => pose.close(),
  };
}

/** Um detector por câmera: ele acompanha a pessoa de um quadro para o outro. */
export async function criarDetectorCorpo(): Promise<DetectorCorpo | null> {
  try {
    const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
    const arquivos = await FilesetResolver.forVisionTasks(CAMINHO_WASM);
    const criar = (delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(arquivos, {
        baseOptions: { modelAssetPath: CAMINHO_MODELO, delegate },
        runningMode: 'VIDEO',
        numPoses: MAX_PESSOAS,
        outputSegmentationMasks: true,
      });
    return embrulhar(await criar('GPU').catch(() => criar('CPU')));
  } catch {
    return null;
  }
}

export const DETECTOR_CORPO = new InjectionToken<() => Promise<DetectorCorpo | null>>('DETECTOR_CORPO', {
  providedIn: 'root',
  factory: () => criarDetectorCorpo,
});
