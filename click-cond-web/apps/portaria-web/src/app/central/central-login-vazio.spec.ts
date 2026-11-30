import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CentralLoginPageComponent } from './central-login-page.component';

describe('Central — login com formulário vazio', () => {
  it('avisa "Informe o usuário e a senha." (o botão não fica mudo) e não chama a API', () => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(CentralLoginPageComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const botao = el.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(botao.disabled).toBe(false);
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    f.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Informe o usuário e a senha.');
    http.expectNone('/api/central/auth/login');
  });
});
