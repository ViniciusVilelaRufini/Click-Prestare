import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DETECTOR_CORPO } from '../detector-corpo';
import { FonteFacial } from '../fonte-facial';
import { FonteWebcam } from '../fonte-webcam';
import { AvisosMonitoramentoService } from './avisos.service';
import { VigiaService } from './vigia.service';

const cam = (tipo: string, extra: any = {}) => ({ id: tipo === 'facial' ? 1 : 2, tipo, nome: tipo, id_area_social: 7, avisar_parado: 0, avisar_sem_imagem: 0, ...extra });

describe('VigiaService', () => {
  let corpos: number;
  let v: VigiaService;
  const fechar = jest.fn();
  const cadastro = signal<any>(null);
  const leitura = jest.fn();
  const enviarFoto = jest.fn();
  let estado: 'ao_vivo' | 'sem_sinal' | 'desligada';
  let ligou: jest.SpyInstance;
  let ligouWebcam: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    [corpos, estado] = [0, 'ao_vivo'];
    [fechar, enviarFoto].forEach((f) => f.mockReset());
    leitura.mockReset().mockResolvedValue({ aviso: null, quer_foto: false });
    cadastro.set({ cameras: [cam('facial')] });
    ligou = jest.spyOn(FonteFacial.prototype, 'iniciar').mockImplementation(function (this: FonteFacial) { this.estado.set(estado); });
    ligouWebcam = jest.spyOn(FonteWebcam.prototype, 'iniciar').mockImplementation(async function (this: FonteWebcam) { this.estado.set('ao_vivo'); return true; });
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,/9j/');
    TestBed.configureTestingModule({
      providers: [
        { provide: AvisosMonitoramentoService, useValue: { cadastro, leitura, enviarFoto } },
        { provide: DETECTOR_CORPO, useValue: async () => ({ analisar: () => ({ corpos: Array(corpos).fill({}) }), fechar }) },
      ],
    });
    v = TestBed.inject(VigiaService);
    v.iniciar();
  });
  afterEach(() => {
    v.parar();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });
  const passar = (ms: number) => jest.advanceTimersByTimeAsync(ms);
  const ultima = () => leitura.mock.calls.at(-1);

  it('fora da página: abre o facial, conta a pessoa e o tempo, e manda a foto quando a API pede', async () => {
    await passar(2_000);
    expect(v.ligadas()).toEqual(['facial']);
    expect(ultima()).toEqual([1, { pessoa: false, ha_ms: 0 }]);
    leitura.mockResolvedValue({ aviso: 9, quer_foto: true });
    corpos = 1;
    await passar(2_000);
    expect(ultima()).toEqual([1, { pessoa: true, ha_ms: 1_000 }]);
    expect(enviarFoto).toHaveBeenCalledWith(9, 'data:image/jpeg;base64,/9j/');
    const n = leitura.mock.calls.length;
    await passar(14_000);
    expect(leitura).toHaveBeenCalledTimes(n); // não enche a API
    await passar(1_000);
    expect(ultima()[1].ha_ms).toBe(16_000);
    corpos = 0;
    await passar(6_000);
    expect(ultima()).toEqual([1, { pessoa: false, ha_ms: 0 }]);
  });

  it('sem regra, ou webcam que a pessoa não deixou ligada: não abre câmera nenhuma', async () => {
    cadastro.set({ cameras: [cam('facial', { id_area_social: null }), cam('webcam')] });
    await passar(3_000);
    expect(ligou).not.toHaveBeenCalled();
    expect(ligouWebcam).not.toHaveBeenCalled();
    localStorage.setItem('ps.monitoramento.webcam', 'x');
    await passar(1_000);
    expect(ligouWebcam).toHaveBeenCalledTimes(1);
  });

  it('a página abriu: solta as câmeras e usa o que ela conta; fechou: volta', async () => {
    await passar(2_000);
    v.abrirPagina();
    expect(fechar).toHaveBeenCalledTimes(1);
    await passar(3_000);
    expect(ligou).toHaveBeenCalledTimes(1);
    const fonte = document.createElement('canvas');
    v.informar('facial', { estado: 'ao_vivo', pessoas: 1, fonte, sabeSeCaiu: true }, 100_000);
    await passar(0);
    v.informar('facial', { estado: 'ao_vivo', pessoas: 1, fonte, sabeSeCaiu: true }, 101_000);
    expect(ultima()).toEqual([1, { pessoa: true, ha_ms: 1_000 }]);
    v.fecharPagina();
    await passar(1_000);
    expect(ligou).toHaveBeenCalledTimes(2);
  });

  it('câmera caiu: conta há quanto tempo; sem agente aqui ou desligada não é queda', async () => {
    v.abrirPagina();
    const fonte = document.createElement('canvas');
    const ver = async (e: any, sabeSeCaiu: boolean, em: number) => { v.informar('facial', { estado: e, pessoas: null, fonte, sabeSeCaiu }, em); await passar(0); };
    await ver('sem_sinal', false, 0);
    await ver('desligada', true, 1_000);
    expect(leitura).not.toHaveBeenCalled();
    await ver('sem_sinal', true, 10_000);
    await ver('conectando', true, 60_000); // tentando de novo: continua fora
    await ver('sem_sinal', true, 140_000);
    expect(ultima()).toEqual([1, { sem_imagem_ms: 130_000 }]);
  });

  it('API fora não derruba a vigia; parar solta tudo', async () => {
    leitura.mockRejectedValue(new Error('x'));
    corpos = 1;
    await passar(5_000);
    leitura.mockResolvedValue({});
    await passar(15_000);
    expect(leitura.mock.calls.length).toBeGreaterThan(1);
    v.parar();
    expect(fechar).toHaveBeenCalled();
    const n = leitura.mock.calls.length;
    await passar(120_000);
    expect(leitura).toHaveBeenCalledTimes(n);
  });
});
