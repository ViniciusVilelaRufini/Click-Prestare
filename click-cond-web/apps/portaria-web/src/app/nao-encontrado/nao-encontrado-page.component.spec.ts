import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { appRoutes } from '../app.routes';

describe('Rota inexistente', () => {
  it('abre "Página não encontrada" com link para o Dashboard (e não a tela em branco)', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(appRoutes)] });
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/endereco-que-nao-existe');
    const el: HTMLElement = h.routeNativeElement as HTMLElement;
    expect(el.textContent).toContain('Página não encontrada');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/dashboard');
  });
});
