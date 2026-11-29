import sharp from 'sharp';
import {
  AREA_MIN_OUTRO_ROSTO,
  BRILHO_MIN,
  CONFIANCA_MIN,
  DetectorRekognition,
  LADO_MAX_RECORTE,
  LARGURA_MIN_ROSTO,
  NITIDEZ_MIN,
  PRAZO_REKOGNITION_MS,
  POSE_MAX_GRAUS,
  avaliarRosto,
  caixaDoRecorte,
  conferirFoto,
  ehFotoDeRosto,
  opcoesClienteRekognition,
  regiaoRekognition,
  recortarRosto,
} from './foto-rosto';
import { credenciaisContaPrestare } from '../common/aws-credenciais.util';

/** Rosto bom: de frente, no centro, 30% da largura, claro e nítido. */
function rosto(o: Record<string, any> = {}) {
  return {
    Confidence: 99.5,
    BoundingBox: { Left: 0.35, Top: 0.3, Width: 0.3, Height: 0.35, ...(o['BoundingBox'] ?? {}) },
    Pose: { Yaw: 3, Pitch: -2, Roll: 1, ...(o['Pose'] ?? {}) },
    Quality: { Brightness: 70, Sharpness: 80, ...(o['Quality'] ?? {}) },
    ...(o['Confidence'] !== undefined ? { Confidence: o['Confidence'] } : {}),
  };
}

