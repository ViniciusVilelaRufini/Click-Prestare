import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { SomInterfoneConfigComponent } from './som-interfone-config.component';
import { ConfiguracoesPageComponent } from '../configuracoes-page.component';
import { AuthService } from '../../auth/auth.service';
import { ConfirmService } from '../../shared/confirm.service';
import { CHAVE_VOLUME_TOQUE, ToqueInterfone } from '../../interfone/toque';
import { PwaInstalacaoService } from '../../core/pwa-instalacao.service';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const SINDICO = jwt({ sub: 7, id_condominio: 1, typeAccess: 'Sindico' });
const PORTEIRO = jwt({ sub: 3, id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });

class ToqueFalso {
  bloqueado = signal(false);
  volume = signal(1);
  saidaId = signal('');
  testar = jest.fn();
  definirVolume = jest.fn((v: number) => this.volume.set(v));
  definirSaida = jest.fn(async (id: string) => this.saidaId.set(id));
  suportaSaida = jest.fn(() => true);
}

describe('SomInterfoneConfigComponent', () => {
  let toque: ToqueFalso;
  let pwa: { disponivel: ReturnType<typeof signal<boolean>>; instalado: ReturnType<typeof signal<boolean>>; instalar: jest.Mock };

  function render(suportaSaida = true) {
    toque = new ToqueFalso();
    toque.suportaSaida.mockReturnValue(suportaSaida);
    pwa = { disponivel: signal(false), instalado: signal(false), instalar: jest.fn(async () => true) };
    TestBed.configureTestingModule({
      imports: [SomInterfoneConfigComponent],
      providers: [
        { provide: ToqueInterfone, useValue: toque },
        { provide: PwaInstalacaoService, useValue: pwa },
      ],
    });
    const fixture = TestBed.createComponent(SomInterfoneConfigComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  afterEach(() => TestBed.resetTestingModule());

  it('Testar som toca o toque atual', () => {
    const { el } = render();
    (el.querySelector('[data-teste="testar-som"]') as HTMLButtonElement).click();
    expect(toque.testar).toHaveBeenCalled();
  });

  it('status Som ativado / Som bloqueado acompanha o toque', () => {
    const { fixture, el } = render();
    expect(el.querySelector('[data-teste="estado-som"]')!.textContent).toContain('Som ativado');
    toque.bloqueado.set(true);
    fixture.detectChanges();
    expect(el.querySelector('[data-teste="estado-som"]')!.textContent).toContain('Som bloqueado');
  });

  it('volume grava pelo toque (fração de 0 a 1)', () => {
    const { el } = render();
    const r = el.querySelector('[data-teste="volume-toque"]') as HTMLInputElement;
    r.value = '40';
    r.dispatchEvent(new Event('input'));
    expect(toque.definirVolume).toHaveBeenCalledWith(0.4);
  });

  it('saída de áudio aparece quando o navegador suporta e some quando não', () => {
    expect(render(true).el.querySelector('[data-teste="saida-audio"]')).not.toBeNull();
    TestBed.resetTestingModule();
    expect(render(false).el.querySelector('[data-teste="saida-audio"]')).toBeNull();
  });

  it('lista microfone, câmera e notificações com Permitir quando não concedido', () => {
    const { el } = render();
    for (const k of ['microphone', 'camera', 'notifications']) {
      const li = el.querySelector(`[data-teste="permissao-${k}"]`)!;
      expect(li).not.toBeNull();
      expect(li.textContent).toContain('Permitir');
    }
  });

  it('botão Instalar só com beforeinstallprompt disponível e instala ao clicar; traz o passo a passo', () => {
    const { fixture, el } = render();
    expect(el.querySelector('[data-teste="instalar-app"]')).toBeNull();
    expect(el.querySelector('[data-teste="passo-a-passo"]')!.textContent).toContain('Configurações do site');
    pwa.disponivel.set(true);
    fixture.detectChanges();
    (el.querySelector('[data-teste="instalar-app"]') as HTMLButtonElement).click();
    expect(pwa.instalar).toHaveBeenCalled();
  });
});

describe('ConfiguracoesPageComponent — aba Som do interfone', () => {
  afterEach(() => TestBed.resetTestingModule());
  function render(token: string, turno: string | null) {
    TestBed.configureTestingModule({
      imports: [ConfiguracoesPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'Ana', turno, id_condominio: 1 }), condominioNome: signal('X'), token, alterarSenha: jest.fn() } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    const fixture = TestBed.createComponent(ConfiguracoesPageComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it.each([[SINDICO, 'Síndico'], [PORTEIRO, 'Manhã']])('porteiro e síndico veem a aba e ao clicar abrem o conteúdo', (token, turno) => {
    const { fixture, el } = render(token, turno);
    const aba = el.querySelector('button[data-aba-som]') as HTMLButtonElement;
    expect(aba.textContent).toContain('Som do interfone');
    aba.click();
    fixture.detectChanges();
    expect(el.querySelector('app-som-interfone-config')).not.toBeNull();
  });

  it('outros logins (funcionário do QR) não veem a aba', () => {
    const { el } = render(jwt({ sub: 20, id_condominio: 1, typeAccess: 'Funcionario' }), null);
    expect(el.querySelector('button[data-aba-som]')).toBeNull();
  });
});

describe('ToqueInterfone — volume salvo', () => {
  afterEach(() => {
    localStorage.removeItem(CHAVE_VOLUME_TOQUE);
    TestBed.resetTestingModule();
  });
  it('definirVolume guarda no localStorage e o próximo toque lê', () => {
    TestBed.configureTestingModule({});
    TestBed.inject(ToqueInterfone).definirVolume(0.3);
    expect(localStorage.getItem(CHAVE_VOLUME_TOQUE)).toBe('0.3');
    TestBed.resetTestingModule();
    expect(TestBed.inject(ToqueInterfone).volume()).toBe(0.3);
  });
});
