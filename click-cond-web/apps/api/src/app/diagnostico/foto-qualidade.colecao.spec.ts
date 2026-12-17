import { Logger } from '@nestjs/common';
import { FotoQualidadeService, TETOS_REKOGNITION } from './foto-qualidade.service';

// 17/12 às 02:30 em Brasília = 05:30 UTC (o dia da chave é o de Brasília).
const AGORA = new Date('2026-12-17T05:30:00.000Z');
const DIA = '2026-12-17';
const CHAVE_COLECAO = `rekognition:teto:${DIA}:colecao`;
const CHAVE_GLOBAL = `rekognition:teto:${DIA}`;

/** Estado compartilhado falso: contadores em memória, com tetos conferidos como o real. */
function estadoFalso(iniciais: Record<string, number> = {}) {
  const valores = new Map<string, number>(Object.entries(iniciais));
  return {
    valores,
    incrementarSeAbaixo: jest.fn(async (chave: string, limite: number) => {
      const usado = valores.get(chave) ?? 0;
      if (usado >= limite) return false;
      valores.set(chave, usado + 1);
      return true;
    }),
    decrementar: jest.fn(async (chave: string) => {
      const usado = valores.get(chave) ?? 0;
      if (usado > 0) valores.set(chave, usado - 1);
    }),
    somar: jest.fn(async (chave: string, delta: number) => {
      const total = (valores.get(chave) ?? 0) + delta;
      valores.set(chave, total);
      return total;
    }),
    obter: jest.fn(async (chave: string) =>
      valores.has(chave) ? { valor: valores.get(chave), expiraEm: new Date(AGORA.getTime() + 1e9), consumidoEm: null } : null,
    ),
    listarPorPrefixo: jest.fn(async (prefixo: string) =>
      [...valores.entries()]
        .filter(([k]) => k.startsWith(prefixo))
        .map(([chave, valor]) => ({ chave, valor, expiraEm: new Date(AGORA.getTime() + 1e9), consumidoEm: null })),
    ),
  };
}

function montar(estado = estadoFalso(), storage: any = { lerArquivoBytes: jest.fn(async () => null) }) {
  const prisma: any = { fotos_Avaliacao: { findUnique: jest.fn(), upsert: jest.fn() } };
  const svc = new FotoQualidadeService(prisma, storage);
  (svc as any).estado = estado;
  return { svc, estado, storage };
}

let sharp: any;
async function carregarSharp() {
  sharp ??= ((m: any) => m.default ?? m)(await import('sharp'));
  return sharp;
}

