import sharp from 'sharp';
import { LIMITE_FOTO_TERMINAL, LIMITE_RECORTE_TERMINAL, RECORTE_MIN_PX, RECORTE_PULA_SE_COBRE, normalizarFotoParaTerminal } from './foto-terminal.util';

/**
 * Faciais Intelbras/Dahua recusam com "Bad Request" foto acima de ~600x1200
 * ou ~100 KB. A foto real que falhou em produção era JPEG 900x1600 / 121 KB,
 * e nada no caminho (portaria-web, API, agente) reduzia a imagem: todo
 * cadastro com foto de câmera ficava pendente para sempre.
 */
async function jpegComRuido(largura: number, altura: number): Promise<Buffer> {
  const pixels = Buffer.alloc(largura * altura * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 2654435761) >>> 24;
  return sharp(pixels, { raw: { width: largura, height: altura, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

describe('normalizarFotoParaTerminal', () => {
  it('reduz foto grande de câmera (900x1600) para caber no terminal', async () => {
    const original = await jpegComRuido(900, 1600);
    expect(original.length).toBeGreaterThan(LIMITE_FOTO_TERMINAL.bytes);

    const saida = Buffer.from(await normalizarFotoParaTerminal(original.toString('base64')), 'base64');
    const meta = await sharp(saida).metadata();

    expect(meta.format).toBe('jpeg');
    expect(meta.width!).toBeLessThanOrEqual(LIMITE_FOTO_TERMINAL.largura);
    expect(meta.height!).toBeLessThanOrEqual(LIMITE_FOTO_TERMINAL.altura);
    expect(saida.length).toBeLessThanOrEqual(LIMITE_FOTO_TERMINAL.bytes);
    // Mantém a proporção (rosto não pode sair esticado).
    expect(Math.abs(meta.width! / meta.height! - 900 / 1600)).toBeLessThan(0.01);
  });

  it('converte PNG para JPEG', async () => {
    const png = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#888' } }).png().toBuffer();
    const saida = Buffer.from(await normalizarFotoParaTerminal(png.toString('base64')), 'base64');
    expect((await sharp(saida).metadata()).format).toBe('jpeg');
  });

  it('foto que já cabe no terminal segue intacta', async () => {
    const pequena = (await sharp({ create: { width: 400, height: 600, channels: 3, background: '#777' } }).jpeg().toBuffer()).toString('base64');
    await expect(normalizarFotoParaTerminal(pequena)).resolves.toBe(pequena);
  });

  it('conteúdo que não é imagem volta sem alteração (não derruba a sincronização)', async () => {
    await expect(normalizarFotoParaTerminal('nao-e-imagem')).resolves.toBe('nao-e-imagem');
  });
});

describe('normalizarFotoParaTerminal com a caixa do rosto (Entrega A)', () => {
  const media = async (b: Buffer) => {
    const st = await sharp(b).stats();
    return (st.channels[0].mean + st.channels[1].mean + st.channels[2].mean) / 3;
  };
  const b64 = (b: Buffer) => b.toString('base64');
  const deB64 = (s: string) => Buffer.from(s, 'base64');

  it('constantes: limite do recorte 600x800 e pula se cobre 90%', () => {
    expect(LIMITE_RECORTE_TERMINAL).toEqual({ largura: 600, altura: 800 });
    expect(RECORTE_PULA_SE_COBRE).toBe(0.9);
  });

  it('sem rosto (undefined ou null): igual ao de hoje', async () => {
    const pequena = b64(await sharp({ create: { width: 400, height: 600, channels: 3, background: '#777' } }).jpeg().toBuffer());
    await expect(normalizarFotoParaTerminal(pequena, null)).resolves.toBe(pequena);
    await expect(normalizarFotoParaTerminal(pequena, undefined)).resolves.toBe(pequena);
  });

  it('com rosto: recorta e cabe em 600x800 e 95 KB', async () => {
    const original = await jpegComRuido(1200, 1600);
    const rosto = { esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.2, brilho: 60 };
    const saida = await normalizarFotoParaTerminal(b64(original), rosto);
    const meta = await sharp(deB64(saida)).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBeLessThanOrEqual(600);
    expect(meta.height).toBeLessThanOrEqual(800);
    expect(meta.width! / meta.height!).toBeCloseTo(528 / 832, 1);
    expect(deB64(saida).length).toBeLessThanOrEqual(95 * 1024);
  });

  it('EXIF orientação 6: a caixa vale na imagem endireitada', async () => {
    // Endireitada 1200x1600: só o quadrante de cima à DIREITA é branco (assimétrico: girar errado cai no preto).
    const w = 1200;
    const h = 1600;
    const raw = Buffer.alloc(w * h * 3, 0);
    for (let y = 0; y < h / 2; y++) raw.fill(255, (y * w + w / 2) * 3, (y * w + w) * 3);
    const endireitada = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    // Bruta 1600x1200 com orientação 6 (o visor gira 90° no sentido horário).
    const bruta = await sharp(endireitada).rotate(270).jpeg({ quality: 90 }).withMetadata({ orientation: 6 }).toBuffer();
    const mb = await sharp(bruta).metadata();
    expect([mb.width, mb.height, mb.orientation]).toEqual([1600, 1200, 6]);
    // Conferência da montagem: endireitada pelo sharp, o alto à direita é branco e o alto à esquerda, preto.
    const conf = await sharp(bruta).rotate().extract({ left: 700, top: 0, width: 400, height: 100 }).toBuffer();
    expect(await media(conf)).toBeGreaterThan(200);
    const confEsq = await sharp(bruta).rotate().extract({ left: 0, top: 0, width: 400, height: 100 }).toBuffer();
    expect(await media(confEsq)).toBeLessThan(50);

    // Rosto fora do centro, no quadrante branco: recorte 396x499 em (612, 25) — todo dentro do branco.
    const rosto = { esq: 0.6, topo: 0.1, larg: 0.15, alt: 0.12, brilho: 60 };
    const saida = deB64(await normalizarFotoParaTerminal(b64(bruta), rosto));
    const meta = await sharp(saida).metadata();
    expect(meta.height!).toBeGreaterThan(meta.width!); // retrato
    expect(await media(saida)).toBeGreaterThan(200); // pegou o quadrante de cima à direita, branco
  });

  it('imagem grande, recorte pulado (cobre ≥ 90 %) e fator 1 → redimensionamento antigo até 600x1200', async () => {
    const original = await jpegComRuido(900, 1600);
    const rosto = { esq: 0.02, topo: 0.02, larg: 0.45, alt: 0.4, brilho: 60 };
    const saida = await normalizarFotoParaTerminal(b64(original), rosto);
    expect(saida).toBe(await normalizarFotoParaTerminal(b64(original)));
    const meta = await sharp(deB64(saida)).metadata();
    expect(meta.height!).toBeGreaterThan(LIMITE_RECORTE_TERMINAL.altura); // não é o teto 600x800 do recorte
    expect(meta.height!).toBeLessThanOrEqual(LIMITE_FOTO_TERMINAL.altura);
  });

  it('piso do recorte: RECORTE_MIN_PX é 240x300', () => {
    expect(RECORTE_MIN_PX).toEqual({ largura: 240, altura: 300 });
  });

  it('foto de 1080 px com rosto de 6 %: recorte abaixo do piso é pulado (foto inteira)', async () => {
    const original = await jpegComRuido(1080, 1440);
    const rosto = { esq: 0.47, topo: 0.3, larg: 0.06, alt: 0.045, brilho: 60 };
    await expect(normalizarFotoParaTerminal(b64(original), rosto)).resolves.toBe(await normalizarFotoParaTerminal(b64(original)));
  });

  it('rosto de 6 % numa foto escura: sem recorte, mas clareada (foto inteira)', async () => {
    const escura = await sharp({ create: { width: 1080, height: 1440, channels: 3, background: { r: 48, g: 48, b: 48 } } }).jpeg({ quality: 95 }).toBuffer();
    const rosto = { esq: 0.47, topo: 0.3, larg: 0.06, alt: 0.045, brilho: 20 };
    const saida = deB64(await normalizarFotoParaTerminal(b64(escura), rosto));
    const meta = await sharp(saida).metadata();
    expect(meta.width! / meta.height!).toBeCloseTo(1080 / 1440, 2); // proporção da foto inteira
    expect(await media(saida)).toBeGreaterThan((await media(escura)) * 1.2);
  });

  it('foto do interfone (rosto já ocupa o quadro) que cabe volta intacta', async () => {
    const jpeg = await sharp({ create: { width: 500, height: 600, channels: 3, background: '#7a6e64' } }).jpeg().toBuffer();
    expect(jpeg.length).toBeLessThanOrEqual(95 * 1024);
    const rosto = { esq: 0.27, topo: 0.25, larg: 0.46, alt: 0.4, brilho: 60 };
    await expect(normalizarFotoParaTerminal(b64(jpeg), rosto)).resolves.toBe(b64(jpeg));
  });

  it('foto escura: clareia (média sobe), sem passar dos limites', async () => {
    const escura = await sharp({ create: { width: 1000, height: 1400, channels: 3, background: { r: 48, g: 48, b: 48 } } }).jpeg({ quality: 95 }).toBuffer();
    const rosto = { esq: 0.35, topo: 0.25, larg: 0.3, alt: 0.25, brilho: 20 };
    const saida = deB64(await normalizarFotoParaTerminal(b64(escura), rosto));
    const meta = await sharp(saida).metadata();
    expect(meta.width).toBeLessThanOrEqual(600);
    expect(meta.height).toBeLessThanOrEqual(800);
    expect(saida.length).toBeLessThanOrEqual(95 * 1024);
    expect(await media(saida)).toBeGreaterThan((await media(escura)) * 1.2);
  });

  it('foto escura que o recorte cobre inteira: ainda clareia (sem extract)', async () => {
    const escura = await sharp({ create: { width: 500, height: 600, channels: 3, background: { r: 48, g: 48, b: 48 } } }).jpeg({ quality: 95 }).toBuffer();
    const rosto = { esq: 0.27, topo: 0.25, larg: 0.46, alt: 0.4, brilho: 20 };
    const saida = deB64(await normalizarFotoParaTerminal(b64(escura), rosto));
    const meta = await sharp(saida).metadata();
    expect([meta.width, meta.height]).toEqual([500, 600]);
    expect(await media(saida)).toBeGreaterThan((await media(escura)) * 1.2);
  });

  it('rosto inválido (NaN, larg 0) ou imagem que o sharp não abre → como hoje, nunca lança', async () => {
    const original = await jpegComRuido(900, 1600);
    const hoje = await normalizarFotoParaTerminal(b64(original));
    await expect(normalizarFotoParaTerminal(b64(original), { esq: NaN, topo: 0.3, larg: 0.2, alt: 0.2, brilho: 60 })).resolves.toBe(hoje);
    await expect(normalizarFotoParaTerminal(b64(original), { esq: 0.4, topo: 0.3, larg: 0, alt: 0.2, brilho: 60 })).resolves.toBe(hoje);
    const rosto = { esq: 0.4, topo: 0.3, larg: 0.2, alt: 0.2, brilho: 20 };
    await expect(normalizarFotoParaTerminal('nao-e-imagem', rosto)).resolves.toBe('nao-e-imagem');
  });
});

describe('FacialService.fetchPhotoAsBase64 — toda foto enviada ao terminal passa pela normalização', () => {
  it('data URL de foto grande sai reduzida', async () => {
    const { FacialService } = await import('./facial.service');
    const grande = await jpegComRuido(900, 1600);
    const svc = Object.create(FacialService.prototype);
    const saida = Buffer.from(await svc.fetchPhotoAsBase64(`data:image/jpeg;base64,${grande.toString('base64')}`), 'base64');
    const meta = await sharp(saida).metadata();
    expect(meta.width!).toBeLessThanOrEqual(LIMITE_FOTO_TERMINAL.largura);
    expect(saida.length).toBeLessThanOrEqual(LIMITE_FOTO_TERMINAL.bytes);
  });
});

describe('pacote de deploy (Elastic Beanstalk)', () => {
  it('instala o sharp na mesma versão do projeto — sem ele a foto vai sem reduzir', () => {
    const { readFileSync } = require('node:fs');
    const { join } = require('node:path');
    const raiz = join(__dirname, '..', '..', '..', '..', '..');
    const versao = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')).dependencies.sharp;
    const bundle = readFileSync(join(raiz, 'scripts', 'migration', 'bundle-eb.mjs'), 'utf8');
    expect(versao).toBeTruthy();
    expect(bundle).toContain(`"sharp": "${versao}"`);
  });
});
