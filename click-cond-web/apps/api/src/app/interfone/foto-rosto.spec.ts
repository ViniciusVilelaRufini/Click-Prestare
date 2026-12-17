import sharp from 'sharp';
import {
  AREA_MIN_OUTRO_ROSTO,
  BRILHO_MIN,
  CLAREAR_ABAIXO_DE,
  CLAREAR_FATOR_MAX,
  CONFIANCA_MIN,
  ComparadorRekognition,
  DetectorRekognition,
  SEMELHANCA_MIN_MESMA_PESSOA,
  LADO_MAX_RECORTE,
  LARGURA_MIN_ROSTO,
  NITIDEZ_MIN,
  PRAZO_REKOGNITION_MS,
  POSE_MAX_GRAUS,
  avaliarRosto,
  caixaDeFracao,
  caixaDoRecorte,
  conferirFoto,
  ehFotoDeRosto,
  opcoesClienteRekognition,
  regiaoRekognition,
  recortarRosto,
  rostoParaRecorte,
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
    expect(avaliarRosto([rosto()], 1000, 800)).toEqual({ ok: true, caixa: { x: 350, y: 240, largura: 300, altura: 280 }, brilho: 70 });
  });

  it('limites com os valores do brief', () => {
    expect(CONFIANCA_MIN).toBe(90);
    expect(AREA_MIN_OUTRO_ROSTO).toBe(0.02);
    expect(LARGURA_MIN_ROSTO).toBe(0.12);
    expect(POSE_MAX_GRAUS).toBe(25);
    expect(BRILHO_MIN).toBe(15);
    expect(NITIDEZ_MIN).toBe(7);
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

  it('rosto_pequeno: largura < 12% (calibrado com as fotos reais do facial, 29/11)', () => {
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.45, Width: 0.11 } })], 1000, 800)).toEqual({ ok: false, motivo: 'rosto_pequeno' });
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.44, Width: 0.12 } })], 1000, 800)).toMatchObject({ ok: true });
  });

  it('fora_do_centro: centro fora de 20–80% em x ou abaixo de 85% em y', () => {
    // Canto, como na visita 1000073.
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.75, Top: 0.7, Width: 0.2, Height: 0.25 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' });
    expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.0, Width: 0.3 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' }); // x = 0,15
    expect(avaliarRosto([rosto({ BoundingBox: { Top: 0.72, Height: 0.3 } })], 1000, 800)).toEqual({ ok: false, motivo: 'fora_do_centro' }); // y = 0,87
  });

  it('de_lado: |Yaw| ou |Pitch| > 25°', () => {
    expect(avaliarRosto([rosto({ Pose: { Yaw: -40 } })], 1000, 800)).toEqual({ ok: false, motivo: 'de_lado' });
    expect(avaliarRosto([rosto({ Pose: { Pitch: 26 } })], 1000, 800)).toEqual({ ok: false, motivo: 'de_lado' });
    expect(avaliarRosto([rosto({ Pose: { Yaw: 25, Pitch: -25 } })], 1000, 800)).toMatchObject({ ok: true });
  });

  it('escuro: Brightness < 15; borrado: Sharpness < 7', () => {
    expect(avaliarRosto([rosto({ Quality: { Brightness: 14.9 } })], 1000, 800)).toEqual({ ok: false, motivo: 'escuro' });
    expect(avaliarRosto([rosto({ Quality: { Sharpness: 6.9 } })], 1000, 800)).toEqual({ ok: false, motivo: 'borrado' });
    expect(avaliarRosto([rosto({ Quality: { Brightness: 15, Sharpness: 7 } })], 1000, 800)).toMatchObject({ ok: true });
  });

  describe('fotos reais do facial do Boa Vista (Rekognition, 29/11)', () => {
    // Brilho 20,3–85,7; nitidez 9,9–32,2; largura 0,157–0,195; Top de -0,02 a 0,24.
    it('a pior medida real (brilho 29,3, nitidez 9,9, largura 0,185, top -0,024) passa', () => {
      const real = rosto({ BoundingBox: { Left: 0.4, Top: -0.024, Width: 0.185, Height: 0.25 }, Quality: { Brightness: 29.3, Sharpness: 9.9 } });
      expect(avaliarRosto([real], 720, 1280)).toMatchObject({ ok: true });
    });

    it('as extremas reais passam: brilho 20,3, nitidez 12, largura 0,157, top 0,24', () => {
      expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.42, Top: 0.24, Width: 0.157, Height: 0.2 }, Quality: { Brightness: 20.3, Sharpness: 12 } })], 720, 1280)).toMatchObject({ ok: true });
      expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.4, Top: 0.0, Width: 0.195, Height: 0.14 }, Quality: { Brightness: 85.7, Sharpness: 32.2 } })], 720, 1280)).toMatchObject({ ok: true });
    });

    it('rosto pouco cortado em cima (≥ 80% da caixa no quadro) não reprova e a caixa fica dentro da imagem', () => {
      const v = avaliarRosto([rosto({ BoundingBox: { Left: 0.4, Top: -0.024, Width: 0.185, Height: 0.25 } })], 720, 1280);
      expect(v).toMatchObject({ ok: true });
      if (v.ok) {
        expect(v.caixa.y).toBe(0);
        expect(v.caixa.altura).toBe(Math.round((0.25 - 0.024) * 1280));
        expect(v.caixa.x).toBeGreaterThanOrEqual(0);
      }
    });

    it('revisão I2: menos de 80% da altura ou da largura no quadro → fora_do_centro (só o queixo não passa)', () => {
      // 58% visível (Top -0,05, altura 0,12).
      expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.4, Top: -0.05, Width: 0.2, Height: 0.12 } })], 720, 1280)).toEqual({ ok: false, motivo: 'fora_do_centro' });
      // Só o queixo e a boca (Top -0,20, altura 0,25).
      expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.4, Top: -0.2, Width: 0.2, Height: 0.25 } })], 720, 1280)).toEqual({ ok: false, motivo: 'fora_do_centro' });
      // Cortado na lateral: 75% da largura dentro.
      expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.85, Top: 0.3, Width: 0.2, Height: 0.25 } })], 720, 1280)).toEqual({ ok: false, motivo: 'fora_do_centro' });
      // 80% exatos passa.
      expect(avaliarRosto([rosto({ BoundingBox: { Left: 0.4, Top: -0.05, Width: 0.2, Height: 0.25 } })], 720, 1280)).toMatchObject({ ok: true });
    });

    it('revisão M3: rosto pequeno conta só a largura dentro da imagem', () => {
      // 0,2 de largura, metade fora à esquerda: 0,1 dentro → pequeno.
      expect(avaliarRosto([rosto({ BoundingBox: { Left: -0.1, Top: 0.3, Width: 0.2, Height: 0.25 } })], 720, 1280)).toEqual({ ok: false, motivo: 'rosto_pequeno' });
    });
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

