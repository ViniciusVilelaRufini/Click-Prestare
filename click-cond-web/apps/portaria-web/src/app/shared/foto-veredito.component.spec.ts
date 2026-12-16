import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject, of, throwError } from 'rxjs';
import {
  ESPERA_CONFERENCIA_MS,
  FotoVereditoComponent,
  TEXTO_CONFERINDO_FOTO,
  TEXTO_MENOR_SEM_CONFERENCIA,
  TEXTO_NAO_CONFERIU,
} from './foto-veredito.component';
import { FotoVereditoService, LIMITE_FOTO_CONFERENCIA, VereditoFoto, bytesDoDataUrl } from './foto-veredito.service';
import { AuthService } from '../auth/auth.service';
import * as compress from './image-compress.util';

const FOTO_A = 'data:image/jpeg;base64,QUFBQQ==';
const FOTO_B = 'data:image/jpeg;base64,QkJCQg==';

describe('FotoVereditoComponent', () => {
  let conferir: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    conferir = jest.fn();
    TestBed.configureTestingModule({
      imports: [FotoVereditoComponent],
      providers: [{ provide: FotoVereditoService, useValue: { conferir } }],
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  function montar(foto: string | null, extra: { para?: string; menor?: boolean } = {}) {
    const fixture = TestBed.createComponent(FotoVereditoComponent);
    fixture.componentRef.setInput('foto', foto);
    fixture.componentRef.setInput('para', extra.para ?? 'morador');
    fixture.componentRef.setInput('menor', extra.menor ?? false);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, cmp: fixture.componentInstance };
  }

  it('não chama com URL', () => {
    const { el, fixture } = montar('https://arquivos/foto.jpg');
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS * 3);
    fixture.detectChanges();
    expect(conferir).not.toHaveBeenCalled();
    expect(el.textContent?.trim()).toBe('');
  });

  it('foto vazia: some', () => {
    const { el } = montar(null);
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS * 3);
    expect(conferir).not.toHaveBeenCalled();
    expect(el.querySelector('[data-foto-veredito]')).toBeNull();
  });

  it('menor: não chama e mostra o aviso de conferir você mesmo', () => {
    const { el, fixture } = montar(FOTO_A, { menor: true });
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS * 3);
    fixture.detectChanges();
    expect(conferir).not.toHaveBeenCalled();
    expect(el.querySelector('[data-foto-veredito="menor"]')?.textContent).toContain(TEXTO_MENOR_SEM_CONFERENCIA);
  });

  it('mostra "Conferindo a foto…" e depois o ✓ da foto boa', () => {
    conferir.mockReturnValue(of({ estado: 'boa', texto: 'Foto boa para o reconhecimento.' }));
    const { el, fixture } = montar(FOTO_A);
    expect(el.querySelector('[data-foto-veredito="conferindo"]')?.textContent).toContain(TEXTO_CONFERINDO_FOTO);
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    fixture.detectChanges();
    expect(conferir).toHaveBeenCalledWith(FOTO_A, 'morador');
    expect(el.querySelector('[data-foto-veredito="boa"]')?.textContent).toContain('✓');
  });

  it('debounce e cancelamento: duas fotos seguidas → 1 resultado da última', () => {
    const respostas: Record<string, Subject<VereditoFoto>> = {};
    conferir.mockImplementation((f: string) => (respostas[f] = new Subject<VereditoFoto>()));
    const { fixture, el } = montar(FOTO_A, { para: 'visitante' });
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS - 100);
    fixture.componentRef.setInput('foto', FOTO_B);
    fixture.detectChanges();
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    expect(conferir).toHaveBeenCalledTimes(1);
    expect(conferir).toHaveBeenCalledWith(FOTO_B, 'visitante');
    respostas[FOTO_B].next({ estado: 'ruim', motivo: 'escura', texto: 'Foto escura.' });
    fixture.detectChanges();
    expect(el.querySelector('[data-foto-veredito="ruim"]')?.textContent).toContain('Foto escura.');
  });

  it('foto nova durante a conferência cancela a anterior (resposta velha não aparece)', () => {
    const respostas: Subject<VereditoFoto>[] = [];
    conferir.mockImplementation(() => {
      const s = new Subject<VereditoFoto>();
      respostas.push(s);
      return s;
    });
    const { fixture, el } = montar(FOTO_A);
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    fixture.componentRef.setInput('foto', FOTO_B);
    fixture.detectChanges();
    respostas[0].next({ estado: 'ruim', texto: 'Velha.' });
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Velha.');
    expect(el.querySelector('[data-foto-veredito="conferindo"]')).not.toBeNull();
  });

  it('ruim mostra o texto', () => {
    conferir.mockReturnValue(of({ estado: 'ruim', motivo: 'sem_rosto', texto: 'Não achei um rosto na foto. Tire de novo, de frente.' }));
    const { el, fixture } = montar(FOTO_A);
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    fixture.detectChanges();
    const p = el.querySelector('[data-foto-veredito="ruim"]');
    expect(p?.textContent).toContain('!');
    expect(p?.textContent).toContain('Não achei um rosto na foto. Tire de novo, de frente.');
  });

  it('nao_verificado mostra o texto apagado', () => {
    conferir.mockReturnValue(of({ estado: 'nao_verificado', texto: 'Não deu para conferir agora.' }));
    const { el, fixture } = montar(FOTO_A);
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    fixture.detectChanges();
    expect(el.querySelector('[data-foto-veredito="nao_verificado"]')?.textContent).toContain('Não deu para conferir agora.');
  });

  it.each([413, 429, 500, 0])('erro HTTP %s vira "não consegui conferir" sem quebrar', (status) => {
    conferir.mockReturnValue(throwError(() => ({ status })));
    const { el, fixture } = montar(FOTO_A);
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    fixture.detectChanges();
    expect(el.querySelector('[data-foto-veredito="nao_verificado"]')?.textContent).toContain(TEXTO_NAO_CONFERIU);
    // A próxima foto ainda é conferida: o erro não matou o fluxo.
    conferir.mockReturnValue(of({ estado: 'boa', texto: 'ok' }));
    fixture.componentRef.setInput('foto', FOTO_B);
    fixture.detectChanges();
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS);
    fixture.detectChanges();
    expect(el.querySelector('[data-foto-veredito="boa"]')).not.toBeNull();
  });

  it('virar menor depois cancela a conferência em andamento', () => {
    conferir.mockReturnValue(new Subject());
    const { fixture, el } = montar(FOTO_A);
    fixture.componentRef.setInput('menor', true);
    fixture.detectChanges();
    jest.advanceTimersByTime(ESPERA_CONFERENCIA_MS * 2);
    expect(conferir).not.toHaveBeenCalled();
    expect(el.querySelector('[data-foto-veredito="menor"]')).not.toBeNull();
  });
});

