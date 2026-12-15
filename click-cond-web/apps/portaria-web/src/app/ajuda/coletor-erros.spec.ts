import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ErrorHandler } from '@angular/core';
import { ColetorErrorHandler, ColetorErros, coletorHttpInterceptor } from './coletor-erros';

describe('ColetorErros', () => {
  it('guarda no máximo 20 erros, os mais recentes', () => {
    const c = new ColetorErros();
    for (let i = 0; i < 25; i++) c.registrar(`erro ${i}`);
    const l = c.ultimos();
    expect(l).toHaveLength(20);
    expect(l[0]).toBe('erro 5');
    expect(l[19]).toBe('erro 24');
  });

  it('corta cada erro em 300 caracteres', () => {
    const c = new ColetorErros();
    c.registrar('x'.repeat(500));
    expect(c.ultimos()[0]).toHaveLength(300);
  });

  it('remove a query string das URLs HTTP', () => {
    const c = new ColetorErros();
    c.registrarHttp('get', 'https://api.x.com/api/cond/1/moradores?cpf=123&token=abc#h', 500);
    expect(c.ultimos()).toEqual(['GET /api/cond/1/moradores → 500']);
  });

  it('o interceptor anota só chamadas que falham, sem corpo', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([coletorHttpInterceptor])), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpClient);
    const ctrl = TestBed.inject(HttpTestingController);
    const coletor = TestBed.inject(ColetorErros);
    http.get('/api/ok?a=1').subscribe();
    ctrl.expectOne('/api/ok?a=1').flush({});
    http.post('/api/falha?segredo=1', { senha: 'x' }).subscribe({ error: () => undefined });
    ctrl.expectOne('/api/falha?segredo=1').flush({ senha: 'x' }, { status: 502, statusText: 'Bad Gateway' });
    expect(coletor.ultimos()).toEqual(['POST /api/falha → 502']);
  });

  it('o ErrorHandler tira a query string de URLs dentro da mensagem', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useClass: ColetorErrorHandler }] });
    const h = TestBed.inject(ErrorHandler);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    h.handleError(new Error('Falhou https://api.x.com/a/b?cpf=123&t=abc e /rota/c?x=1#h fim'));
    spy.mockRestore();
    expect(TestBed.inject(ColetorErros).ultimos()).toEqual(['Falhou https://api.x.com/a/b e /rota/c fim']);
  });
});

describe('ColetorErros: entrada enorme', () => {
  it('mensagem de 200 mil caracteres é cortada antes do regex e termina rápido', () => {
    const c = new ColetorErros();
    const t0 = Date.now();
    c.registrar('a?b'.repeat(70_000));
    expect(Date.now() - t0).toBeLessThan(200);
    expect(c.ultimos()[0].length).toBeLessThanOrEqual(300);
  });

  it('o ErrorHandler segue para o tratamento padrão mesmo se o coletor lançar', () => {
    TestBed.configureTestingModule({
      providers: [ColetorErrorHandler, { provide: ColetorErros, useValue: { registrar: () => { throw new Error('boom'); } } }],
    });
    const h = TestBed.inject(ColetorErrorHandler);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => h.handleError(new Error('x'))).not.toThrow();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
