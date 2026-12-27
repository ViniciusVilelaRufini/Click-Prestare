import { FonteWebcam } from './fonte-webcam';

const video = () => ({ play: async () => undefined, videoWidth: 640, videoHeight: 480, srcObject: null }) as unknown as HTMLVideoElement;

describe('FonteWebcam', () => {
  const trilha = { stop: jest.fn(), addEventListener: jest.fn(), getSettings: () => ({ deviceId: 'cam1' }) };
  const fluxo = { getTracks: () => [trilha], getVideoTracks: () => [trilha] };
  const getUserMedia = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia, enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'cam1', label: 'Integrada' }] },
    });
  });

  it('liga, lista as câmeras e apaga a luz da webcam ao parar', async () => {
    getUserMedia.mockResolvedValue(fluxo);
    const w = new FonteWebcam();
    expect(await w.iniciar(video())).toBe(true);
    expect([w.estado(), w.escolhido(), w.aparelhos()[0].nome]).toEqual(['ao_vivo', 'cam1', 'Integrada']);
    w.parar();
    expect(trilha.stop).toHaveBeenCalled();
  });

  it('permissão aceita depois de sair da tela não deixa a webcam ligada', async () => {
    let aceitar!: (f: unknown) => void;
    getUserMedia.mockReturnValue(new Promise((r) => (aceitar = r)));
    const w = new FonteWebcam();
    const p = w.iniciar(video());
    w.parar();
    aceitar(fluxo);
    expect(await p).toBe(false);
    expect(trilha.stop).toHaveBeenCalled();
    expect(w.estado()).toBe('desligada');
  });

  it('webcam que não responde é explicada na tela e entra sozinha quando responder', async () => {
    jest.useFakeTimers();
    let responder!: (f: unknown) => void;
    getUserMedia.mockReturnValue(new Promise((r) => (responder = r)));
    const w = new FonteWebcam();
    const p = w.iniciar(video());
    await jest.advanceTimersByTimeAsync(9_000);
    expect(w.estado()).toBe('conectando');
    await jest.advanceTimersByTimeAsync(2_000);
    expect([w.estado(), w.motivo()]).toEqual(['sem_sinal', expect.stringContaining('não está respondendo')]);
    responder(fluxo);
    expect(await p).toBe(true);
    expect([w.estado(), w.motivo()]).toEqual(['ao_vivo', '']);
    jest.useRealTimers();
  });

  it('webcam ocupada ou presa: tenta de novo sozinha e na hora em que o cabo é religado; desligada, não insiste', async () => {
    jest.useFakeTimers();
    let trocou: () => void = () => undefined;
    Object.assign(navigator.mediaDevices, { addEventListener: (_: string, f: () => void) => (trocou = f), removeEventListener: () => (trocou = () => undefined) });
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error(), { name: 'NotReadableError' }));
    getUserMedia.mockReturnValueOnce(new Promise(() => undefined));
    getUserMedia.mockResolvedValue(fluxo);
    const w = new FonteWebcam();
    expect(await w.iniciar(video())).toBe(false);
    await jest.advanceTimersByTimeAsync(5_100);
    expect([getUserMedia.mock.calls.length, w.estado()]).toEqual([2, 'sem_sinal']); // a 2ª ficou presa
    trocou();
    await jest.advanceTimersByTimeAsync(0);
    expect([getUserMedia.mock.calls.length, w.estado()]).toEqual([3, 'ao_vivo']);
    w.parar();
    trocou();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });

  it('permissão negada explica o que fazer', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error(), { name: 'NotAllowedError' }));
    const w = new FonteWebcam();
    expect(await w.iniciar(video())).toBe(false);
    expect(w.motivo()).toContain('bloqueou a câmera');
  });
});
