import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { ConfiguracoesPageComponent, TEXTO_VARREDURA } from './configuracoes-page.component';
import { AuthService } from '../auth/auth.service';
import { ConfirmService } from '../shared/confirm.service';
import { API_BASE } from '../shared/api.config';

/**
 * Decisão do dono 2 (16/12), R16: a conferência noturna das fotos vem ligada e o síndico pode desligar em
 * Configurações. O porteiro não vê o interruptor (a API devolveria 403 ao PATCH).
 */

const URL_VARREDURA = `${API_BASE}/condominios/1/saude/varredura`;

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const SINDICO = jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' });
const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Síndico', tipo_sub: 'funcionario_portaria' });

describe('ConfiguracoesPageComponent — conferência noturna das fotos', () => {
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
    fixture.componentInstance.currentTab.set('saude');
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, tela: fixture.componentInstance };
  }

  const chave = (el: HTMLElement) => el.querySelector('button[data-varredura-switch]') as HTMLButtonElement | null;

  async function estabilizar(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) {
    await Promise.resolve();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function carregar(fixture: { detectChanges(): void }, ligada: boolean, ultima: string | null = '2026-12-15T07:05:00.000Z') {
    http.expectOne({ method: 'GET', url: URL_VARREDURA }).flush({ ligada, ultimaVarreduraEm: ultima });
    fixture.detectChanges();
  }

  it('cartão só para síndico, com o texto, o estado e a última conferência', () => {
    const { fixture, el } = render(SINDICO);
    carregar(fixture, true);
    expect(el.textContent).toContain('Conferência noturna das fotos');
    expect(el.textContent).toContain(TEXTO_VARREDURA);
    expect(chave(el)?.getAttribute('aria-checked')).toBe('true');
    // 07:05 UTC = 04:05 de Brasília, 15/12.
    expect(el.querySelector('[data-varredura-ultima]')?.textContent).toContain('Última conferência em 15/12');
  });

  it('cartão mostra TEXTO_VARREDURA com "os rostos guardados para a comparação"', () => {
    const { fixture, el } = render(SINDICO);
    carregar(fixture, true);
    expect(TEXTO_VARREDURA).toContain('os rostos guardados para a comparação');
    expect(el.textContent).toContain('os rostos guardados para a comparação');
  });

  it('porteiro não vê o cartão e a tela nem pergunta', () => {
    const { el } = render(PORTEIRO);
    expect(http.match((r) => r.url === URL_VARREDURA)).toHaveLength(0);
    expect(chave(el)).toBeNull();
    expect(el.textContent).not.toContain('Conferência noturna das fotos');
  });

  it('desligar chama o PATCH e mostra o novo estado', async () => {
    const { fixture, el } = render(SINDICO);
    carregar(fixture, true);
    chave(el)!.click();
    await estabilizar(fixture);
    const req = http.expectOne({ method: 'PATCH', url: URL_VARREDURA });
    expect(req.request.body).toEqual({ ligada: false });
    req.flush({ ligada: false });
    await estabilizar(fixture);
    expect(chave(el)?.getAttribute('aria-checked')).toBe('false');
    expect(el.querySelector('[data-varredura-estado]')?.textContent).toContain('Desligada');
  });

  it('erro volta o valor e mostra a mensagem', async () => {
    const { fixture, el } = render(SINDICO);
    carregar(fixture, true);
    chave(el)!.click();
    await estabilizar(fixture);
    http.expectOne({ method: 'PATCH', url: URL_VARREDURA }).flush({ message: 'Sem permissão.' }, { status: 403, statusText: 'Forbidden' });
    await estabilizar(fixture);
    expect(chave(el)?.getAttribute('aria-checked')).toBe('true');
    expect(el.querySelector('[data-varredura-erro]')?.textContent).toContain('Sem permissão.');
  });

  it('clique enquanto salva não manda de novo', async () => {
    const { fixture, el } = render(SINDICO);
    carregar(fixture, true);
    chave(el)!.click();
    await estabilizar(fixture);
    chave(el)!.click();
    await estabilizar(fixture);
    expect(http.match({ method: 'PATCH', url: URL_VARREDURA })).toHaveLength(1);
  });

  it('sem conferência ainda: diz que ainda não houve', () => {
    const { fixture, el } = render(SINDICO);
    carregar(fixture, true, null);
    expect(el.querySelector('[data-varredura-ultima]')?.textContent).toContain('Ainda não houve conferência');
  });
});
