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

  it('I1: dois 401 em paralelo mantêm o aviso (o segundo não o apaga)', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7, condominio_nome: 'X' }));
    const { auth, http, client } = build();
    client.get('/api/a').subscribe({ error: () => undefined });
    client.get('/api/b').subscribe({ error: () => undefined });
    const resp = { status: 401, statusText: 'Unauthorized' };
    http.expectOne('/api/a').flush({ message: 'Sessão encerrada.' }, resp);
    http.expectOne('/api/b').flush({ message: 'Sessão encerrada.' }, resp);
    expect(auth.avisoLogin()).toBe('Sua sessão foi encerrada. Entre novamente.');
  });

  it('I2: Sair na aba A derruba a aba B (evento storage) e ela vai ao login com o aviso', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7, condominio_nome: 'X' }));
    const { auth } = build();
    const navigate = TestBed.inject(Router).navigate as jest.Mock;
    expect(auth.isLoggedIn()).toBe(true);

    // a aba A limpou o storage compartilhado; a B só recebe o evento
    localStorage.removeItem('portaria_token');
    window.dispatchEvent(new StorageEvent('storage', { key: 'portaria_token', oldValue: 'tok-1', newValue: null }));

    expect(auth.porteiroInfo()).toBeNull();
    expect(auth.avisoLogin()).toBe('Sua sessão foi encerrada. Entre novamente.');
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });

  it('I2: troca de token em outra aba (login/seleção) não derruba esta', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7, condominio_nome: 'X' }));
    const { auth } = build();
    window.dispatchEvent(new StorageEvent('storage', { key: 'portaria_token', oldValue: 'tok-1', newValue: 'tok-2' }));
    expect(auth.porteiroInfo()).not.toBeNull();
  });

  it('W6: login em outra aba (outro condomínio) atualiza os dados desta, não fica o condomínio antigo', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7, condominio_nome: 'X' }));
    const { auth } = build();
    // a outra aba gravou o token e os dados novos; esta só recebe os eventos
    localStorage.setItem('portaria_token', 'tok-2');
    window.dispatchEvent(new StorageEvent('storage', { key: 'portaria_token', oldValue: 'tok-1', newValue: 'tok-2' }));
    const novo = JSON.stringify({ nome: 'Q', turno: 'Noturno', id_condominio: 9, condominio_nome: 'Y' });
    localStorage.setItem('portaria_info', novo);
    window.dispatchEvent(new StorageEvent('storage', { key: 'portaria_info', newValue: novo }));
    expect(auth.porteiroInfo()?.id_condominio).toBe(9);
    expect(auth.condominioNome()).toBe('Y');
  });

  it('W5: 401 de um pedido feito com o token antigo não derruba a sessão nova', () => {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7, condominio_nome: 'X' }));
    const { auth, http, client } = build();
    client.get('/api/lento').subscribe({ error: () => undefined });
    // enquanto o pedido estava no ar, a sessão trocou de token (troca de condomínio, outra aba)
    localStorage.setItem('portaria_token', 'tok-2');
    http.expectOne('/api/lento').flush({ message: 'Sessão encerrada.' }, { status: 401, statusText: 'Unauthorized' });
    expect(auth.token).toBe('tok-2');
    expect(auth.porteiroInfo()).not.toBeNull();
    expect(auth.avisoLogin()).toBeNull();
  });

  it('M5: login por QR/MFA bem-sucedido apaga o aviso', () => {
    const { auth } = build();
    auth.avisoLogin.set('Sua sessão foi encerrada. Entre novamente.');
    auth.loginComToken({ access_token: 't', nome: 'P', turno: 'QR', id_condominio: 7, condominio_nome: 'X' });
    expect(auth.avisoLogin()).toBeNull();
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
