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
/** Tamanho em que o quadro é lido e quantas pessoas se procuram. Seguir uma só é quase três vezes mais rápido. */
const TODOS = { larg: 960, alt: 540, pessoas: 4, silhuetaMs: 0 };
/** `silhuetaMs`: buscar a silhueta na placa de vídeo é caro e ela só apaga a pessoa da parede; o esqueleto sai em toda leitura. */
const UM = { larg: 640, alt: 360, pessoas: 1, silhuetaMs: 90 };
type Tamanho = typeof TODOS;
type Silhueta = ReturnType<typeof juntarSilhuetas>;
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

function ler(r: PoseLandmarkerResult, { mascara, caixas }: Silhueta, { larg, alt }: Tamanho): LeituraCorpos {
  const corpos: Corpo[] = [];
  r.landmarks.forEach((pontos, i) => {
    const [caixa, metros] = [caixas[i], r.worldLandmarks[i]];
    if (!caixa || !metros) return;
    corpos.push({ caixa, pontos: pontos.map((p, j) => ({ x: p.x, y: p.y, visivel: p.visibility ?? 0, m: [metros[j].x, metros[j].y, metros[j].z] })) });
  });
  return { corpos, mascara, larg, alt };
}

export function embrulhar(pose: PoseLandmarker, tamanho: Tamanho): DetectorCorpo {
  const { larg, alt, silhuetaMs } = tamanho;
  let silhueta: Silhueta | null = null;
  let silhuetaEm = -Infinity;
  const quadro = Object.assign(document.createElement('canvas'), { width: larg, height: alt });
  let ultimoMs = -Infinity;
  return {
    analisar(fonte, agoraMs) {
      if (fonte instanceof HTMLVideoElement && fonte.readyState < 2) return null;
      const ctx = quadro.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(fonte, 0, 0, larg, alt);
      ultimoMs = Math.max(agoraMs, ultimoMs + 1); // o modo VIDEO exige instantes crescentes
      const r = pose.detectForVideo(quadro, ultimoMs);
      try {
        const mudouGente = r.landmarks.length !== silhueta?.caixas.length || silhueta.caixas.includes(null);
        if (!silhueta || mudouGente || agoraMs - silhuetaEm >= silhuetaMs) {
          silhueta = juntarSilhuetas((r.segmentationMasks ?? []).map((m) => m.getAsUint8Array()), larg, alt);
          silhuetaEm = agoraMs;
        }
        return ler(r, silhueta, tamanho);
      } finally {
        r.close();
      }
    },
    fechar: () => pose.close(),
  };
}

/** Um detector por câmera: ele acompanha a pessoa de um quadro para o outro. */
export async function criarDetectorCorpo(quantas: 'todos' | 'um' = 'todos'): Promise<DetectorCorpo | null> {
  const tamanho = quantas === 'um' ? UM : TODOS;
  try {
    const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
    const arquivos = await FilesetResolver.forVisionTasks(CAMINHO_WASM);
    const criar = (delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(arquivos, {
        baseOptions: { modelAssetPath: CAMINHO_MODELO, delegate },
        runningMode: 'VIDEO',
        numPoses: tamanho.pessoas,
        outputSegmentationMasks: true,
      });
    return embrulhar(await criar('GPU').catch(() => criar('CPU')), tamanho);
  } catch {
    return null;
  }
}

export const DETECTOR_CORPO = new InjectionToken<(quantas?: 'todos' | 'um') => Promise<DetectorCorpo | null>>('DETECTOR_CORPO', {
  providedIn: 'root',
  factory: () => criarDetectorCorpo,
});