describe('caixaDoRecorte com rosto cortado em cima', () => {
  it('caixa com y negativo: recorte dentro da imagem (clamp)', () => {
    const c = caixaDoRecorte({ x: 288, y: -31, largura: 133, altura: 320 }, 720, 1280);
    expect(c.left).toBeGreaterThanOrEqual(0);
    expect(c.top).toBe(0);
    expect(c.left + c.width).toBeLessThanOrEqual(720);
    expect(c.top + c.height).toBeLessThanOrEqual(1280);
  });
});

describe('recortarRosto', () => {
  it('rosto cortado em cima (Top -0,024) recorta sem erro', async () => {
    const img = await jpeg(720, 1280);
    const v = avaliarRosto([rosto({ BoundingBox: { Left: 0.4, Top: -0.024, Width: 0.185, Height: 0.25 }, Quality: { Brightness: 29.3, Sharpness: 9.9 } })], 720, 1280);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const r = await recortarRosto(img, v.caixa, 720, 1280);
    expect((await sharp(r).metadata()).format).toBe('jpeg');
    // Também sem o clamp da caixa (y negativo vindo direto): não quebra.
    await expect(recortarRosto(img, { x: 288, y: -31, largura: 133, altura: 320 }, 720, 1280)).resolves.toBeInstanceOf(Buffer);
  });

  async function gradienteEscuro() {
    // Gradiente escuro (0..60): a média fica ~30.
    const w = 400;
    const h = 400;
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.fill(Math.round((x / (w - 1)) * 60), (y * w + x) * 3, (y * w + x) * 3 + 3);
    return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  }
  const media = async (b: Buffer) => (await sharp(b).stats()).channels[0].mean;
  const CAIXA = { x: 100, y: 100, largura: 200, altura: 150 };

  it('revisão I3: brilho < 35 → clareia de leve (fator limitado, não estica o histograma inteiro)', async () => {
    const escura = await gradienteEscuro();
    const antes = await media(escura);
    const r = await recortarRosto(escura, CAIXA, 400, 400, 20);
    const depois = await media(r);
    expect(depois).toBeGreaterThan(antes * 1.2);
    // Leve: no máximo o fator CLAREAR_FATOR_MAX (o normalise total levaria a média para ~128).
    expect(depois).toBeLessThanOrEqual(antes * CLAREAR_FATOR_MAX + 3);
    expect(CLAREAR_ABAIXO_DE).toBe(35);
  });

  it('revisão I3: brilho ≥ 35 (ou sem brilho) → a foto vai como está', async () => {
    const escura = await gradienteEscuro();
    const antes = await media(escura);
    expect(Math.abs((await media(await recortarRosto(escura, CAIXA, 400, 400, 35))) - antes)).toBeLessThan(3);
    expect(Math.abs((await media(await recortarRosto(escura, CAIXA, 400, 400))) - antes)).toBeLessThan(3);
  });

  it('conferirFoto passa o brilho do rosto para o recorte', async () => {
    const escura = await gradienteEscuro();
    const r = await conferirFoto(escura, { detectar: async () => [rosto({ Quality: { Brightness: 18 } })] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(await media(r.recorte)).toBeGreaterThan((await media(escura)) * 1.2);
  });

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

describe('ComparadorRekognition (auditoria M1)', () => {
  it('manda CompareFaces com as duas fotos e o limiar da mesma pessoa; devolve a maior semelhança', async () => {
    const send = jest.fn(async (_cmd: any, _op?: any) => ({ FaceMatches: [{ Similarity: 91.5 }, { Similarity: 97.2 }] }));
    const c = new ComparadorRekognition({ send } as any);
    const a = Buffer.from([1]);
    const b = Buffer.from([2]);
    await expect(c.semelhanca(a, b)).resolves.toBe(97.2);
    const cmd = send.mock.calls[0][0];
    expect(cmd.constructor.name).toBe('CompareFacesCommand');
    expect(cmd.input).toEqual({ SourceImage: { Bytes: a }, TargetImage: { Bytes: b }, SimilarityThreshold: SEMELHANCA_MIN_MESMA_PESSOA });
    expect(SEMELHANCA_MIN_MESMA_PESSOA).toBe(90);
  });

  it('foto do cadastro em WebP (convite/app aceitam; o Rekognition não): vai como JPEG — o JPEG vai como está', async () => {
    const send = jest.fn(async (_cmd: any, _op?: any) => ({ FaceMatches: [{ Similarity: 95 }] }));
    const c = new ComparadorRekognition({ send } as any);
    const webp = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 120, g: 110, b: 100 } } }).webp().toBuffer();
    const jpeg = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 120, g: 110, b: 100 } } }).jpeg().toBuffer();
    await expect(c.semelhanca(webp, jpeg)).resolves.toBe(95);
    const { SourceImage, TargetImage } = send.mock.calls[0][0].input;
    expect((await sharp(SourceImage.Bytes).metadata()).format).toBe('jpeg');
    expect(TargetImage.Bytes).toBe(jpeg);
  });

  it('sem par: 0; estourou o prazo: rejeita', async () => {
    await expect(new ComparadorRekognition({ send: async () => ({}) } as any).semelhanca(Buffer.from([1]), Buffer.from([2]))).resolves.toBe(0);
    const presa = new ComparadorRekognition({ send: () => new Promise(() => undefined) } as any, 20);
    await expect(presa.semelhanca(Buffer.from([1]), Buffer.from([2]))).rejects.toThrow(/prazo/i);
  });
});

