import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { ConfiguracoesPageComponent } from './configuracoes-page.component';
import { AuthService } from '../auth/auth.service';
import { ConfirmService } from '../shared/confirm.service';
import { API_BASE } from '../shared/api.config';
import { executarComando } from '../ajuda/tela/comandos-tela';

const URL_ATUAL = `${API_BASE}/condominios/1/suporte/tela/atual`;
const URL_PATCH = `${API_BASE}/condominios/1/suporte/tela/acesso-direto`;

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const SINDICO = jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' });
const FUNCIONARIO = jwt({ sub: 20, nome: 'Func', id_condominio: 1, typeAccess: 'Funcionario' });

describe('ConfiguracoesPageComponent — acesso direto da Prestare à tela', () => {
  let http: HttpTestingController;

  afterEach(() => TestBed.resetTestingModule());

  function render(token: string) {
    TestBed.configureTestingModule({
      imports: [ConfiguracoesPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            porteiroInfo: signal({ nome: 'Ana', turno: 'Síndico', id_condominio: 1 }),
            condominioNome: signal('Residencial Demo'),
            token,
            alterarSenha: jest.fn(),
          },
        },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ConfiguracoesPageComponent);
    fixture.detectChanges();
    fixture.componentInstance.currentTab.set('regras');
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  const chave = (el: HTMLElement) => el.querySelector('button[data-acesso-direto-switch]') as HTMLButtonElement | null;
  const atual = () => http.match((r) => r.url === URL_ATUAL);

  it('síndico vê a chave com o estado vindo da API', () => {
    const { fixture, el } = render(SINDICO);
    http.expectOne({ method: 'GET', url: URL_ATUAL }).flush({ sessao: null, acesso_direto: true });
    fixture.detectChanges();
    expect(el.textContent).toContain('Permitir que a Prestare acesse a tela sem pedir');
    expect(chave(el)?.getAttribute('aria-checked')).toBe('true');
  });

  it('o texto de apoio: ver e usar (mouse e teclado) o console e o computador, faixa com Encerrar, auditoria e o caminho do porteiro', () => {
    const { fixture, el } = render(SINDICO);
    http.expectOne({ method: 'GET', url: URL_ATUAL }).flush({ sessao: null, acesso_direto: false });
    fixture.detectChanges();
    const apoio = (el.querySelector('[data-acesso-direto-apoio]')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(apoio).toContain('ver e usar (mouse e teclado) o console e o computador da portaria');
    expect(apoio).toContain('faixa "Suporte da Prestare…"');
    expect(apoio).toContain('botão Encerrar');
    expect(apoio).toContain('auditoria');
    // Os nomes de verdade da tela: botão "Ajuda" do console e, no chat, "Deixar o suporte ver a tela".
    expect(apoio).toContain('botão Ajuda');
    expect(apoio).toContain('"Deixar o suporte ver a tela"');
    expect(apoio).not.toContain('Pedir ajuda');
  });

  it('a Prestare vendo a tela não aciona a chave: a seção é bloqueada e o comando clicar é recusado', () => {
    const { fixture, el } = render(SINDICO);
    http.expectOne({ method: 'GET', url: URL_ATUAL }).flush({ sessao: null, acesso_direto: true });
    fixture.detectChanges();
    const botao = chave(el)!;
    expect(botao.closest('section')!.hasAttribute('data-tela-bloqueado')).toBe(true);
    if (!botao.isConnected) document.body.appendChild(el);
    expect(executarComando('clicar', botao, undefined)).toBe(false);
    fixture.detectChanges();
    http.expectNone((r) => r.url === URL_PATCH);
    expect(botao.getAttribute('aria-checked')).toBe('true');
  });

  it('quem não é síndico não vê a chave nem consulta', () => {
    const { el } = render(FUNCIONARIO);
    expect(atual()).toHaveLength(0);
    expect(chave(el)).toBeNull();
    expect(el.textContent).not.toContain('acesse a tela sem pedir');
  });

  it('desligar envia PATCH ligado:false e mostra desligado', () => {
    const { fixture, el } = render(SINDICO);
    http.expectOne({ method: 'GET', url: URL_ATUAL }).flush({ sessao: null, acesso_direto: true });
    fixture.detectChanges();
    chave(el)!.click();
    const req = http.expectOne({ method: 'PATCH', url: URL_PATCH });
    expect(req.request.body).toEqual({ ligado: false });
    req.flush({ ok: true });
    fixture.detectChanges();
    expect(chave(el)?.getAttribute('aria-checked')).toBe('false');
  });

  it('volta ao valor anterior se a API recusar', () => {
    const { fixture, el } = render(SINDICO);
    http.expectOne({ method: 'GET', url: URL_ATUAL }).flush({ sessao: null, acesso_direto: true });
    fixture.detectChanges();
    chave(el)!.click();
    http.expectOne({ method: 'PATCH', url: URL_PATCH }).flush({ message: 'x' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(chave(el)?.getAttribute('aria-checked')).toBe('true');
    expect(el.querySelector('[data-acesso-direto-erro]')).not.toBeNull();
  });
});
