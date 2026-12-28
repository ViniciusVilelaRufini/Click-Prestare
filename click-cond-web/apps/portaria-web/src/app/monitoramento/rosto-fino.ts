import type { FaceDetector } from '@mediapipe/tasks-vision';
import { Corpo, PontoCorpo } from './corpo';

/**
 * O detector de corpo acha o rosto por alto e com atraso: em 27/12/2026, com a pessoa se mexendo, o nariz saía 15 pixels ao
 * lado. O detector de rosto, que o console já usa no cadastro, olha só o recorte da cabeça e acerta os traços na hora.
 */
export interface LeitorDeRosto {
  /** Melhora os pontos do rosto do corpo. Sem rosto claro, devolve o corpo como veio. */
  acertar(corpo: Corpo, imagem: HTMLCanvasElement): Corpo;
  fechar(): void;
}

type Pt = { x: number; y: number };
/** O que o detector de rosto dá, em pixels da imagem: olhos e nariz de quem é visto, e o meio da boca. */
export interface TracosFinos {
  olhoDireito: Pt;
  olhoEsquerdo: Pt;
  nariz: Pt;
  boca: Pt;
}

const RECORTE = 192;
/** Metade do recorte, em vezes o tamanho do rosto. */
const EM_VOLTA = 2;
const ROSTO_MIN_PX = 14;
/** Mais longe que isto, em vezes o tamanho do rosto, é o rosto de outra pessoa. */
const MESMO_ROSTO = 0.7;
const VISTO_MIN = 0.5;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const meio = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Tamanho do rosto em pixels: vale de frente (pelos olhos e orelhas) e de lado (pela altura). */
export function tamanhoDoRosto(p: PontoCorpo[], larg: number, alt: number): number {
  const q = (i: number): Pt => ({ x: p[i].x * larg, y: p[i].y * alt });
  return Math.max(dist(q(7), q(8)), 2.2 * dist(q(2), q(5)), 2.2 * dist(meio(q(2), q(5)), meio(q(9), q(10))));
}

/** Leva cada traço para onde o detector de rosto o viu; pálpebras, cantos da boca e orelhas vão junto. */
export function comTracosFinos(p: PontoCorpo[], f: TracosFinos, larg: number, alt: number): PontoCorpo[] {
  const q = (i: number): Pt => ({ x: p[i].x * larg, y: p[i].y * alt });
  const anda = (de: Pt, para: Pt): Pt => ({ x: para.x - de.x, y: para.y - de.y });
  const nariz = anda(q(0), f.nariz);
  const esq = anda(q(2), f.olhoEsquerdo);
  const dir = anda(q(5), f.olhoDireito);
  const boca = anda(meio(q(9), q(10)), f.boca);
  const maior = Math.max(...[nariz, esq, dir, boca].map((d) => Math.hypot(d.x, d.y)));
  if (maior > MESMO_ROSTO * tamanhoDoRosto(p, larg, alt)) return p;
  const orelhas = { x: (esq.x + dir.x + nariz.x) / 3, y: (esq.y + dir.y + nariz.y) / 3 };
  const de = [nariz, esq, esq, esq, dir, dir, dir, orelhas, orelhas, boca, boca];
  return p.map((k, i) => (de[i] ? { ...k, x: k.x + de[i].x / larg, y: k.y + de[i].y / alt } : k));
}

export function lerComDetector(det: Pick<FaceDetector, 'detect' | 'close'>): LeitorDeRosto {
  const recorte = Object.assign(document.createElement('canvas'), { width: RECORTE, height: RECORTE });
  return {
    acertar(corpo, imagem) {
      const p = corpo.pontos;
      if (p.length < 11 || Math.max(p[2].visivel, p[5].visivel) < VISTO_MIN) return corpo;
      const [w, h] = [imagem.width, imagem.height];
      const tamanho = tamanhoDoRosto(p, w, h);
      const ctx = tamanho >= ROSTO_MIN_PX ? recorte.getContext('2d') : null;
      if (!ctx) return corpo;
      const centro = meio(meio({ x: p[2].x * w, y: p[2].y * h }, { x: p[5].x * w, y: p[5].y * h }), meio({ x: p[9].x * w, y: p[9].y * h }, { x: p[10].x * w, y: p[10].y * h }));
      const r = EM_VOLTA * tamanho;
      const [x0, y0] = [centro.x - r, centro.y - r];
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, RECORTE, RECORTE);
      ctx.drawImage(imagem, x0, y0, 2 * r, 2 * r, 0, 0, RECORTE, RECORTE);
      const naImagem = (k: Pt): Pt => ({ x: x0 + k.x * 2 * r, y: y0 + k.y * 2 * r });
      const doCentro = (k: Pt[]) => dist(k[2], { x: 0.5, y: 0.5 });
      const achados = det.detect(recorte).detections.map((d) => d.keypoints as Pt[]).filter((k) => k?.length >= 4);
      const k = achados.sort((a, b) => doCentro(a) - doCentro(b))[0]?.map(naImagem);
      if (!k) return corpo;
      return { ...corpo, pontos: comTracosFinos(p, { olhoDireito: k[0], olhoEsquerdo: k[1], nariz: k[2], boca: k[3] }, w, h) };
    },
    fechar: () => det.close(),
  };
}

let memo: Promise<LeitorDeRosto | null> | null = null;

/** Um só para todas as câmeras. Falhou, vira null: o rosto fica com os pontos do detector de corpo. */
export function carregarLeitorDeRosto(): Promise<LeitorDeRosto | null> {
  return (memo ??= (async () => {
    const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');
    const arquivos = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    const det = await FaceDetector.createFromOptions(arquivos, {
      baseOptions: { modelAssetPath: '/mediapipe/blaze_face_short_range.tflite' },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.5,
    });
    return lerComDetector(det);
  })().catch(() => null));
}
