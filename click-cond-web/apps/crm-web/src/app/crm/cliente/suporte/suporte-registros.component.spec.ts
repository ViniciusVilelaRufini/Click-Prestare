import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SuporteRegistrosComponent } from './suporte-registros.component';
import { ToastService } from '../../../shared/toast.service';

describe('SuporteRegistrosComponent', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('pede com filtros, mostra linhas como texto e avisa corte', () => {
    TestBed.configureTestingModule({
      imports: [SuporteRegistrosComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ToastService, useValue: { trigger: jest.fn() } }],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SuporteRegistrosComponent);
    fixture.componentRef.setInput('idCondominio', 1);
    fixture.detectChanges();
    const req = http.expectOne((r) => r.method === 'POST');
    expect(req.request.body).toEqual({ acao: 'agente.registros', args: { linhas: 500, nivel: 'tudo', texto: '' } });
    req.flush({ id: 'r1', status: 'pendente' });
    jest.advanceTimersByTime(2000);
    http.expectOne('/api/crm/clientes/1/suporte/pedidos/r1').flush({
      id: 'r1', status: 'concluido', resultado: { linhas: ['<b>erro</b> x'], fonte: 'arquivo', cortado: true },
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('<b>erro</b> x');
    expect(el.querySelector('pre b')).toBeNull();
    expect(el.textContent).toContain('Resultado cortado');
    fixture.destroy();
    http.verify();
  });

  it('após 5 erros seguidos ao acompanhar, para o spinner e mostra o erro', () => {
    TestBed.configureTestingModule({
      imports: [SuporteRegistrosComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ToastService, useValue: { trigger: jest.fn() } }],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(SuporteRegistrosComponent);
    fixture.componentRef.setInput('idCondominio', 1);
    fixture.detectChanges();
    http.expectOne((r) => r.method === 'POST').flush({ id: 'r1', status: 'pendente' });
    for (let i = 0; i < 5; i++) {
      jest.advanceTimersByTime(2000);
      http.expectOne('/api/crm/clientes/1/suporte/pedidos/r1').flush('x', { status: 500, statusText: 'err' });
    }
    fixture.detectChanges();
    expect(fixture.componentInstance.carregando()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Não foi possível acompanhar o pedido. Tente de novo.');
    fixture.destroy();
    http.verify();
  });
});
