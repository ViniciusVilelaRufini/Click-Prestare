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
    update: jest.fn(async () => ({})),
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

  // Entrega A (17/12): a avaliação guarda a caixa do rosto; a origem `salvar` marca o recorte.
  const FACE_BOA = { Confidence: 99, BoundingBox: { Left: 0.3, Top: 0.2, Width: 0.4, Height: 0.5 }, Pose: { Yaw: 0, Pitch: 0 }, Quality: { Brightness: 60, Sharpness: 40 } };

  it('salvar com cache novo (caixa_lida 1): marca recortar sem chamar o detector', async () => {
    const { svc, tabela, detectar } = montar({ cache: { ok: 1, motivo: null, caixa_lida: 1, rosto_larg: 0.2 } });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'boa', doCache: true });
    expect(detectar).not.toHaveBeenCalled();
    expect(tabela.update).toHaveBeenCalledWith({ where: { hash: expect.any(String) }, data: { recortar: 1 } });
    expect(tabela.upsert).not.toHaveBeenCalled();
  });

  it('salvar com cache novo ruim: devolve o motivo do cache e marca recortar', async () => {
    const { svc, tabela, detectar } = montar({ cache: { ok: 0, motivo: 'escuro', caixa_lida: 1, rosto_larg: 0.2 } });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'ruim', motivo: 'escuro', doCache: true });
    expect(detectar).not.toHaveBeenCalled();
    expect(tabela.update).toHaveBeenCalledWith({ where: { hash: expect.any(String) }, data: { recortar: 1 } });
  });

  it('salvar com cache novo: falha ao marcar não muda o veredito', async () => {
    const { svc, tabela } = montar({ cache: { ok: 1, motivo: null, caixa_lida: 1, rosto_larg: 0.2 } });
    tabela.update.mockRejectedValueOnce(new Error('banco'));
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'boa', doCache: true });
  });

  it('salvar com cache antigo (sem caixa_lida): chama o detector e grava caixa + recortar', async () => {
    const { svc, tabela, detectar } = montar({ cache: { ok: 1, motivo: null }, bytes: await jpegReal(), detectar: jest.fn(async () => [FACE_BOA]) });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'boa', doCache: false });
    expect(detectar).toHaveBeenCalledTimes(1);
    expect(tabela.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ caixa_lida: 1, recortar: 1, rosto_esq: 0.3, rosto_topo: 0.2, rosto_larg: 0.4, rosto_alt: 0.5, brilho: 60 }),
        update: expect.objectContaining({ caixa_lida: 1, recortar: 1, rosto_esq: 0.3, rosto_larg: 0.4, brilho: 60 }),
      }),
    );
  });

  it('salvar com cache antigo de caixa_lida 0: também é miss', async () => {
    const { svc, detectar } = montar({ cache: { ok: 0, motivo: 'de_lado', caixa_lida: 0 }, bytes: await jpegReal(), detectar: jest.fn(async () => [FACE_BOA]) });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'boa', doCache: false });
    expect(detectar).toHaveBeenCalledTimes(1);
  });

  describe('salvar com linha antiga no cache e sem como chamar o Rekognition: vale o veredito do cache', () => {
    const tetoEstourado = (svc: any) => {
      svc.estado = { incrementarSeAbaixo: jest.fn(async () => false), decrementar: jest.fn(), somar: jest.fn(async () => 0), listarPorPrefixo: jest.fn() };
    };

    it('teto estourado → veredito do cache (doCache), não nao_verificado', async () => {
      const { svc, detectar, tabela } = montar({ cache: { ok: 0, motivo: 'de_lado', caixa_lida: 0 }, bytes: await jpegReal() });
      tetoEstourado(svc);
      expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'ruim', motivo: 'de_lado', doCache: true });
      expect(detectar).not.toHaveBeenCalled();
      expect(tabela.upsert).not.toHaveBeenCalled();
    });

    it('Rekognition falhando → veredito do cache (doCache)', async () => {
      const { svc } = montar({ cache: { ok: 1, motivo: null }, bytes: await jpegReal(), detectar: jest.fn(async () => { throw new Error('boom'); }) });
      expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'boa', doCache: true });
    });

    it('sem linha no cache, teto estourado → continua nao_verificado', async () => {
      const { svc } = montar({ bytes: await jpegReal() });
      tetoEstourado(svc);
      expect((await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).estado).toBe('nao_verificado');
    });
  });

  it('varredura grava a caixa mas nunca recortar', async () => {
    const { svc, tabela } = montar({ bytes: await jpegReal(), detectar: jest.fn(async () => [FACE_BOA]) });
    await svc.avaliar('k', { origem: 'varredura', idCondominio: 3 });
    const arg: any = (tabela.upsert.mock.calls[0] as any[])[0];
    expect(arg.create).toMatchObject({ caixa_lida: 1, rosto_esq: 0.3, rosto_larg: 0.4, brilho: 60 });
    expect(arg.create.recortar ?? 0).toBe(0);
    expect('recortar' in arg.update).toBe(false);
    expect(arg.update).toMatchObject({ caixa_lida: 1, rosto_esq: 0.3 });
    expect(tabela.update).not.toHaveBeenCalled();
  });

  it.each(['ficha', 'na_hora'] as const)('%s grava a caixa sem recortar', async (origem) => {
    const { svc, tabela } = montar({ bytes: await jpegReal(), detectar: jest.fn(async () => [FACE_BOA]) });
    await svc.avaliar('k', { origem, idCondominio: 3 });
    const arg: any = (tabela.upsert.mock.calls[0] as any[])[0];
    expect(arg.create.recortar ?? 0).toBe(0);
    expect('recortar' in arg.update).toBe(false);
  });

  it('ficha com cache antigo continua usando o cache (sem detector)', async () => {
    const { svc, detectar, tabela } = montar({ cache: { ok: 1, motivo: null } });
    expect(await svc.avaliar('k', { origem: 'ficha' })).toMatchObject({ estado: 'boa', doCache: true });
    expect(detectar).not.toHaveBeenCalled();
    expect(tabela.update).not.toHaveBeenCalled();
    expect(tabela.upsert).not.toHaveBeenCalled();
  });

  it('foto ruim com um rosto (rosto_pequeno) também guarda a caixa', async () => {
    const pequeno = { ...FACE_BOA, BoundingBox: { Left: 0.45, Top: 0.4, Width: 0.05, Height: 0.06 }, Quality: { Brightness: 25, Sharpness: 40 } };
    const { svc, tabela } = montar({ bytes: await jpegReal(), detectar: jest.fn(async () => [pequeno]) });
    expect(await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 })).toMatchObject({ estado: 'ruim', motivo: 'rosto_pequeno' });
    expect(tabela.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ ok: 0, motivo: 'rosto_pequeno', caixa_lida: 1, rosto_esq: 0.45, rosto_larg: 0.05, brilho: 25 }) }),
    );
  });

  it('sem rosto → caixa_lida 1 e rosto_* null', async () => {
    const { svc, tabela } = montar({ bytes: await jpegReal() });
    await svc.avaliar('k', { origem: 'salvar', idCondominio: 7 });
    expect(tabela.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ ok: 0, motivo: 'sem_rosto', caixa_lida: 1, recortar: 1, rosto_esq: null, rosto_topo: null, rosto_larg: null, rosto_alt: null, brilho: null }),
      }),
    );
  });

  describe('recorteDoCache', () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 9, 9]);
    const linha = { ok: 1, motivo: null, caixa_lida: 1, recortar: 1, rosto_esq: 0.3, rosto_topo: 0.2, rosto_larg: 0.4, rosto_alt: 0.5, brilho: 60 };

    it('recortar 1 + caixa → RostoParaRecorte, pelo sha256 dos bytes; detector nunca chamado', async () => {
      const { svc, tabela, detectar } = montar({ cache: linha });
      expect(await svc.recorteDoCache(bytes)).toEqual({ esq: 0.3, topo: 0.2, larg: 0.4, alt: 0.5, brilho: 60 });
      const { createHash } = await import('crypto');
      expect(tabela.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { hash: createHash('sha256').update(bytes).digest('hex') } }));
      expect(detectar).not.toHaveBeenCalled();
    });

    it('brilho nulo continua valendo (só não clareia)', async () => {
      const { svc } = montar({ cache: { ...linha, brilho: null } });
      expect(await svc.recorteDoCache(bytes)).toMatchObject({ brilho: null, larg: 0.4 });
    });

    it.each([
      ['recortar 0', { ...linha, recortar: 0 }],
      ['caixa_lida 0', { ...linha, caixa_lida: 0 }],
      ['caixa nula', { ...linha, rosto_esq: null, rosto_topo: null, rosto_larg: null, rosto_alt: null }],
      ['sem linha', null],
    ])('%s → null', async (_n, cache) => {
      const { svc, detectar } = montar({ cache });
      expect(await svc.recorteDoCache(bytes)).toBeNull();
      expect(detectar).not.toHaveBeenCalled();
    });

    it('findUnique lançando ou bytes vazios → null, sem lançar', async () => {
      const { svc, tabela, detectar } = montar();
      tabela.findUnique.mockRejectedValueOnce(new Error('banco'));
      await expect(svc.recorteDoCache(bytes)).resolves.toBeNull();
      await expect(svc.recorteDoCache(Buffer.alloc(0))).resolves.toBeNull();
      await expect(svc.recorteDoCache(null as any)).resolves.toBeNull();
      expect(detectar).not.toHaveBeenCalled();
    });
  });
});
