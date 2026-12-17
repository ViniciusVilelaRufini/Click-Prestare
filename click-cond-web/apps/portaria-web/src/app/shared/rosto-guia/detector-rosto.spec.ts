import {
  PRAZO_CARGA_DETECTOR_MS,
  __zerarDetectorRostoParaTeste,
  carregarDetectorRosto,
  dicaDaImagem,
} from './detector-rosto';
import { aceitarFotoDeUpload } from './aceitar-foto-upload';

type Modulo = typeof import('@mediapipe/tasks-vision');

function video(w: number, h: number, readyState: number): HTMLVideoElement {
  const v = document.createElement('video');
  Object.defineProperty(v, 'videoWidth', { value: w });
  Object.defineProperty(v, 'videoHeight', { value: h });
  Object.defineProperty(v, 'readyState', { value: readyState });
  return v;
}

function imagem(w: number, h: number, complete: boolean, larguraLayout = 0): HTMLImageElement {
  const i = document.createElement('img');
  Object.defineProperty(i, 'naturalWidth', { value: w });
  Object.defineProperty(i, 'naturalHeight', { value: h });
  Object.defineProperty(i, 'complete', { value: complete });
  Object.defineProperty(i, 'width', { value: larguraLayout });
  Object.defineProperty(i, 'height', { value: larguraLayout });
  return i;
}

async function detectorFalso() {
  const fake = {
    detectForVideo: jest.fn(() => ({ detections: [] })),
    detect: jest.fn(() => ({ detections: [] })),
    setOptions: jest.fn(async () => undefined),
    close: jest.fn(),
  };
  const importar = async () =>
    ({
      FilesetResolver: { forVisionTasks: async () => ({}) },
      FaceDetector: { createFromOptions: async () => fake },
    }) as unknown as Modulo;
  return { fake, det: (await carregarDetectorRosto(importar))! };
}

describe('carregarDetectorRosto', () => {
  beforeEach(() => __zerarDetectorRostoParaTeste());

  it('import do MediaPipe falha → null, e a segunda chamada não tenta de novo', async () => {
    const importar = jest.fn(async (): Promise<Modulo> => {
      throw new Error('rede');
    });
    expect(await carregarDetectorRosto(importar)).toBeNull();
    expect(await carregarDetectorRosto(importar)).toBeNull();
    expect(importar).toHaveBeenCalledTimes(1);
  });

  it('createFromOptions rejeita → null', async () => {
    const forVisionTasks = jest.fn(async () => ({ wasmLoaderPath: 'x', wasmBinaryPath: 'y' }));
    const createFromOptions = jest.fn(async () => {
      throw new Error('modelo');
    });
    const importar = jest.fn(
      async () => ({ FilesetResolver: { forVisionTasks }, FaceDetector: { createFromOptions } }) as unknown as Modulo,
    );
    expect(await carregarDetectorRosto(importar)).toBeNull();
    expect(forVisionTasks).toHaveBeenCalledWith('/mediapipe/wasm');
    expect(createFromOptions).toHaveBeenCalledWith(expect.anything(), {
      baseOptions: { modelAssetPath: '/mediapipe/blaze_face_short_range.tflite' },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    });
  });

  it('sucesso: memoiza e analisa o quadro em frações, com o giro dos pontos', async () => {
    const detectForVideo = jest.fn(() => ({
      detections: [
        {
          categories: [{ score: 0.93 }],
          boundingBox: { originX: 100, originY: 50, width: 200, height: 240, angle: 0 },
          keypoints: [
            { x: 0.4, y: 0.3 },
            { x: 0.6, y: 0.3 },
            { x: 0.5, y: 0.4 },
          ],
        },
      ],
    }));
    const fake = { detectForVideo, detect: jest.fn(), setOptions: jest.fn(async () => undefined), close: jest.fn() };
    const importar = jest.fn(
      async () =>
        ({
          FilesetResolver: { forVisionTasks: async () => ({}) },
          FaceDetector: { createFromOptions: async () => fake },
        }) as unknown as Modulo,
    );
    const det = await carregarDetectorRosto(importar);
    expect(det).not.toBeNull();
    expect(await carregarDetectorRosto(importar)).toBe(det);
    expect(importar).toHaveBeenCalledTimes(1);

    const v = video(400, 600, 4);
    const quadro = det!.analisarVideo(v, 1000);
    expect(detectForVideo).toHaveBeenCalledWith(v, 1000);
    expect(quadro.rostos).toHaveLength(1);
    const [rosto] = quadro.rostos;
    expect(rosto.esq).toBeCloseTo(0.25);
    expect(rosto.topo).toBeCloseTo(50 / 600);
    expect(rosto.larg).toBeCloseTo(0.5);
    expect(rosto.alt).toBeCloseTo(0.4);
    expect(rosto.confianca).toBeCloseTo(0.93);
    expect(rosto.giro).toBeCloseTo(0);
    // jsdom não tem canvas 2D: brilho e nitidez ficam nulos em vez de quebrar.
    expect(quadro.brilho).toBeNull();
    expect(quadro.nitidez).toBeNull();

    // O mesmo instante duas vezes não pode voltar o relógio do modo VIDEO.
    det!.analisarVideo(v, 1000);
    expect((detectForVideo.mock.calls[1] as unknown[])[1]).toBeGreaterThan(1000);
  });

  it('analisarImagem troca para IMAGE e volta para VIDEO', async () => {
    const ordem: string[] = [];
    const fake = {
      detectForVideo: jest.fn(),
      detect: jest.fn(() => {
        ordem.push('detect');
        return { detections: [] };
      }),
      setOptions: jest.fn(async (o: { runningMode: string }) => {
        ordem.push(o.runningMode);
      }),
      close: jest.fn(),
    };
    const importar = async () =>
      ({
        FilesetResolver: { forVisionTasks: async () => ({}) },
        FaceDetector: { createFromOptions: async () => fake },
      }) as unknown as Modulo;
    const det = await carregarDetectorRosto(importar);
    const img = imagem(300, 400, true);
    expect(det!.analisarImagem(img)).toEqual({ rostos: [], brilho: null, nitidez: null });
    expect(ordem).toEqual(['IMAGE', 'detect', 'VIDEO']);
  });
});

