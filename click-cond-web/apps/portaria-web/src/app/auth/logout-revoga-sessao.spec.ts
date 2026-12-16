import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';

/**
 * Varredura do console 30/11: o "Sair" só limpava o localStorage e o mesmo token seguia valendo por 24 h.
 * Agora o Sair avisa a API (POST auth/logout-portaria), que revoga a sessão. A saída na tela nunca espera
 * a rede: sem internet o storage é limpo e o login abre do mesmo jeito.
 */
describe('AuthService.logout — revoga a sessão no servidor', () => {
  const URL = '/api/auth/logout-portaria';

  function build() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(), provideRouter([])],
    });
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    return {
      auth: TestBed.inject(AuthService),
      http: TestBed.inject(HttpTestingController),
      client: TestBed.inject(HttpClient),
      navigate,
    };
  }

  function sessaoAberta() {
    localStorage.setItem('portaria_token', 'tok-1');
    localStorage.setItem('portaria_info', JSON.stringify({ nome: 'P', turno: 'Diurno', id_condominio: 7 }));
    localStorage.setItem('portaria_device_token', 'dev-1');
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('quem pediu aoSair é avisado antes de o token sair; erro dele não segura a saída; tirado, não é mais avisado', () => {
    sessaoAberta();
    const { auth, http } = build();
    const viu: Array<string | null> = [];
    const tirar = auth.aoSair(() => viu.push(auth.token));
    auth.aoSair(() => {
      throw new Error('falhou');
    });
    auth.logout();
    expect(viu).toEqual(['tok-1']);
    expect(auth.isLoggedIn()).toBe(false);
    http.expectOne(URL).flush({});
    tirar();
    sessaoAberta();
    auth.logout();
    expect(viu).toEqual(['tok-1']);
    http.match(URL).forEach((r) => r.flush({}));
  });

  it('manda o POST com o token da sessão e sai na hora, sem esperar a resposta', () => {
    sessaoAberta();
    const { auth, http, navigate } = build();
    auth.logout();

    const req = http.expectOne(URL);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Authorization')).toBe('Bearer tok-1');
    // Ainda sem resposta: a tela já saiu.
    expect(localStorage.getItem('portaria_token')).toBeNull();
    expect(localStorage.getItem('portaria_info')).toBeNull();
    expect(localStorage.getItem('portaria_device_token')).toBeNull();
    expect(auth.isLoggedIn()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login']);
    req.flush({ success: true });
    http.verify();
  });

  it('sem rede: o erro é ignorado e a saída acontece igual', () => {
    sessaoAberta();
    const { auth, http, navigate } = build();
    expect(() => {
      auth.logout();
      http.expectOne(URL).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    }).not.toThrow();
    expect(localStorage.getItem('portaria_token')).toBeNull();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('API sem resposta: desiste em 3 s', () => {
    jest.useFakeTimers();
    sessaoAberta();
    const { auth, http } = build();
    auth.logout();
    const req = http.expectOne(URL);
    jest.advanceTimersByTime(2_999);
    expect(req.cancelled).toBe(false);
    jest.advanceTimersByTime(1);
    expect(req.cancelled).toBe(true);
  });

  it('401 na própria rota de logout não dispara outro logout (sem laço)', () => {
    sessaoAberta();
    const { auth, http, navigate } = build();
    auth.logout();
    http.expectOne(URL).flush({ message: 'Sessão encerrada.' }, { status: 401, statusText: 'Unauthorized' });
    http.expectNone(URL);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('sem sessão no storage: não chama a API, só volta ao login', () => {
    const { auth, http, navigate } = build();
    auth.logout();
    http.expectNone(URL);
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });

  it('401 de outra rota (sessão já morta): sai sem chamar o logout-portaria', () => {
    sessaoAberta();
    const { http, client, navigate } = build();
    client.get('/api/qualquer').subscribe({ error: () => undefined });
    http.expectOne('/api/qualquer').flush({ message: 'Sessão encerrada.' }, { status: 401, statusText: 'Unauthorized' });
    http.expectNone(URL);
    expect(localStorage.getItem('portaria_token')).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
