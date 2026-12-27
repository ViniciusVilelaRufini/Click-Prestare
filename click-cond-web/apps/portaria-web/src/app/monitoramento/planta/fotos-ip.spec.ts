import { FotosIp } from './fotos-ip';

describe('FotosIp', () => {
  let resposta: (id: number) => Promise<unknown>;
  let abertas = 0;
  let pico = 0;
  let f: FotosIp;
  beforeEach(() => {
    jest.useFakeTimers();
    [abertas, pico] = [0, 0];
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    (global as any).createImageBitmap = async () => ({ width: 1280, height: 960, close: () => undefined });
    (global as any).fetch = jest.fn(async (url: string) => {
      pico = Math.max(pico, ++abertas);
      await new Promise((r) => setTimeout(r, 100));
      abertas--;
      return resposta(Number(url.split('=')[1]));
    });
    f = new FotosIp();
  });
  afterEach(() => {
    f.parar();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const lista = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, nome: `C${i + 1}` }));
  const estados = () => f.cameras().map((c) => c.estado);

  it('reveza as câmeras sem abrir conexões demais, e todas aparecem', async () => {
    resposta = async () => ({ ok: true, blob: async () => ({}) });
    f.atualizar(lista(10));
    await jest.advanceTimersByTimeAsync(1_000);
    expect(new Set(estados())).toEqual(new Set(['ao_vivo']));
    expect(pico).toBeLessThanOrEqual(4);
    expect(f.cameras()[0].canvas.height).toBe(960);
  });

  it('câmera com defeito não segura as outras; sem agente, explica onde ver', async () => {
    resposta = async (id) => (id === 1 ? { ok: false, status: 502 } : { ok: true, blob: async () => ({}) });
    f.atualizar(lista(2));
    await jest.advanceTimersByTimeAsync(1_000);
    expect(estados()).toEqual(['sem_sinal', 'ao_vivo']);
    resposta = () => Promise.reject(new TypeError('Failed to fetch'));
    await jest.advanceTimersByTimeAsync(6_000);
    expect(estados()).toEqual(['desligada', 'desligada']);
    expect(f.cameras()[0].motivo).toContain('computador da portaria');
  });

  it('para de pedir quando a tela fecha ou não há câmera', async () => {
    resposta = async () => ({ ok: true, blob: async () => ({}) });
    f.atualizar(lista(2));
    await jest.advanceTimersByTimeAsync(500);
    f.atualizar([]);
    await jest.advanceTimersByTimeAsync(200);
    const n = (global.fetch as jest.Mock).mock.calls.length;
    await jest.advanceTimersByTimeAsync(3_000);
    expect((global.fetch as jest.Mock).mock.calls.length).toBe(n);
  });
});
