import { TestBed } from '@angular/core/testing';
import { DETECTOR_ROSTO, DetectorRostoNavegador } from './detector-rosto';
import { QuadroAnalisado } from './dica-rosto';
import { GuiaRostoComponent, INTERVALO_GUIA_MS } from './guia-rosto.component';

const VAZIO: QuadroAnalisado = { rostos: [], brilho: null, nitidez: null };
const BOM: QuadroAnalisado = {
  rostos: [{ esq: 0.35, topo: 0.25, larg: 0.3, alt: 0.35, confianca: 0.9, giro: 0 }],
  brilho: 120,
  nitidez: 100,
};

describe('GuiaRostoComponent', () => {
  let analisarVideo: jest.Mock;
  let detector: DetectorRostoNavegador | null;

  beforeEach(() => {
    jest.useFakeTimers();
    analisarVideo = jest.fn(() => VAZIO);
    detector = { analisarVideo, analisarImagem: jest.fn(), fechar: jest.fn() };
    TestBed.configureTestingModule({
      imports: [GuiaRostoComponent],
      providers: [{ provide: DETECTOR_ROSTO, useValue: () => Promise.resolve(detector) }],
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  function montar(ativo = true) {
    const fixture = TestBed.createComponent(GuiaRostoComponent);
    const fonte = document.createElement('video');
    fixture.componentRef.setInput('fonte', fonte);
    fixture.componentRef.setInput('ativo', ativo);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, cmp: fixture.componentInstance, fonte };
  }

  it('intervalo de 200 ms', () => expect(INTERVALO_GUIA_MS).toBe(200));

  it('ativo → depois de 200 ms mostra "Não achei um rosto"', async () => {
    const { fixture, el, cmp, fonte } = montar();
    const mudou = jest.fn();
    cmp.dicaMudou.subscribe(mudou);
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    fixture.detectChanges();
    expect(analisarVideo).toHaveBeenCalledWith(fonte, expect.any(Number));
    expect(cmp.dica()).toBe('sem_rosto');
    expect(el.textContent).toContain('Não achei um rosto');
    expect(mudou).toHaveBeenCalledWith('sem_rosto');
  });

  it('quadro bom → moldura data-guia-rosto="boa" e texto "Foto boa"', async () => {
    analisarVideo.mockReturnValue(BOM);
    const { fixture, el } = montar();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    fixture.detectChanges();
    expect(el.querySelector('[data-guia-rosto="boa"]')).not.toBeNull();
    expect(el.textContent).toContain('Foto boa');
  });

  it('ativo=false → analisarVideo não é mais chamado', async () => {
    const { fixture, cmp } = montar();
    const mudou = jest.fn();
    cmp.dicaMudou.subscribe(mudou);
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    const chamadas = analisarVideo.mock.calls.length;
    expect(chamadas).toBeGreaterThan(0);
    fixture.componentRef.setInput('ativo', false);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS * 5);
    expect(analisarVideo).toHaveBeenCalledTimes(chamadas);
    expect(cmp.dica()).toBeNull();
    expect(mudou).toHaveBeenLastCalledWith(null);
  });

  it('inativo desde o início → não carrega nem analisa', async () => {
    montar(false);
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS * 3);
    expect(analisarVideo).not.toHaveBeenCalled();
  });

  it('destroy para o intervalo', async () => {
    const { fixture } = montar();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS);
    const chamadas = analisarVideo.mock.calls.length;
    fixture.destroy();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS * 5);
    expect(analisarVideo).toHaveBeenCalledTimes(chamadas);
  });

  it('detector null → nada renderizado, sem erro', async () => {
    detector = null;
    const { fixture, el, cmp } = montar();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS * 3);
    fixture.detectChanges();
    expect(cmp.dica()).toBeNull();
    expect(el.querySelector('[data-guia-rosto]')).toBeNull();
    expect(el.textContent?.trim()).toBe('');
  });

  it('analisarVideo lançando → some e para o intervalo', async () => {
    analisarVideo.mockImplementation(() => {
      throw new Error('canvas contaminado');
    });
    const { fixture, el, cmp } = montar();
    await jest.advanceTimersByTimeAsync(INTERVALO_GUIA_MS * 5);
    fixture.detectChanges();
    expect(analisarVideo).toHaveBeenCalledTimes(1);
    expect(cmp.dica()).toBeNull();
    expect(el.querySelector('[data-guia-rosto]')).toBeNull();
  });
});
