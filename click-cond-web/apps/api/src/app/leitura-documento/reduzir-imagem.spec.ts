import sharp from 'sharp';
import { LADO_MAXIMO_IA, LIMITE_PIXELS_IA, reduzirParaIa } from './reduzir-imagem';

describe('reduzirParaIa', () => {
  it('lado maior até 2000 px, sem ampliar, sempre JPEG', async () => {
    const larga = await sharp({ create: { width: 4000, height: 1000, channels: 3, background: '#808080' } })
      .png()
      .toBuffer();
    const r = await reduzirParaIa(larga);
    const m = await sharp(r).metadata();
    expect(m).toMatchObject({ format: 'jpeg', width: LADO_MAXIMO_IA, height: 500 });

    const pequena = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#808080' } })
      .webp()
      .toBuffer();
    expect(await sharp(await reduzirParaIa(pequena)).metadata()).toMatchObject({ format: 'jpeg', width: 300, height: 200 });
  });

  it('gira pela orientação EXIF (foto de celular em pé)', async () => {
    const deitada = await sharp({ create: { width: 400, height: 100, channels: 3, background: '#808080' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const m = await sharp(await reduzirParaIa(deitada)).metadata();
    expect(m).toMatchObject({ width: 100, height: 400 });
    expect(m.orientation ?? 1).toBe(1);
  });

  it('png transparente vira fundo branco, não preto', async () => {
    const transparente = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    const { data } = await sharp(await reduzirParaIa(transparente)).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240);
  });

  it('bytes que não abrem como imagem: lança', async () => {
    await expect(reduzirParaIa(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).rejects.toThrow();
    await expect(reduzirParaIa(Buffer.alloc(0))).rejects.toThrow();
  });

  it('imagem acima do limite de pixels: lança (limitInputPixels 24 MP)', async () => {
    expect(LIMITE_PIXELS_IA).toBe(24_000_000);
    // 5000 x 5000 = 25 MP, PNG de cor única comprime a poucos KB.
    const enorme = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#808080' } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await expect(reduzirParaIa(enorme)).rejects.toThrow();
  });
});