describe('regiaoRekognition', () => {
  const antes = process.env['REKOGNITION_REGIAO'];
  afterEach(() => {
    if (antes === undefined) delete process.env['REKOGNITION_REGIAO'];
    else process.env['REKOGNITION_REGIAO'] = antes;
  });

  // D00 (12/12): o padrão era us-east-1 e nada no deploy fixava a variável — um ambiente recriado sem
  // ela mandava a imagem do rosto para fora do Brasil em silêncio. Padrão: São Paulo.
  it('padrão sa-east-1 (nunca us-east-1); REKOGNITION_REGIAO troca', () => {
    delete process.env['REKOGNITION_REGIAO'];
    expect(regiaoRekognition()).toBe('sa-east-1');
    process.env['REKOGNITION_REGIAO'] = '   ';
    expect(regiaoRekognition()).toBe('sa-east-1');
    process.env['REKOGNITION_REGIAO'] = ' us-west-2 ';
    expect(regiaoRekognition()).toBe('us-west-2');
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

describe('rostoParaRecorte', () => {
  const f = (o: any = {}) => ({ Confidence: 99, BoundingBox: { Left: 0.4, Top: 0.3, Width: 0.2, Height: 0.25 }, Quality: { Brightness: 22 }, ...o });
  it('sem rosto confiável → null', () => {
    expect(rostoParaRecorte([])).toBeNull();
    expect(rostoParaRecorte(null)).toBeNull();
    expect(rostoParaRecorte([f({ Confidence: 50 })])).toBeNull();
  });
  it('dois rostos grandes → null', () => expect(rostoParaRecorte([f(), f({ BoundingBox: { Left: 0, Top: 0, Width: 0.2, Height: 0.2 } })])).toBeNull());
  it('um rosto → frações e brilho', () => expect(rostoParaRecorte([f()])).toEqual({ esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.25, brilho: 22 }));
  it('caixa saindo da imagem é cortada na borda', () => expect(rostoParaRecorte([f({ BoundingBox: { Left: -0.05, Top: 0.1, Width: 0.3, Height: 0.3 } })])).toMatchObject({ esq: 0, larg: 0.25 }));
  it('rosto pequeno (veredito ruim) ainda dá caixa', () => expect(rostoParaRecorte([f({ BoundingBox: { Left: 0.45, Top: 0.4, Width: 0.05, Height: 0.06 } })])).not.toBeNull());
  it('sem Quality → brilho null', () => expect(rostoParaRecorte([f({ Quality: undefined })])!.brilho).toBeNull());
  it('pega o maior rosto quando o outro é pequeno demais para contar', () => {
    const pequeno = f({ BoundingBox: { Left: 0.05, Top: 0.05, Width: 0.1, Height: 0.1 } });
    expect(rostoParaRecorte([pequeno, f()])).toMatchObject({ esq: 0.4, larg: 0.2 });
  });
});

describe('caixaDeFracao', () => {
  it('frações → pixels arredondados', () => {
    expect(caixaDeFracao({ esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.25, brilho: null }, 1000, 800)).toEqual({ x: 400, y: 240, largura: 200, altura: 200 });
  });
  it('mínimo de 1 px', () => {
    expect(caixaDeFracao({ esq: 0, topo: 0, larg: 0.0001, alt: 0.0001, brilho: null }, 100, 100)).toMatchObject({ largura: 1, altura: 1 });
  });
});
