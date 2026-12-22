import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { AuthService } from '../auth/auth.service';
import { DETECTOR_ROSTO } from '../shared/rosto-guia/detector-rosto';
import { FonteFacial } from './fonte-facial';
import { FonteWebcam } from './fonte-webcam';
import { MonitoramentoPageComponent } from './monitoramento-page.component';

// O three só existe como módulo ES e pede WebGL: a visão 3D é conferida no navegador.
jest.mock('./visao-3d.component', () => {
  const { Component } = jest.requireActual('@angular/core');
  class Visao3dComponent {}
  return { Visao3dComponent: Component({ selector: 'app-visao-3d', standalone: true, template: '' })(Visao3dComponent) ?? Visao3dComponent };
});

describe('MonitoramentoPageComponent', () => {
  let rostos: number;

  const montar = () => {
    TestBed.configureTestingModule({
      imports: [MonitoramentoPageComponent],
      providers: [
        provideHttpClient(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }) } },
        {
          provide: DETECTOR_ROSTO,
          useValue: async () => ({
            analisarVideo: () => ({
              rostos: Array.from({ length: rostos }, () => ({ esq: 0.1, topo: 0.1, larg: 0.2, alt: 0.2, confianca: 0.9, giro: 0 })),
              brilho: null,
              nitidez: null,
            }),
          }),
        },
      ],
    });
    const f = TestBed.createComponent(MonitoramentoPageComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    rostos = 0;
    jest.spyOn(FonteFacial.prototype, 'iniciar').mockImplementation(function (this: FonteFacial) { this.estado.set('ao_vivo'); });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('abre o facial sozinho e só liga a webcam quando a pessoa pede', () => {
    const webcam = jest.spyOn(FonteWebcam.prototype, 'iniciar').mockResolvedValue(true);
    const el: HTMLElement = montar().nativeElement;
    expect(el.querySelector('[data-teste=resumo]')!.textContent).toContain('1 de 2 ao vivo');
    expect(webcam).not.toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>('[data-teste=ligar-webcam]')!.click();
    expect(webcam).toHaveBeenCalledTimes(1);
  });

  it('registra quem chegou, e câmera caindo não conta como saída', async () => {
    const f = montar();
    const c = f.componentInstance;
    await jest.advanceTimersByTimeAsync(0);
    rostos = 1;
    await jest.advanceTimersByTimeAsync(900);
    expect(c.movimentos().map((m) => m.texto)).toEqual(['Chegou alguém: 1 pessoa em frente']);
    c.facial.estado.set('sem_sinal');
    await jest.advanceTimersByTimeAsync(5_000);
    expect(c.movimentos()).toHaveLength(1);
    expect(c.rostos().facial).toEqual([]);
  });

  it('sair da tela para as duas câmeras', () => {
    const facial = jest.spyOn(FonteFacial.prototype, 'parar');
    const webcam = jest.spyOn(FonteWebcam.prototype, 'parar');
    montar().destroy();
    expect(facial).toHaveBeenCalled();
    expect(webcam).toHaveBeenCalled();
  });
});
