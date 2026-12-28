import { InjectionToken } from '@angular/core';
import type { PoseLandmarker, PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import { Corpo, LeituraCorpos } from './corpo';
import { LeitorDeRosto, carregarLeitorDeRosto } from './rosto-fino';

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

/** A silhueta de um corpo quase toda dentro da de outro maior: é a mesma pessoa, achada duas vezes (acontece perto da câmera). */
const REPETIDA = 0.7;
const SALTO = 5;

/** Quais silhuetas repetem outra. Quem está atrás de alguém não conta: ocupa outros pontos da imagem. */
function repetidas(mascaras: Uint8Array[]): boolean[] {
  if (mascaras.length < 2) return mascaras.map(() => false);
  const pontos = mascaras.map((m) => {
    const p: number[] = [];
    for (let i = 0; i < m.length; i += SALTO) if (m[i] >= NA_SILHUETA) p.push(i);
    return p;
  });
  const ordem = mascaras.map((_, i) => i).sort((a, b) => pontos[b].length - pontos[a].length);
  const fora = mascaras.map(() => false);
  ordem.forEach((b, k) => {
    fora[b] = ordem.slice(0, k).some((a) => !fora[a] && pontos[b].filter((i) => mascaras[a][i] >= NA_SILHUETA).length > REPETIDA * pontos[b].length);
  });
  return fora;
}

/** Junta as silhuetas numa só e mede o retângulo de cada uma. Silhueta vazia ou repetida = sem pessoa. */
export function juntarSilhuetas(mascaras: Uint8Array[], larg: number, alt: number): { mascara: Uint8Array; caixas: (Corpo['caixa'] | null)[] } {
  const mascara = new Uint8Array(larg * alt);
  const fora = repetidas(mascaras);
  const caixas = mascaras.map((m, k) => {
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
    return x1 < 0 || fora[k] ? null : { esq: x0 / larg, dir: (x1 + 1) / larg, topo: y0 / alt, base: (y1 + 1) / alt };
  });
  return { mascara, caixas };
}

/**
 * Cabeça embaixo, joelhos do quadril para cima e o corpo a prumo: não é gente. Em 27/12/2026 o terminal lia assim um microfone de mesa. Quem
 * se abaixa tem os joelhos abaixo do quadril, e quem está deitado está de comprido para a câmera ou de lado.
 */
export function dePontaCabeca(m: { x: number; y: number; z: number }[]): boolean {
  if (m.length < 33) return false;
  const meio = (a: number, b: number, e: 'x' | 'y' | 'z') => (m[a][e] + m[b][e]) / 2;
  const [cai, lado, fundo] = [m[0].y - meio(23, 24, 'y'), m[0].x - meio(23, 24, 'x'), m[0].z - meio(23, 24, 'z')];
  return cai > 0.3 && cai > 1.2 * Math.hypot(lado, fundo) && meio(23, 24, 'y') - meio(25, 26, 'y') > -0.05;
}

function ler(r: PoseLandmarkerResult, { mascara, caixas }: Silhueta, { larg, alt }: Tamanho): LeituraCorpos {
  const corpos: Corpo[] = [];
  r.landmarks.forEach((pontos, i) => {
    const [caixa, metros] = [caixas[i], r.worldLandmarks[i]];
    if (!caixa || !metros || dePontaCabeca(metros)) return;
    corpos.push({ caixa, pontos: pontos.map((p, j) => ({ x: p.x, y: p.y, visivel: p.visibility ?? 0, m: [metros[j].x, metros[j].y, metros[j].z] })) });
  });
  return { corpos, mascara, larg, alt };
}

function copiar(fonte: HTMLCanvasElement | HTMLVideoElement, para: HTMLCanvasElement): boolean {
  const [w, h] = fonte instanceof HTMLVideoElement ? [fonte.videoWidth, fonte.videoHeight] : [fonte.width, fonte.height];
  const ctx = w && h ? para.getContext('2d') : null;
  if (!ctx) return false;
  if (para.width !== w || para.height !== h) Object.assign(para, { width: w, height: h });
  ctx.drawImage(fonte, 0, 0);
  return true;
}

export function embrulhar(pose: PoseLandmarker, tamanho: Tamanho, rosto: LeitorDeRosto | null = null): DetectorCorpo {
  const { larg, alt, silhuetaMs } = tamanho;
  let silhueta: Silhueta | null = null;
  let silhuetaEm = -Infinity;
  const quadro = Object.assign(document.createElement('canvas'), { width: larg, height: alt });
  /** A imagem analisada, sem encolher: é dela que sai o rosto do boneco. Só com gente à vista. */
  const nitido = document.createElement('canvas');
  let ultimoMs = -Infinity;
  return {
    analisar(fonte, agoraMs) {
      if (fonte instanceof HTMLVideoElement && fonte.readyState < 2) return null;
      const ctx = quadro.getContext('2d');
      if (!ctx) return null;
      const guardou = !!silhueta?.caixas.length && copiar(fonte, nitido);
      ctx.drawImage(guardou ? nitido : fonte, 0, 0, larg, alt);
      ultimoMs = Math.max(agoraMs, ultimoMs + 1); // o modo VIDEO exige instantes crescentes
      const r = pose.detectForVideo(quadro, ultimoMs);
      try {
        const mudouGente = r.landmarks.length !== silhueta?.caixas.length || silhueta.caixas.includes(null);
        if (!silhueta || mudouGente || agoraMs - silhuetaEm >= silhuetaMs) {
          silhueta = juntarSilhuetas((r.segmentationMasks ?? []).map((m) => m.getAsUint8Array()), larg, alt);
          silhuetaEm = agoraMs;
        }
        const leitura = ler(r, silhueta, tamanho);
        if (!guardou) return leitura;
        return { ...leitura, quadro: nitido, corpos: rosto ? leitura.corpos.map((c) => rosto.acertar(c, nitido)) : leitura.corpos };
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
    return embrulhar(await criar('GPU').catch(() => criar('CPU')), tamanho, await carregarLeitorDeRosto());
  } catch {
    return null;
  }
}

export const DETECTOR_CORPO = new InjectionToken<(quantas?: 'todos' | 'um') => Promise<DetectorCorpo | null>>('DETECTOR_CORPO', {
  providedIn: 'root',
  factory: () => criarDetectorCorpo,
});
