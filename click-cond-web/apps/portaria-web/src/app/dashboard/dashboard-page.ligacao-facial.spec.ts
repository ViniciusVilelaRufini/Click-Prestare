import { registerLocaleData } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal, ɵfindLocaleData } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { InterfoneApi } from '../interfone/interfone.api';
import { InterfoneStore } from '../interfone/interfone.store';
import { SipVoz } from '../interfone/sip-voz';
import { ToqueInterfone } from '../interfone/toque';
import { InterfoneApiStub, RealtimeStub, SipVozFalso, ToqueFalso } from '../interfone/interfone.testing';
import { DashboardPageComponent } from './dashboard-page.component';

// O template usa o DatePipe em 'pt'; o teste não carrega o app.config.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.assinatura`;
}
const PORTEIRO = jwt({ sub: 3, nome: 'João', id_condominio: 1, turno: 'Manhã', tipo_sub: 'funcionario_portaria' });

/** Task 7b (dono, 11/12): a ligação com o facial fica dentro do painel Liberar, com o cadastro da chamada. */
describe('Dashboard — ligação com o facial dentro do painel Liberar (render)', () => {
  let store: InterfoneStore;
  let sip: SipVozFalso;

  async function abrir() {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: { token: PORTEIRO, porteiroInfo: signal({ nome: 'João', turno: 'Manhã', id_condominio: 1 }) } },
        { provide: InterfoneApi, useClass: InterfoneApiStub },
        { provide: RealtimeService, useClass: RealtimeStub },
        { provide: SipVoz, useClass: SipVozFalso },
        { provide: ToqueInterfone, useClass: ToqueFalso },
      ],
    });
    store = TestBed.inject(InterfoneStore);
    sip = TestBed.inject(SipVoz) as unknown as SipVozFalso;
    store.iniciar();
    const fixture = TestBed.createComponent(DashboardPageComponent);
    const tela = fixture.componentInstance;
    fixture.detectChanges();
    tela.abrirModalLiberar();
    tela.apartamentos.set([{ id: 10, bloco: 'A', apto: '106', fracao: null, id_condominio: 1 }]);
    tela.irParaNovo();
    tela.novoNome.set('Érica Lima');
    tela.novoIdApto.set(10);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const q = (sel: string) => el.querySelector(sel) as HTMLElement | null;
    return { fixture, tela, el, q };
  }

  afterEach(() => {
    store?.parar();
    TestBed.resetTestingModule();
  });

  it('Ligar: a gaveta fica aberta em modo ligação; ao atender, o cadastro abre nela já preenchido e o vídeo é espelhado', async () => {
    const { fixture, tela, el, q } = await abrir();
    const espelhar = jest.spyOn(store, 'espelharVideo');
    (q('[aria-label="Ligar para Facial principal"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(tela.showLiberarModal()).toBe(true);
    expect(q('[data-teste="modo-ligacao"]')).not.toBeNull();
    expect(q('[role="tablist"]')).toBeNull(); // abas e formulário da gaveta somem
    expect(q('#dashboard-novo-nome')).toBeNull();
    const video = q('[data-teste="modo-ligacao"] video') as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(espelhar).toHaveBeenLastCalledWith(video);

    sip.ultima!.atender();
    await fixture.whenStable();
    expect(q('[data-teste="estado-ligacao"]')!.textContent).toContain('Em conversa');
    expect(el.querySelectorAll('[data-teste="cadastro-chamada"]')).toHaveLength(1);
    const nome = q('[data-teste="modo-ligacao"] [data-teste="campo-nome"]') as HTMLInputElement;
    expect(nome.value).toBe('Érica Lima');
    expect(q('[data-teste="unidade-escolhida"]')!.textContent).toContain('Bloco A · Apto 106');
    expect(Array.from(el.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Abrir portão')).toBe(true);
  });

  it('X durante a ligação: a gaveta fecha, a chamada continua e o que foi digitado vai para o painel global', async () => {
    const { fixture, tela, q } = await abrir();
    (q('[aria-label="Ligar para Facial principal"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    sip.ultima!.atender();
    await fixture.whenStable();
    const nome = q('[data-teste="campo-nome"]') as HTMLInputElement;
    nome.value = 'Érica Lima Souza';
    nome.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    (q('[aria-label="Fechar (a ligação continua no painel do interfone)"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(tela.showLiberarModal()).toBe(false);
    expect(store.chamadaNoPainelLiberar()).toBe(false);
    expect(store.emChamada()?.id).toBe(82);
    expect(store.preCadastro()).toMatchObject({ idChamada: 82, dados: { nome: 'Érica Lima Souza', id_apartamento: 10 } });
  });

  it('o facial não atendeu: a gaveta sai do modo ligação e volta ao formulário com o que foi digitado', async () => {
    const { fixture, tela, q } = await abrir();
    (q('[aria-label="Ligar para Facial principal"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    sip.ultima!.acabar({ atendida: false, causa: 'Canceled' });
    await fixture.whenStable();
    expect(tela.showLiberarModal()).toBe(true);
    expect(q('[data-teste="modo-ligacao"]')).toBeNull();
    expect((q('#dashboard-novo-nome') as HTMLInputElement).value).toBe('Érica Lima');
  });
});
