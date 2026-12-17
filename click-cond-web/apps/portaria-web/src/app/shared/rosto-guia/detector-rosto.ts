import { InjectionToken } from '@angular/core';
import type { Detection, FaceDetector } from '@mediapipe/tasks-vision';
import { DicaRosto, QuadroAnalisado, RostoNoQuadro, brilhoMedio, dicaDoQuadro, giroPelosPontos, nitidezLaplaciano } from './dica-rosto';

/**
 * Detector de rosto no navegador (MediaPipe BlazeFace, WASM).
 *
 * Tudo é servido pelo próprio console (`/mediapipe/wasm/` vem do pacote via
 * `assets` do project.json; o modelo está em `public/mediapipe/`): nada sai
 * para CDN e o quadro não deixa o navegador. O pacote só entra por `import()`
 * dinâmico, num chunk lazy, quando a câmera abre ou chega um upload.
 *
 * Qualquer falha (rede, WASM, WebGL, modelo) vira `null` e a tela segue como
 * antes, sem dica e sem confirmação.
 */

type ModuloVisao = typeof import('@mediapipe/tasks-vision');
type FonteQuadro = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export interface DetectorRostoNavegador {
  analisarVideo(fonte: HTMLVideoElement | HTMLImageElement, agoraMs: number): QuadroAnalisado;
  analisarImagem(fonte: HTMLImageElement | HTMLCanvasElement): QuadroAnalisado;
  fechar(): void;
}

const CAMINHO_WASM = '/mediapipe/wasm';
const CAMINHO_MODELO = '/mediapipe/blaze_face_short_range.tflite';
/**
 * Prazo da carga do detector no upload (o 1º carregamento baixa ~15 MB de
 * WASM). Estourou: a foto segue sem dica e sem confirmação; o memo continua
 * carregando em segundo plano para o próximo upload ou câmera.
 */
export const PRAZO_CARGA_DETECTOR_MS = 4000;
/** Largura do recorte do rosto usado para medir brilho e nitidez. */
const LARGURA_MEDIDA = 64;

const QUADRO_VAZIO = (): QuadroAnalisado => ({ rostos: [], brilho: null, nitidez: null });

/**
 * Tamanho do QUADRO (não do layout). Sem quadro decodificado ainda (<img>
 * carregando, <video> com readyState < 2) devolve 0 × 0: o MediaPipe lançaria
 * e o guia desligaria.
 */
function dimensoes(fonte: FonteQuadro): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && fonte instanceof HTMLVideoElement) {
    return fonte.readyState >= 2 ? { w: fonte.videoWidth, h: fonte.videoHeight } : { w: 0, h: 0 };
  }
  if (typeof HTMLImageElement !== 'undefined' && fonte instanceof HTMLImageElement) {
    return fonte.complete ? { w: fonte.naturalWidth, h: fonte.naturalHeight } : { w: 0, h: 0 };
  }
  return { w: fonte.width ?? 0, h: fonte.height ?? 0 };
}

function paraRostos(deteccoes: Detection[], w: number, h: number): RostoNoQuadro[] {
  const rostos: RostoNoQuadro[] = [];
  for (const d of deteccoes) {
    const b = d.boundingBox;
    if (!b) continue;
    const k = d.keypoints ?? [];
    // BlazeFace: 0 olho direito, 1 olho esquerdo, 2 ponta do nariz.
    const giro = k.length >= 3 ? giroPelosPontos(k[0], k[1], k[2]) : null;
    rostos.push({
      esq: b.originX / w,
      topo: b.originY / h,
      larg: b.width / w,
      alt: b.height / h,
      confianca: d.categories?.[0]?.score ?? 0,
      giro,
    });
  }
  return rostos;
}

/**
 * Brilho e nitidez do rosto maior, desenhado num canvas de 64 px de largura.
 * Canvas contaminado (imagem sem CORS) faz o getImageData lançar: fica null.
 */