describe('FotoVereditoService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function montar() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 7 }) } },
      ],
    });
    return { svc: TestBed.inject(FotoVereditoService), http: TestBed.inject(HttpTestingController) };
  }

  it('manda a mesma foto quando é pequena, na rota do condomínio', () => {
    const { svc, http } = montar();
    const reduzir = jest.spyOn(compress, 'compressImage');
    let res: VereditoFoto | undefined;
    svc.conferir(FOTO_A, 'funcionario').subscribe((v) => (res = v));
    const req = http.expectOne((r) => r.url.endsWith('/condominios/7/diagnostico/foto/conferir'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ foto: FOTO_A, para: 'funcionario' });
    req.flush({ estado: 'boa', texto: 'ok' });
    expect(res?.estado).toBe('boa');
    expect(reduzir).not.toHaveBeenCalled();
  });

  it('foto acima de ~1,4 MB é reduzida para 1024 px antes de mandar', async () => {
    const { svc, http } = montar();
    const grande = 'data:image/jpeg;base64,' + 'A'.repeat(Math.ceil(((LIMITE_FOTO_CONFERENCIA + 10) * 4) / 3));
    expect(bytesDoDataUrl(grande)).toBeGreaterThan(LIMITE_FOTO_CONFERENCIA);
    const reduzir = jest.spyOn(compress, 'compressImage').mockResolvedValue(FOTO_B);
    svc.conferir(grande, 'morador').subscribe();
    await Promise.resolve();
    await Promise.resolve();
    const req = http.expectOne(() => true);
    expect(reduzir).toHaveBeenCalledWith(grande, 1024, 1024, 0.85);
    expect(req.request.body.foto).toBe(FOTO_B);
  });

  it('bytesDoDataUrl conta o decodificado', () => {
    expect(bytesDoDataUrl('data:image/png;base64,QUFBQQ==')).toBe(4);
    expect(bytesDoDataUrl('data:image/png;base64,QUFB')).toBe(3);
  });
});
