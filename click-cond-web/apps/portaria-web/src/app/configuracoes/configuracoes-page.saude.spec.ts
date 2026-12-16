import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { ConfiguracoesPageComponent } from './configuracoes-page.component';
import { AuthService } from '../auth/auth.service';
import { ConfirmService } from '../shared/confirm.service';
import { TEXTO_PARA_QUE_SERVE } from '../saude/saude-page.component';

/** Dono 16/12: "Saúde do condomínio" saiu do menu e virou uma aba de Configurações (porteiro e síndico). */

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}

const SINDICO = jwt({ sub: 7, nome: 'Síndico', id_condominio: 1, typeAccess: 'Sindico' });

describe('ConfiguracoesPageComponent — aba Saúde do condomínio', () => {
  afterEach(() => TestBed.resetTestingModule());

  function render(opts: { token?: string; turno: string; aba?: string }) {
    TestBed.configureTestingModule({
      imports: [ConfiguracoesPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(opts.aba ? { aba: opts.aba } : {}) } },
        },
        {
          provide: AuthService,
          useValue: {
            porteiroInfo: signal({ nome: 'Ana', turno: opts.turno, id_condominio: 1 }),
            condominioNome: signal('Residencial Demo'),
            token: opts.token ?? null,
            alterarSenha: jest.fn(),
          },
        },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    const fixture = TestBed.createComponent(ConfiguracoesPageComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, tela: fixture.componentInstance };
  }

  it('porteiro vê a aba Saúde do condomínio (além de Segurança e Perfil)', () => {
    const { el } = render({ turno: 'Noturno' });
    expect(el.querySelector('[data-aba-saude]')?.textContent).toContain('Saúde do condomínio');
  });

  it('síndico vê a aba Saúde do condomínio', () => {
    const { el } = render({ token: SINDICO, turno: 'Síndico' });
    expect(el.querySelector('[data-aba-saude]')).not.toBeNull();
  });

  it('?aba=saude abre direto na aba, com o "para que serve" e sem o cabeçalho de página', () => {
    const { el, tela } = render({ turno: 'Noturno', aba: 'saude' });
    expect(tela.abaAtual()).toBe('saude');
    const pagina = el.querySelector('app-saude-page') as HTMLElement;
    expect(pagina).not.toBeNull();
    expect(pagina.querySelector('[data-teste="saude-para-que"]')?.textContent).toContain(TEXTO_PARA_QUE_SERVE);
    expect(pagina.querySelector('h1')).toBeNull();
    expect(pagina.textContent).not.toContain('Voltar ao Dashboard');
  });

  it('porteiro não vê o interruptor da conferência noturna na aba (é do síndico)', () => {
    const { el } = render({ turno: 'Noturno', aba: 'saude' });
    expect(el.querySelector('button[data-varredura-switch]')).toBeNull();
  });
});