describe('FotoQualidadeService: coleção de rostos (Entrega C)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => {
    jest.useRealTimers();
    delete process.env['REKOGNITION_TETO_COLECAO'];
    delete process.env['REKOGNITION_TETO_DIA'];
  });

  it('teto colecao: padrão 1000 e lido do env', () => {
    expect(TETOS_REKOGNITION.colecaoDia).toBe(1000);
    process.env['REKOGNITION_TETO_COLECAO'] = '7';
    expect(TETOS_REKOGNITION.colecaoDia).toBe(7);
    process.env['REKOGNITION_TETO_COLECAO'] = 'lixo';
    expect(TETOS_REKOGNITION.colecaoDia).toBe(1000);
  });

  it('reservarColecao(2): reserva 2 no teto colecao e 2 no global; sem espaço para a 2ª → devolve a 1ª e responde false', async () => {
    const { svc, estado } = montar();
    await expect(svc.reservarColecao(2)).resolves.toBe(true);
    expect(estado.valores.get(CHAVE_COLECAO)).toBe(2);
    expect(estado.valores.get(CHAVE_GLOBAL)).toBe(2);

    // Teto colecao com espaço para 1 só.
    process.env['REKOGNITION_TETO_COLECAO'] = '3';
    await expect(svc.reservarColecao(2)).resolves.toBe(false);
    expect(estado.valores.get(CHAVE_COLECAO)).toBe(2);
    expect(estado.valores.get(CHAVE_GLOBAL)).toBe(2);

    // Global com espaço para 1 só: a 1ª reserva (nos dois tetos) é devolvida, e a do colecao da 2ª também.
    delete process.env['REKOGNITION_TETO_COLECAO'];
    process.env['REKOGNITION_TETO_DIA'] = '3';
    await expect(svc.reservarColecao(2)).resolves.toBe(false);
    expect(estado.valores.get(CHAVE_COLECAO)).toBe(2);
    expect(estado.valores.get(CHAVE_GLOBAL)).toBe(2);
  });

  it('REKOGNITION_TETO_COLECAO=0 → reservarColecao(1) false sem tocar o teto global', async () => {
    process.env['REKOGNITION_TETO_COLECAO'] = '0';
    const { svc, estado } = montar();
    await expect(svc.reservarColecao(1)).resolves.toBe(false);
    const chaves = estado.incrementarSeAbaixo.mock.calls.map((c) => c[0]);
    expect(chaves).not.toContain(CHAVE_GLOBAL);
    expect(estado.valores.get(CHAVE_GLOBAL) ?? 0).toBe(0);
  });

  it('reservarColecao: estado que falha → false (nunca lança)', async () => {
    const estado = estadoFalso();
    estado.incrementarSeAbaixo.mockRejectedValueOnce(new Error('banco fora'));
    const { svc } = montar(estado);
    await expect(svc.reservarColecao(1)).resolves.toBe(false);
  });

  it('contarUso("buscar", 1) soma em rekognition:uso:<dia>:buscar; falha ao somar não lança', async () => {
    const { svc, estado } = montar();
    await svc.contarUso('buscar', 1);
    await svc.contarUso('indexar', 2);
    expect(estado.valores.get(`rekognition:uso:${DIA}:buscar`)).toBe(1);
    expect(estado.valores.get(`rekognition:uso:${DIA}:indexar`)).toBe(2);
    estado.somar.mockRejectedValueOnce(new Error('banco fora'));
    await expect(svc.contarUso('comparar', 1)).resolves.toBeUndefined();
  });

  it('usoPorDia inclui indexar, buscar e comparar; origem desconhecida continua fora', async () => {
    const estado = estadoFalso({
      [`rekognition:uso:${DIA}:indexar`]: 3,
      [`rekognition:uso:${DIA}:buscar`]: 4,
      [`rekognition:uso:${DIA}:comparar`]: 5,
      [`rekognition:uso:${DIA}:varredura`]: 6,
      [`rekognition:uso:${DIA}:salvar`]: 7,
      [`rekognition:uso:${DIA}:outra`]: 8,
    });
    const { svc } = montar(estado);
    const uso = await svc.usoPorDia(7);
    expect(uso).toEqual([
      { dia: DIA, origem: 'buscar', imagens: 4 },
      { dia: DIA, origem: 'comparar', imagens: 5 },
      { dia: DIA, origem: 'indexar', imagens: 3 },
      { dia: DIA, origem: 'salvar', imagens: 7 },
      { dia: DIA, origem: 'varredura', imagens: 6 },
    ]);
  });

  it('lerJpeg: data URL PNG vira JPEG; URL que o storage não abre → null', async () => {
    jest.useRealTimers();
    const s = await carregarSharp();
    const png: Buffer = await s({ create: { width: 20, height: 20, channels: 3, background: '#888' } }).png().toBuffer();
    const { svc, storage } = montar();
    const jpeg = await svc.lerJpeg(`data:image/png;base64,${png.toString('base64')}`);
    expect(jpeg).not.toBeNull();
    expect([...jpeg!.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

    await expect(svc.lerJpeg('https://bucket/foto.jpg')).resolves.toBeNull();
    expect(storage.lerArquivoBytes).toHaveBeenCalledWith('https://bucket/foto.jpg', expect.any(Number));
    await expect(svc.lerJpeg('')).resolves.toBeNull();
    // Bytes que não são imagem: o sharp falha e vira null, sem lançar.
    await expect(svc.lerJpeg(`data:image/png;base64,${Buffer.from('lixo').toString('base64')}`)).resolves.toBeNull();
    // Storage que lança também vira null.
    const quebrado = montar(estadoFalso(), { lerArquivoBytes: jest.fn(async () => Promise.reject(new Error('x'))) });
    await expect(quebrado.svc.lerJpeg('https://bucket/f.jpg')).resolves.toBeNull();
  });
  it('m3: temTetoColecao(2) só lê os contadores (colecao e global): cabe → true; não cabe → false; nada é reservado', async () => {
    const { svc, estado } = montar(estadoFalso({ [CHAVE_COLECAO]: 998, [CHAVE_GLOBAL]: 10 }));
    await expect(svc.temTetoColecao(2)).resolves.toBe(true);
    await expect(svc.temTetoColecao(3)).resolves.toBe(false);
    estado.valores.set(CHAVE_COLECAO, 0);
    estado.valores.set(CHAVE_GLOBAL, 2999);
    await expect(svc.temTetoColecao(1)).resolves.toBe(true);
    await expect(svc.temTetoColecao(2)).resolves.toBe(false);
    // Sem contador ainda (primeira do dia) → cabe.
    await expect(montar().svc.temTetoColecao(2)).resolves.toBe(true);
    expect(estado.incrementarSeAbaixo).not.toHaveBeenCalled();
    expect(estado.valores.get(CHAVE_COLECAO)).toBe(0);
    expect(estado.valores.get(CHAVE_GLOBAL)).toBe(2999);
  });

  it('m3: temTetoColecao com o estado falhando → true (quem decide é a reserva) e nunca lança', async () => {
    const estado = estadoFalso();
    estado.obter.mockRejectedValue(new Error('banco caiu'));
    await expect(montar(estado).svc.temTetoColecao(2)).resolves.toBe(true);
  });
});
