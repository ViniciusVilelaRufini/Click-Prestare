import { __zerarDetectorRostoParaTeste, carregarDetectorRosto, dicaDaImagem } from './detector-rosto';

type Modulo = typeof import('@mediapipe/tasks-vision');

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

    const video = { videoWidth: 400, videoHeight: 600 } as unknown as HTMLVideoElement;
    const quadro = det!.analisarVideo(video, 1000);
    expect(detectForVideo).toHaveBeenCalledWith(video, 1000);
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
    det!.analisarVideo(video, 1000);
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
    const img = { naturalWidth: 300, naturalHeight: 400 } as unknown as HTMLImageElement;
    expect(det!.analisarImagem(img)).toEqual({ rostos: [], brilho: null, nitidez: null });
    expect(ordem).toEqual(['IMAGE', 'detect', 'VIDEO']);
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
