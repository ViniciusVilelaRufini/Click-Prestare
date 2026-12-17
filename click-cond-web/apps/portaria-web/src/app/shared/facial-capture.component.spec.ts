import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from '../auth/auth.service';
import { FacialCaptureComponent } from './facial-capture.component';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from './rosto-guia/detector-rosto';
import { QuadroAnalisado } from './rosto-guia/dica-rosto';
import { INTERVALO_GUIA_MS } from './rosto-guia/guia-rosto.component';

const ESCURO: QuadroAnalisado = {
  rostos: [{ esq: 0.35, topo: 0.25, larg: 0.3, alt: 0.35, confianca: 0.9, giro: 0 }],
  brilho: 40,
  nitidez: 100,
};

describe('FacialCaptureComponent', () => {
  let detector: DetectorRostoNavegador | null;
  let confirmSpy: jest.SpyInstance;
  const fetchOriginal = (globalThis as { fetch?: unknown }).fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    detector = { analisarVideo: jest.fn(() => ESCURO), analisarImagem: jest.fn(), fechar: jest.fn() };
    confirmSpy = jest.spyOn(window, 'confirm');
    (globalThis as { fetch?: unknown }).fetch = jest.fn(async () => ({
      ok: true,
      blob: async () => new Blob(['x'], { type: 'image/jpeg' }),
    }));
    TestBed.configureTestingModule({
      imports: [FacialCaptureComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 7 }) } },
        { provide: DETECTOR_ROSTO, useValue: () => Promise.resolve(detector) },
      ],
    });
  });

  afterEach(() => {
    confirmSpy.mockRestore();
    (globalThis as { fetch?: unknown }).fetch = fetchOriginal;
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function abrir() {
    const fixture = TestBed.createComponent(FacialCaptureComponent);
    const cmp = fixture.componentInstance;
    const emitidos: string[] = [];
    cmp.captured.subscribe((d) => emitidos.push(d));
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, cmp, el, emitidos };
  }

  /** Deixa o FileReader e o fetch fake terminarem. */
  async function esperarCaptura() {
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(10);
    await new Promise((r) => jest.requireActual<typeof globalThis>('timers').setImmediate(r));
    for (let i = 0; i < 5; i++) await jest.advanceTimersByTimeAsync(10);
  }

  it('<img> local pede CORS e tem a sobreposição de dicas', async () => {
    const { el } = await abrir();
    const img = el.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('crossorigin')).toBe('anonymous');
    expect(el.querySelector('app-guia-rosto')).not.toBeNull();
    expect(el.textContent).toContain('Falta luz');
  });

  it('dica falta_luz + confirm false → captured não emitido e modal aberto', async () => {
    confirmSpy.mockReturnValue(false);
    const { cmp, emitidos } = await abrir();
    await cmp.capturar();
    expect(confirmSpy).toHaveBeenCalledWith('A foto pode não funcionar no facial. Usar mesmo assim?');
    expect(emitidos).toEqual([]);
    expect(cmp.open).toBe(true);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('dica falta_luz + confirm true → captured emitido', async () => {
    confirmSpy.mockReturnValue(true);
    const { cmp, emitidos } = await abrir();
    const p = cmp.capturar();
    await esperarCaptura();
    await p;
    expect(confirmSpy).toHaveBeenCalled();
    expect(emitidos).toHaveLength(1);
    expect(emitidos[0]).toMatch(/^data:image\/jpeg;base64,/);
    expect(cmp.open).toBe(false);
  });

  it('sem detector (dica null) → captured emitido sem perguntar', async () => {
    detector = null;
    const { cmp, emitidos, el } = await abrir();
    expect(el.querySelector('[data-guia-rosto]')).toBeNull();
    const p = cmp.capturar();
    await esperarCaptura();
    await p;
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(emitidos).toHaveLength(1);
  });

  it('1º erro do <img> local → mesma URL sem crossorigin, liveFalhou continua false; 2º erro → nuvem (liveFalhou true)', async () => {
    const { fixture, cmp, el } = await abrir();
    const http = TestBed.inject(HttpTestingController);
    const img1 = el.querySelector('img') as HTMLImageElement;
    const url = img1.getAttribute('src');
    expect(url).toContain('http://localhost:8788/liveview');

    img1.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    const img2 = el.querySelector('img') as HTMLImageElement;
    expect(img2.getAttribute('src')).toBe(url);
    expect(img2.hasAttribute('crossorigin')).toBe(false);
    expect(cmp.liveFalhou()).toBe(false);
    expect(el.querySelector('app-guia-rosto')).toBeNull(); // sem CORS, sem dica
    http.expectNone(() => true);

    // Sem dica: captura não pergunta.
    confirmSpy.mockReturnValue(false);

    img2.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(cmp.liveFalhou()).toBe(true);
    const req = http.expectOne((r) => r.url.endsWith('/facial/snapshot'));
    expect(req.request.params.get('id_condominio')).toBe('7');
  });

  it('nuvem: a prévia (data URL) vira a fonte das dicas', async () => {
    const { fixture, cmp, el } = await abrir();
    const http = TestBed.inject(HttpTestingController);
    cmp.onLiveErro();
    cmp.onLiveErro();
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/facial/snapshot')).flush({ foto: 'data:image/jpeg;base64,QUFB' });
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    fixture.detectChanges();
    const prev = el.querySelector('img') as HTMLImageElement;
    expect(prev.getAttribute('src')).toBe('data:image/jpeg;base64,QUFB');
    expect(detector!.analisarVideo).toHaveBeenLastCalledWith(prev, expect.any(Number));
    expect(el.textContent).toContain('Falta luz');
    cmp.cancelar();
  });
});