function medirRosto(
  canvas: { atual: HTMLCanvasElement | null },
  fonte: FonteQuadro,
  rostos: RostoNoQuadro[],
  w: number,
  h: number,
): Pick<QuadroAnalisado, 'brilho' | 'nitidez'> {
  if (!rostos.length) return { brilho: null, nitidez: null };
  const maior = rostos.reduce((a, b) => (b.larg * b.alt > a.larg * a.alt ? b : a));
  const sx = Math.max(0, maior.esq * w);
  const sy = Math.max(0, maior.topo * h);
  const sw = Math.min(w - sx, maior.larg * w);
  const sh = Math.min(h - sy, maior.alt * h);
  if (sw < 2 || sh < 2) return { brilho: null, nitidez: null };
  try {
    const c = (canvas.atual ??= document.createElement('canvas'));
    const lw = LARGURA_MEDIDA;
    const lh = Math.max(1, Math.round((LARGURA_MEDIDA * sh) / sw));
    c.width = lw;
    c.height = lh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { brilho: null, nitidez: null };
    ctx.drawImage(fonte, sx, sy, sw, sh, 0, 0, lw, lh);
    const rgba = ctx.getImageData(0, 0, lw, lh).data;
    const cinza = new Uint8ClampedArray(lw * lh);
    for (let i = 0, p = 0; i < cinza.length; i++, p += 4) {
      cinza[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    }
    return { brilho: brilhoMedio(cinza), nitidez: nitidezLaplaciano(cinza, lw, lh) };
  } catch {
    return { brilho: null, nitidez: null };
  }
}

function embrulhar(det: FaceDetector, aoFechar: () => void): DetectorRostoNavegador {
  const canvas = { atual: null as HTMLCanvasElement | null };
  let ultimoMs = -Infinity;

  const analisar = (fonte: FonteQuadro, detectar: () => { detections: Detection[] }): QuadroAnalisado => {
    const { w, h } = dimensoes(fonte);
    if (!w || !h) return QUADRO_VAZIO(); // imagem/vídeo ainda sem quadro
    const rostos = paraRostos(detectar().detections ?? [], w, h);
    return { rostos, ...medirRosto(canvas, fonte, rostos, w, h) };
  };

  return {
    analisarVideo(fonte, agoraMs) {
      return analisar(fonte, () => {
        // O modo VIDEO exige instantes estritamente crescentes.
        const ts = Math.max(agoraMs, ultimoMs + 1);
        ultimoMs = ts;
        return det.detectForVideo(fonte, ts);
      });
    },
    analisarImagem(fonte) {
      return analisar(fonte, () => {
        void det.setOptions({ runningMode: 'IMAGE' }).catch(() => undefined);
        try {
          return det.detect(fonte);
        } finally {
          void det.setOptions({ runningMode: 'VIDEO' }).catch(() => undefined);
        }
      });
    },
    fechar() {
      try {
        det.close();
      } catch {
        /* já fechado */
      }
      aoFechar();
    },
  };
}

let memo: Promise<DetectorRostoNavegador | null> | null = null;

async function criar(importar: () => Promise<ModuloVisao>): Promise<DetectorRostoNavegador | null> {
  const { FilesetResolver, FaceDetector } = await importar();
  const fileset = await FilesetResolver.forVisionTasks(CAMINHO_WASM);
  const det = await FaceDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: CAMINHO_MODELO },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.5,
  });
  const promessa = memo;
  return embrulhar(det, () => {
    if (memo === promessa) memo = null;
  });
}

/** Carrega o detector uma vez por sessão (inclusive a falha, que vira null). */
export function carregarDetectorRosto(
  importar: () => Promise<ModuloVisao> = () => import('@mediapipe/tasks-vision'),
): Promise<DetectorRostoNavegador | null> {
  if (!memo) memo = criar(importar).catch(() => null);
  return memo;
}

/** Só para testes: esquece o detector memoizado. */
export function __zerarDetectorRostoParaTeste(): void {
  memo = null;
}

export const DETECTOR_ROSTO = new InjectionToken<() => Promise<DetectorRostoNavegador | null>>('DETECTOR_ROSTO', {
  providedIn: 'root',
  factory: () => () => carregarDetectorRosto(),
});

function abrirImagem(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/** Dica de uma foto enviada por upload; null quando não dá para analisar. */
export async function dicaDaImagem(
  dataUrl: string,
  carregar: () => Promise<DetectorRostoNavegador | null> = () => carregarDetectorRosto(),
): Promise<DicaRosto | null> {
  let prazo: ReturnType<typeof setTimeout> | undefined;
  const det = await Promise.race([
    carregar().catch(() => null),
    new Promise<null>((resolve) => (prazo = setTimeout(() => resolve(null), PRAZO_CARGA_DETECTOR_MS))),
  ]);
  clearTimeout(prazo);
  if (!det) return null;
  const img = await abrirImagem(dataUrl);
  if (!img) return null;
  try {
    return dicaDoQuadro(det.analisarImagem(img));
  } catch {
    return null;
  }
}