describe('avaliarRosto', () => {
  it('rosto bom: ok com a caixa em pixels', () => {
    expect(avaliarRosto([rosto()], 1000, 800)).toEqual({ ok: true, caixa: { x: 350, y: 240, largura: 300, altura: 280 } });
  });

  it('limites com os valores do brief', () => {
    expect(CONFIANCA_MIN).toBe(90);
    expect(AREA_MIN_OUTRO_ROSTO).toBe(0.02);
    expect(LARGURA_MIN_ROSTO).toBe(0.18);
    expect(POSE_MAX_GRAUS).toBe(25);
    expect(BRILHO_MIN).toBe(35);
    expect(NITIDEZ_MIN).toBe(30);
  });

  it('sem_rosto: lista vazia, lixo ou só rostos com confiança < 90', () => {
    expect(avaliarRosto([], 1000, 800)).toEqual({ ok: false, motivo: 'sem_rosto' });
    expect(avaliarRosto(null as any, 1000, 800)).toEqual({ ok: false, motivo: 'sem_rosto' });
    expect(avaliarRosto([rosto({ Confidence: 89.9 })], 1000, 800)).toEqual({ ok: false, motivo: 'sem_rosto' });
    expect(avaliarRosto([{ Confidence: 99 }] as any, 1000, 800)).toEqual({ ok: false, motivo: 'sem_rosto' });
  });

  it('mais_de_um: dois rostos confiáveis com área ≥ 2%', () => {
    const outro = rosto({ BoundingBox: { Left: 0.05, Top: 0.05, Width: 0.15, Height: 0.15 } }); // 2,25%
    expect(avaliarRosto([rosto(), outro], 1000, 800)).toEqual({ ok: false, motivo: 'mais_de_um' });
  });

  it('rosto pequeno ao fundo (área < 2%) ou pouco confiável não conta como outro', () => {
    const fundo = rosto({ BoundingBox: { Left: 0.05, Top: 0.05, Width: 0.1, Height: 0.1 } }); // 1%
    const duvidoso = rosto({ Confidence: 80, BoundingBox: { Left: 0.05, Top: 0.05, Width: 0.3, Height: 0.3 } });
    expect(avaliarRosto([fundo, rosto(), duvidoso], 1000, 800)).toMatchObject({ ok: true });
  });

  it('rosto_pequeno: largura < 18% (o caso da bancada 29/11)', () => {
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.45, Width: 0.17 } })], 1000, 800)).toEqual({ ok: false, motivo: 'rosto_pequeno' });
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.41, Width: 0.18 } })], 1000, 800)).toMatchObject({ ok: true });
  });

  it('fora_do_centro: centro fora de 20–80% em x ou 15–85% em y', () => {
    // Canto, como na visita 1000073.
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.75, Top: 0.7, Width: 0.2, Height: 0.25 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' });
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.0, Width: 0.3 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' }); // x = 0,15
    expect(avaliarRosto([rosto({ BoundingBox: { Top: 0.0, Height: 0.2 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' }); // y = 0,10
    expect(avaliarRosto([rosto({ BoundingBox: { Top: 0.72, Height: 0.3 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' }); // y = 0,87
  });

  it('de_lado: |Yaw| ou |Pitch| > 25°', () => {
    expect(avaliarRosto([rosto({ Pose: { Yaw: -40 } })], 1000, 800)).toEqual({ ok: false, motivo: 'de_lado' });
    expect(avaliarRosto([rosto({ Pose: { Pitch: 26 } })], 1000, 800)).toEqual({ ok: false, motivo: 'de_lado' });
    expect(avaliarRosto([rosto({ Pose: { Yaw: 25, Pitch: -25 } })], 1000, 800)).toMatchObject({ ok: true });
  });

  it('escuro: Brightness < 35; borrado: Sharpness < 30', () => {
    expect(avaliarRosto([rosto({ Quality: { Brightness: 20 } })], 1000, 800)).toEqual({ ok: false, motivo: 'escuro' });
    expect(avaliarRosto([rosto({ Quality: { Sharpness: 10 } })], 1000, 800)).toEqual({ ok: false, motivo: 'borrado' });
  });

  it('a ordem de checagem é a do brief (o primeiro motivo vence)', () => {
    const tudoRuim = rosto({ BoundingBox: { Left: 0.8, Top: 0.8, Width: 0.1, Height: 0.1 }, Pose: { Yaw: 60 }, Quality: { Brightness: 5, Sharpness: 5 } });
    expect(avaliarRosto([tudoRuim], 1000, 800)).toEqual({ ok: false, motivo: 'rosto_pequeno' });
    const centroRuim = rosto({ BoundingBox: { Left: 0.75, Top: 0.7, Width: 0.2, Height: 0.25 }, Pose: { Yaw: 60 }, Quality: { Brightness: 5 } });
    expect(avaliarRosto([centroRuim], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' });
    expect(avaliarRosto([rosto({ Pose: { Yaw: 60 }, Quality: { Brightness: 5, Sharpness: 5 } })], 1000, 800)).toEqual({ ok: false, motivo: 'de_lado' });
    expect(avaliarRosto([rosto({ Quality: { Brightness: 5, Sharpness: 5 } })], 1000, 800)).toEqual({ ok: false, motivo: 'escuro' });
  });

  it('pose ou qualidade ausentes não aprovam (conta como de lado / escuro)', () => {
    expect(avaliarRosto([{ ...rosto(), Pose: undefined }] as any, 1000, 800)).toEqual({ ok: false, motivo: 'de_lado' });
    expect(avaliarRosto([{ ...rosto(), Quality: undefined }] as any, 1000, 800)).toEqual({ ok: false, motivo: 'escuro' });
  });
});

describe('caixaDoRecorte', () => {
  it('amplia 2,2 × 2,6 com o centro 10% da altura para baixo', () => {
    // Rosto 200×200 em (400,300): centro (500, 400 + 20 = 420); recorte 440 × 520.
    expect(caixaDoRecorte({ x: 400, y: 300, largura: 200, altura: 200 }, 1000, 1000)).toEqual({ left: 280, top: 160, width: 440, height: 520 });
  });

  it('limita às bordas da imagem', () => {
    const c = caixaDoRecorte({ x: 0, y: 0, largura: 300, altura: 300 }, 640, 480);
    expect(c.left).toBe(0);
    expect(c.top).toBe(0);
    expect(c.left + c.width).toBeLessThanOrEqual(640);
    expect(c.top + c.height).toBeLessThanOrEqual(480);
    expect(c.width).toBeGreaterThan(0);
    expect(c.height).toBeGreaterThan(0);
  });
});

async function jpeg(largura: number, altura: number): Promise<Buffer> {
  return sharp({ create: { width: largura, height: altura, channels: 3, background: { r: 120, g: 110, b: 100 } } }).jpeg().toBuffer();
}

describe('recortarRosto', () => {
  it('sai JPEG com lado maior ≤ 800 px', async () => {
    const img = await jpeg(2000, 2000);
    const r = await recortarRosto(img, { x: 700, y: 600, largura: 600, altura: 600 }, 2000, 2000);
    const meta = await sharp(r).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(LADO_MAX_RECORTE);
    expect(LADO_MAX_RECORTE).toBe(800);
  });

  it('recorte pequeno não é ampliado', async () => {
    const img = await jpeg(640, 480);
    const r = await recortarRosto(img, { x: 270, y: 150, largura: 100, altura: 120 }, 640, 480);
    const meta = await sharp(r).metadata();
    expect(meta.width).toBe(220);
    expect(meta.height).toBe(312);
  });
});

describe('conferirFoto', () => {
  it('rosto bom: ok com o recorte (JPEG)', async () => {
    const img = await jpeg(1000, 800);
    const detector = { detectar: jest.fn(async () => [rosto()]) };
    const r = await conferirFoto(img, detector);
    expect(detector.detectar).toHaveBeenCalledWith(img);
    expect(r.ok).toBe(true);
    if (r.ok) expect((await sharp(r.recorte).metadata()).format).toBe('jpeg');
  });

  it('rosto ruim: só o motivo', async () => {
    const img = await jpeg(1000, 800);
    const r = await conferirFoto(img, { detectar: async () => [rosto({ Pose: { Yaw: 50 } })] });
    expect(r).toEqual({ ok: false, motivo: 'de_lado' });
  });

  it('detector falhando ou imagem que não abre: falhou', async () => {
    const img = await jpeg(100, 100);
    await expect(conferirFoto(img, { detectar: async () => Promise.reject(new Error('AccessDenied')) })).resolves.toMatchObject({ ok: false, motivo: 'falhou' });
    await expect(conferirFoto(Buffer.from('não é imagem'), { detectar: async () => [rosto()] })).resolves.toMatchObject({ ok: false, motivo: 'falhou' });
  });
});

describe('DetectorRekognition', () => {
  it('manda DetectFaces com os bytes e Attributes DEFAULT; devolve FaceDetails', async () => {
    const send = jest.fn(async (_cmd: any) => ({ FaceDetails: [rosto()] }));
    const d = new DetectorRekognition({ send } as any);
    const img = Buffer.from([1, 2, 3]);
    await expect(d.detectar(img)).resolves.toEqual([rosto()]);
    const cmd = send.mock.calls[0][0];
    expect(cmd.constructor.name).toBe('DetectFacesCommand');
    expect(cmd.input).toEqual({ Image: { Bytes: img }, Attributes: ['DEFAULT'] });
  });

  it('sem FaceDetails: lista vazia', async () => {
    const d = new DetectorRekognition({ send: async () => ({}) } as any);
    await expect(d.detectar(Buffer.from([1]))).resolves.toEqual([]);
  });
});

describe('regiaoRekognition', () => {
  const antes = process.env['REKOGNITION_REGIAO'];
  afterEach(() => {
    if (antes === undefined) delete process.env['REKOGNITION_REGIAO'];
    else process.env['REKOGNITION_REGIAO'] = antes;
  });

  it('padrão us-east-1; REKOGNITION_REGIAO troca', () => {
    delete process.env['REKOGNITION_REGIAO'];
    expect(regiaoRekognition()).toBe('us-east-1');
    process.env['REKOGNITION_REGIAO'] = ' sa-east-1 ';
    expect(regiaoRekognition()).toBe('sa-east-1');
  });
});

describe('ehFotoDeRosto', () => {
  it('só a foto aprovada pela conferência (pasta interfone/rosto do bucket)', () => {
    expect(ehFotoDeRosto('https://b.s3.amazonaws.com/interfone/rosto/1-x.jpg')).toBe(true);
    expect(ehFotoDeRosto('https://b.s3.amazonaws.com/interfone/1-x.jpg')).toBe(false);
    expect(ehFotoDeRosto('https://s3.sa-east-1.amazonaws.com/bucket/interfone/rosto/1-x.jpg?X-Amz=1')).toBe(true);
    expect(ehFotoDeRosto('interfone/rosto/1-x.jpg')).toBe(false);
    expect(ehFotoDeRosto('data:image/jpeg;base64,/interfone/rosto/')).toBe(false);
    expect(ehFotoDeRosto(null)).toBe(false);
    expect(ehFotoDeRosto(undefined)).toBe(false);
  });
});

describe('Rodada 1 — prazo do Rekognition, nome do erro, EXIF e bucket', () => {
  it('DetectFaces com prazo: cliente com requestTimeout e abortSignal; estourou → rejeita', async () => {
    const send = jest.fn((_cmd: any, _op?: any) => new Promise<any>(() => undefined));
    const d = new DetectorRekognition({ send } as any, 20);
    await expect(d.detectar(Buffer.from([1]))).rejects.toThrow(/prazo/i);
    expect(send.mock.calls[0][1]?.abortSignal).toBeInstanceOf(AbortSignal);
    expect(PRAZO_REKOGNITION_MS).toBeGreaterThanOrEqual(5000);
    expect(PRAZO_REKOGNITION_MS).toBeLessThanOrEqual(7000);
    expect(opcoesClienteRekognition()).toEqual(
      expect.objectContaining({ region: expect.any(String), requestHandler: expect.objectContaining({ requestTimeout: PRAZO_REKOGNITION_MS }) }),
    );
  });

  it('cliente do Rekognition com a credencial da conta Prestare, não a cadeia padrão (revisão final I4)', () => {
    // A cadeia padrão lê AWS_ACCESS_KEY_ID (de outra conta) antes do role da instância.
    expect(opcoesClienteRekognition().credentials).toBe(credenciaisContaPrestare());
  });

  it('conferirFoto: falhou leva o name do erro (para o log), nunca a imagem', async () => {
    const img = await jpeg(100, 100);
    const erro = Object.assign(new Error('User is not authorized'), { name: 'AccessDeniedException' });
    await expect(conferirFoto(img, { detectar: async () => Promise.reject(erro) })).resolves.toEqual({ ok: false, motivo: 'falhou', erro: 'AccessDeniedException' });
  });

  it('EXIF: a foto girada (orientation 6) é endireitada antes do detector e do recorte', async () => {
    const deitada = await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 90, g: 90, b: 90 } } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    let recebida: Buffer | null = null;
    const r = await conferirFoto(deitada, {
      detectar: async (b) => {
        recebida = b;
        return [rosto()];
      },
    });
    const meta = await sharp(recebida!).metadata();
    expect([meta.width, meta.height]).toEqual([200, 400]);
    expect(meta.orientation ?? 1).toBe(1);
    expect(r.ok).toBe(true);
    // Rosto de 30% de 200 px × 2,2 = 132 px de largura no recorte endireitado.
    if (r.ok) expect((await sharp(r.recorte).metadata()).width).toBe(132);
  });

  it('ehFotoDeRosto com o storage: só a chave do NOSSO bucket na pasta interfone/rosto', () => {
    const storage = { chaveDoArquivo: (u: unknown) => (typeof u === 'string' && u.startsWith('https://nosso.s3/') ? u.slice('https://nosso.s3/'.length).split('?')[0] : null) };
    expect(ehFotoDeRosto('https://nosso.s3/interfone/rosto/1-x.jpg', storage)).toBe(true);
    expect(ehFotoDeRosto('https://nosso.s3/interfone/rosto/1-x.jpg?X-Amz=1', storage)).toBe(true);
    expect(ehFotoDeRosto('https://outro.host/interfone/rosto/1-x.jpg', storage)).toBe(false);
    expect(ehFotoDeRosto('https://nosso.s3/interfone/1-x.jpg', storage)).toBe(false);
    expect(ehFotoDeRosto('https://nosso.s3/visitantes/interfone/rosto/1-x.jpg', storage)).toBe(false);
  });
});
