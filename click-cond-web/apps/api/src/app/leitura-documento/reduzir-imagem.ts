/**
 * Cópia reduzida da foto do documento só para a IA: a Converse aceita até 3,75 MB por imagem e a
 * entrada vai até 5 MB. Gira pela orientação EXIF, lado maior até 2000 px (sem ampliar) e JPEG q85.
 * Fica só em memória; nada é gravado.
 */
export const LADO_MAXIMO_IA = 2000;
export const QUALIDADE_JPEG_IA = 85;
/** Teto de pixels de entrada (mesmo da selfie do portão): barra bomba de descompressão. */
export const LIMITE_PIXELS_IA = 24_000_000;

type Sharp = typeof import('sharp');
let sharpCarregado: Sharp | null | undefined;

async function carregarSharp(): Promise<Sharp | null> {
  if (sharpCarregado !== undefined) return sharpCarregado;
  try {
    const mod: any = await import('sharp');
    sharpCarregado = (mod.default ?? mod) as Sharp;
  } catch {
    sharpCarregado = null;
  }
  return sharpCarregado;
}

/** JPEG reduzido; lança se a imagem não abrir (ou o sharp não estiver disponível). */
export async function reduzirParaIa(bytes: Buffer): Promise<Buffer> {
  const sharp = await carregarSharp();
  if (!sharp) throw new Error('sharp indisponível');
  if (!bytes?.length) throw new Error('imagem vazia');
  return sharp(bytes, { limitInputPixels: LIMITE_PIXELS_IA })
    .rotate()
    .resize({ width: LADO_MAXIMO_IA, height: LADO_MAXIMO_IA, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: QUALIDADE_JPEG_IA })
    .toBuffer();
}
