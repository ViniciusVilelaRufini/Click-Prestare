import { FonteFacial, SEM_QUADRO_MS } from './fonte-facial';

const canvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage: jest.fn(), setTransform: jest.fn() }) }) as unknown as HTMLCanvasElement;
const QUADRO = Uint8Array.from(Buffer.from('--x\r\nContent-Length: 3\r\n\r\nabc\r\n', 'latin1'));

/** Resposta do agente: entrega os pedaços e depois fica aberta até abortar. */
const respostaAberta = (sinal: AbortSignal, ...pedacos: Uint8Array[]) => ({
  ok: true,
  status: 200,
  body: {
    getReader: () => ({
      read: () =>
        pedacos.length
          ? Promise.resolve({ done: false, value: pedacos.shift() })
          : new Promise((_, rejeitar) => sinal.addEventListener('abort', () => rejeitar(new Error('abortado')))),
    }),
  },
});

describe('FonteFacial', () => {
  const originais = { fetch: globalThis.fetch, bitmap: (globalThis as any).createImageBitmap };
  let sinais: AbortSignal[];

  beforeEach(() => {
    jest.useFakeTimers();
    sinais = [];
    (globalThis as any).createImageBitmap = jest.fn(async () => ({ width: 640, height: 360, close: jest.fn() }));
  });
  afterEach(() => {
    jest.useRealTimers();
    globalThis.fetch = originais.fetch;
    (globalThis as any).createImageBitmap = originais.bitmap;
  });

  const comAgente = (...pedacos: Uint8Array[]) => {
    globalThis.fetch = jest.fn(async (_u: any, o: any) => {
      sinais.push(o.signal);
      return respostaAberta(o.signal, ...pedacos);
    }) as any;
  };

  it('fica ao vivo com o primeiro quadro e fecha a conexão ao parar', async () => {
    comAgente(QUADRO);
    const f = new FonteFacial(jest.fn());
    f.iniciar(canvas());
    await jest.advanceTimersByTimeAsync(10);
    expect([f.estado(), f.via()]).toEqual(['ao_vivo', 'local']);
    f.parar();
    expect(sinais[0].aborted).toBe(true);
    expect(f.estado()).toBe('desligada');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('imagem congelada vira "sem sinal" e tenta de novo', async () => {
    comAgente(QUADRO);
    const f = new FonteFacial(jest.fn());
    f.iniciar(canvas());
    await jest.advanceTimersByTimeAsync(SEM_QUADRO_MS + 100);
    expect(f.estado()).toBe('sem_sinal');
    await jest.advanceTimersByTimeAsync(5_000);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    f.parar();
  });

  it('agente sem terminal (503): explica e não vai para a nuvem', async () => {
    globalThis.fetch = jest.fn(async () => ({ ok: false, status: 503, body: null })) as any;
    const nuvem = jest.fn();
    const f = new FonteFacial(nuvem);
    f.iniciar(canvas());
    await jest.advanceTimersByTimeAsync(10);
    expect(f.motivo()).toContain('não encontrou um terminal facial');
    expect(nuvem).not.toHaveBeenCalled();
    f.parar();
  });

  it('sem agente neste computador: usa a nuvem', async () => {
    globalThis.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); }) as any;
    const f = new FonteFacial(async () => new Blob(['x']));
    f.iniciar(canvas());
    await jest.advanceTimersByTimeAsync(10);
    expect([f.estado(), f.via()]).toEqual(['ao_vivo', 'nuvem']);
    f.parar();
  });
});
