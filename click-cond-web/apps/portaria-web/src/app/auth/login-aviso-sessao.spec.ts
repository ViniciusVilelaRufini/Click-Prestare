import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { LoginPageComponent } from './login-page.component';
import { authInterceptor } from './auth.interceptor';
import { ThemeService } from '../shared/theme.service';

/**
 * Varredura do console 30/11 (Task 17): login com formulário vazio, aviso de sessão encerrada (401 do interceptor,
 * inclusive a revogada pelo Sair de outra aba) e marca "Prestare" no texto do QR.
 */
describe('Login — vazio, sessão encerrada e marca', () => {
  function build() {
    TestBed.configureTestingModule({
      imports: [LoginPageComponent],
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ThemeService, useValue: { isLight: signal(false), toggleTheme: jest.fn() } },
      ],
    });
    jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(LoginPageComponent);
    return {
      fixture,
      component: fixture.componentInstance,
      auth: TestBed.inject(AuthService),
      http: TestBed.inject(HttpTestingController),
      client: TestBed.inject(HttpClient),
    };
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => TestBed.resetTestingModule());

  it('formulário vazio avisa "Informe o usuário e a senha." e não chama a API', () => {
    const { component, http } = build();
    component.onSubmit();
    expect(component.erro()).toBe('Informe o usuário e a senha.');
    http.expectNone('/api/auth/login-portaria');

    component.loginValue = 'p@x.com'; // só o usuário
    component.onSubmit();
    expect(component.erro()).toBe('Informe o usuário e a senha.');
    http.expectNone('/api/auth/login-portaria');
  });

  it('401 numa requisição com sessão leva ao login com o aviso "Sua sessão foi encerrada. Entre novamente."', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7 }));
    const { fixture, auth, http, client } = build();
    // a busca do nome do condomínio, disparada ao criar o AuthService com sessão salva
    http.match('/api/auth/condominio/7').forEach((r) => r.flush({ nome: 'Demo' }));

    client.get('/api/qualquer').subscribe({ error: () => undefined });
    http.expectOne('/api/qualquer').flush({ message: 'Sessão encerrada.' }, { status: 401, statusText: 'Unauthorized' });

    expect(auth.avisoLogin()).toBe('Sua sessão foi encerrada. Entre novamente.');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Sua sessão foi encerrada. Entre novamente.');
  });

  it('o Sair voluntário não deixa aviso, e entrar de novo apaga o aviso antigo', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    const { component, auth, http } = build();
    auth.avisoLogin.set('Sua sessão foi encerrada. Entre novamente.');
    auth.logout();
    http.expectOne('/api/auth/logout-portaria').flush({});
    expect(auth.avisoLogin()).toBeNull();

    auth.avisoLogin.set('x');
    component.loginValue = 'p@x.com';
    component.senhaValue = 's';
    component.onSubmit();
    expect(auth.avisoLogin()).toBeNull();
    http.expectOne('/api/auth/login-portaria');
  });

  it('o texto do QR fala "aplicativo Prestare" (não "Click Condomínio")', () => {
    const { fixture, component, http } = build();
    component.toggleQrMode(true);
    fixture.detectChanges();
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('aplicativo Prestare');
    expect(texto).not.toContain('Click Condomínio');
    http.match(() => true);
    component.ngOnDestroy();
  });

  it('nome reserva do condomínio é "Condomínio" quando a busca do nome falha', async () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7 }));
    const { auth, http } = build();
    // Sem resposta do servidor de teste a busca falha; o texto reserva nunca fala em "Click".
    http.match('/api/auth/condominio/7').forEach((r) => r.flush({}, { status: 500, statusText: 'Erro' }));
    await Promise.resolve();
    expect(auth.condominioNome()).toBe('Condomínio');
  });
});
