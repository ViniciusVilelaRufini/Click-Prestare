import { FotoQualidadeService, TEXTO_MOTIVO_FOTO } from './foto-qualidade.service';

let sharp: any;
async function jpegReal(): Promise<Buffer> {
  sharp ??= ((m: any) => m.default ?? m)(await import('sharp'));
  return sharp({ create: { width: 200, height: 200, channels: 3, background: '#888' } }).jpeg().toBuffer();
}

function montar(opts: { cache?: any; bytes?: Buffer | null; detectar?: jest.Mock } = {}) {
  const tabela = {
    findUnique: jest.fn(async () => opts.cache ?? null),
    upsert: jest.fn(async () => ({})),
  };
  const prisma: any = { fotos_Avaliacao: tabela };
  const storage: any = { lerArquivoBytes: jest.fn(async () => (opts.bytes === undefined ? Buffer.from([0xff, 0xd8, 0xff, 1]) : opts.bytes)) };
  const svc = new FotoQualidadeService(prisma, storage);
  const detectar = opts.detectar ?? jest.fn(async () => []);
  svc.detector = { detectar };
  return { svc, tabela, storage, detectar };
}

describe('FotoQualidadeService', () => {
  it('foto vazia → sem_foto, sem ler nada', async () => {
    const { svc, storage } = montar();
    expect(await svc.avaliar('  ')).toEqual({ estado: 'sem_foto' });
    expect(await svc.avaliar(null)).toEqual({ estado: 'sem_foto' });
    expect(storage.lerArquivoBytes).not.toHaveBeenCalled();
  });

  it('cache acertado não chama o detector', async () => {
    const { svc, detectar } = montar({ cache: { ok: 0, motivo: 'de_lado' } });
    expect(await svc.avaliar('https://x/foto.jpg')).toMatchObject({ estado: 'ruim', motivo: 'de_lado' });
    expect(detectar).not.toHaveBeenCalled();
    const b = montar({ cache: { ok: 1, motivo: null } });
    expect(await b.svc.avaliar('k')).toMatchObject({ estado: 'boa' });
    expect(b.detectar).not.toHaveBeenCalled();
  });

  it('detector lança → nao_verificado e não grava cache', async () => {
    const { svc, tabela } = montar({ bytes: await jpegReal(), detectar: jest.fn(async () => { throw new Error('boom'); }) });
    const v = await svc.avaliar('k');
    expect(v.estado).toBe('nao_verificado');
    expect(tabela.upsert).not.toHaveBeenCalled();
  });

  it('veredito ruim grava cache com motivo (sem rosto)', async () => {
    const { svc, tabela, detectar } = montar({ bytes: await jpegReal() });
    expect(await svc.avaliar('k')).toMatchObject({ estado: 'ruim', motivo: 'sem_rosto' });
    expect(detectar).toHaveBeenCalledTimes(1);
    expect(tabela.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ ok: 0, motivo: 'sem_rosto' }) }));
  });

  it('foto boa grava cache ok=1', async () => {
    const face = { Confidence: 99, BoundingBox: { Left: 0.3, Top: 0.2, Width: 0.4, Height: 0.5 }, Pose: { Yaw: 0, Pitch: 0 }, Quality: { Brightness: 60, Sharpness: 40 } };
    const { svc, tabela } = montar({ bytes: await jpegReal(), detectar: jest.fn(async () => [face]) });
    expect(await svc.avaliar('k')).toMatchObject({ estado: 'boa' });
    expect(tabela.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ ok: 1, motivo: null }) }));
  });

  it('não-JPEG (PNG) é convertido antes do detector; data URL é lida sem storage', async () => {
    sharp ??= ((m: any) => m.default ?? m)(await import('sharp'));
    const png = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#fff' } }).png().toBuffer();
    const { svc, storage, detectar } = montar();
    await svc.avaliar('data:image/png;base64,' + png.toString('base64'));
    expect(storage.lerArquivoBytes).not.toHaveBeenCalled();
    const enviado: Buffer = detectar.mock.calls[0][0];
    expect(enviado[0]).toBe(0xff);
    expect(enviado[1]).toBe(0xd8);
  });

  it('arquivo ilegível → nao_verificado; texto do motivo existe', async () => {
    const { svc } = montar({ bytes: null });
    expect((await svc.avaliar('k')).estado).toBe('nao_verificado');
    expect(TEXTO_MOTIVO_FOTO.de_lado).toBe('o rosto está de lado');
  });
});