describe('fonte sem quadro', () => {
  beforeEach(() => __zerarDetectorRostoParaTeste());
  const VAZIO = { rostos: [], brilho: null, nitidez: null };

  it('<img> ainda carregando (complete=false) → quadro vazio, sem chamar o MediaPipe', async () => {
    const { fake, det } = await detectorFalso();
    expect(det.analisarVideo(imagem(300, 400, false), 1)).toEqual(VAZIO);
    expect(fake.detectForVideo).not.toHaveBeenCalled();
  });

  it('<img> sem naturalWidth não usa a largura do layout', async () => {
    const { fake, det } = await detectorFalso();
    expect(det.analisarVideo(imagem(0, 0, true, 320), 1)).toEqual(VAZIO);
    expect(det.analisarImagem(imagem(0, 0, true, 320))).toEqual(VAZIO);
    expect(fake.detectForVideo).not.toHaveBeenCalled();
    expect(fake.detect).not.toHaveBeenCalled();
  });

  it('<video> com readyState < 2 → quadro vazio; com 2 → analisa', async () => {
    const { fake, det } = await detectorFalso();
    expect(det.analisarVideo(video(640, 480, 1), 1)).toEqual(VAZIO);
    expect(fake.detectForVideo).not.toHaveBeenCalled();
    det.analisarVideo(video(640, 480, 2), 2);
    expect(fake.detectForVideo).toHaveBeenCalledTimes(1);
  });

  it('canvas mede pela largura e altura', async () => {
    const { fake, det } = await detectorFalso();
    const c = document.createElement('canvas');
    c.width = 0;
    expect(det.analisarImagem(c)).toEqual(VAZIO);
    c.width = 200;
    c.height = 100;
    det.analisarImagem(c);
    expect(fake.detect).toHaveBeenCalledWith(c);
  });
});

describe('prazo da carga no upload', () => {
  afterEach(() => jest.useRealTimers());

  it('prazo de 4 s', () => expect(PRAZO_CARGA_DETECTOR_MS).toBe(4000));

  it('carga que nunca resolve → 4 s depois a foto é aceita sem perguntar', async () => {
    jest.useFakeTimers();
    const nunca = jest.fn(() => new Promise<never>(() => undefined));
    const c = jest.fn(() => false);
    let resultado: boolean | undefined;
    void aceitarFotoDeUpload('data:image/jpeg;base64,xx', (d) => dicaDaImagem(d, nunca), c).then((r) => (resultado = r));
    await jest.advanceTimersByTimeAsync(PRAZO_CARGA_DETECTOR_MS - 1);
    expect(resultado).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(resultado).toBe(true);
    expect(c).not.toHaveBeenCalled();
    expect(nunca).toHaveBeenCalledTimes(1);
  });
});

describe('dicaDaImagem', () => {
  it('dicaDaImagem com detector null → null', async () => {
    expect(await dicaDaImagem('data:image/jpeg;base64,xx', async () => null)).toBeNull();
  });

  it('imagem que não abre → null', async () => {
    const analisarImagem = jest.fn();
    const OriginalImage = window.Image;
    class ImagemQueFalha {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        setTimeout(() => this.onerror?.(), 0);
      }
    }
    (window as unknown as { Image: unknown }).Image = ImagemQueFalha;
    try {
      const det = { analisarVideo: jest.fn(), analisarImagem, fechar: jest.fn() };
      expect(await dicaDaImagem('data:image/jpeg;base64,xx', async () => det)).toBeNull();
      expect(analisarImagem).not.toHaveBeenCalled();
    } finally {
      (window as unknown as { Image: unknown }).Image = OriginalImage;
    }
  });

  it('imagem que abre → dica do quadro', async () => {
    const OriginalImage = window.Image;
    class ImagemQueAbre {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    (window as unknown as { Image: unknown }).Image = ImagemQueAbre;
    try {
      const det = {
        analisarVideo: jest.fn(),
        analisarImagem: jest.fn(() => ({ rostos: [], brilho: null, nitidez: null })),
        fechar: jest.fn(),
      };
      expect(await dicaDaImagem('data:image/jpeg;base64,xx', async () => det)).toBe('sem_rosto');
    } finally {
      (window as unknown as { Image: unknown }).Image = OriginalImage;
    }
  });
});
