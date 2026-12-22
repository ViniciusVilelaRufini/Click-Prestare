import { TelaMonitor } from './tela-monitor';

describe('TelaMonitor', () => {
  const ctx = { fillRect: jest.fn(), fillText: jest.fn(), drawImage: jest.fn() };
  const camera = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
  let original: unknown;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    original = navigator.mediaDevices;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(navigator, 'mediaDevices', { value: original, configurable: true });
  });
  const comTela = (getDisplayMedia: jest.Mock) => Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia }, configurable: true });

  it('mostra só a câmera que está no ar, sem redesenhar a cada quadro', () => {
    const t = new TelaMonitor();
    const quadros = [{ nome: 'Facial', fonte: camera, noAr: true }, { nome: 'Webcam', fonte: camera, noAr: false }];
    expect(t.desenhar(quadros, 0)).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(ctx.fillText.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['Ao vivo', 'Sem imagem']));
    expect(t.desenhar(quadros, 50)).toBe(false);
  });

  it('quem desiste de escolher a tela continua vendo as câmeras', async () => {
    comTela(jest.fn().mockRejectedValue(new Error('NotAllowedError')));
    expect(await new TelaMonitor().espelhar(jest.fn())).toBe(false);
  });

  it('avisa quando a pessoa para de compartilhar e solta a captura ao fechar', async () => {
    const faixa = Object.assign(new EventTarget(), { stop: jest.fn() });
    comTela(jest.fn().mockResolvedValue({ getTracks: () => [faixa], getVideoTracks: () => [faixa] }));
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { value: null, writable: true, configurable: true });
    const parou = jest.fn();
    const t = new TelaMonitor();
    expect(await t.espelhar(parou)).toBe(true);
    faixa.dispatchEvent(new Event('ended'));
    expect(parou).toHaveBeenCalledTimes(1);
    expect(faixa.stop).toHaveBeenCalled();
  });
});
