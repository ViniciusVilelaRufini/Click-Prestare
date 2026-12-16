import { registerLocaleData } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal, ɵfindLocaleData } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { RealtimeService } from '../shared/realtime.service';
import { InterfoneApi } from '../interfone/interfone.api';
import { InterfoneStore } from '../interfone/interfone.store';
import { SipVoz } from '../interfone/sip-voz';
import { ToqueInterfone } from '../interfone/toque';
import { Subject, throwError } from 'rxjs';
import { CHAMADA_FACIAL, InterfoneApiStub, RealtimeStub, SipVozFalso, ToqueFalso } from '../interfone/interfone.testing';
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
  let rt: RealtimeStub;
  let api: InterfoneApiStub;

  async function abrir(antes?: () => Promise<void> | void) {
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
    rt = TestBed.inject(RealtimeService) as unknown as RealtimeStub;
    api = TestBed.inject(InterfoneApi) as unknown as InterfoneApiStub;
    store.iniciar();
    await antes?.();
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
    expect(Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Abrir portão')!.closest('[data-tela-bloqueado]')).not.toBeNull(); // a Prestare vendo a tela não abre portão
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

  /** Cadastro de uma chamada de facial anterior (41) com digitação, na janela de 5 min. */
  async function cadastroVelho() {
    rt.emitir('interfone:chamada', CHAMADA_FACIAL);
    await store.atender(41);
    sip.ultima!.atender();
    store.marcarCadastroMexido();
    sip.ultima!.acabar({ atendida: true, causa: 'Terminated' });
  }

  it('Fix wave A1: cadastro velho aberto + a API recusa: a gaveta volta ao formulário Novo e o cadastro velho fica intacto', async () => {
    const { fixture, tela, q } = await abrir(cadastroVelho);
    api.ligarFacial.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 409, error: { motivo: 'facial_offline' } })) as never,
    );
    (q('[aria-label="Ligar para Facial principal"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r, 0));
    await fixture.whenStable();
    expect(store.chamadaNoPainelLiberar()).toBe(false);
    expect(q('[data-teste="modo-ligacao"]')).toBeNull();
    expect((q('#dashboard-novo-nome') as HTMLInputElement).value).toBe('Érica Lima');
    expect(store.cadastro()?.chamada.id).toBe(41);
    expect(tela.showLiberarModal()).toBe(true);
  });

  it('Fix wave A1/A3: cadastro velho com digitação: a gaveta não mostra o cadastro velho; "Iniciar cadastro" abre o desta ligação, preenchido', async () => {
    const { fixture, el, q } = await abrir(cadastroVelho);
    (q('[aria-label="Ligar para Facial principal"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    sip.ultima!.atender();
    await fixture.whenStable();
    expect(store.cadastro()?.chamada.id).toBe(41);
    expect(q('[data-teste="modo-ligacao"] [data-teste="cadastro-chamada"]')).toBeNull();
    const iniciar = q('[data-teste="modo-ligacao"] [data-teste="iniciar-cadastro-ligacao"]') as HTMLButtonElement;
    expect(iniciar).not.toBeNull();
    iniciar.click();
    await fixture.whenStable();
    expect(el.querySelectorAll('[data-teste="cadastro-chamada"]')).toHaveLength(1);
    expect((q('[data-teste="modo-ligacao"] [data-teste="campo-nome"]') as HTMLInputElement).value).toBe('Érica Lima');
  });

  it('Fix wave A3: fechou o cadastro na gaveta com a ligação no ar: "Iniciar cadastro" reabre', async () => {
    const { fixture, el, q } = await abrir();
    (q('[aria-label="Ligar para Facial principal"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    sip.ultima!.atender();
    await fixture.whenStable();
    store.fecharCadastro();
    await fixture.whenStable();
    expect(q('[data-teste="modo-ligacao"]')).not.toBeNull();
    (q('[data-teste="iniciar-cadastro-ligacao"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelectorAll('[data-teste="cadastro-chamada"]')).toHaveLength(1);
  });

  it('aba Novo: "Câmera facial" (B3), rodapé que quebra linha (C2) e textos do prestador (C6)', async () => {
    const { fixture, tela, el, q } = await abrir();
    const textos = Array.from(el.querySelectorAll('button')).map((b) => b.textContent?.trim());
    expect(textos).toContain('Câmera facial');
    expect(textos).not.toContain('Tirar foto');
    expect(q('.ps-drawer-foot')!.classList).toContain('flex-wrap');
    expect((q('#dashboard-novo-nome') as HTMLInputElement).placeholder).toBe('Nome do visitante');
    tela.novoPrestador.set(true);
    tela.novoFoto.set('data:image/png;base64,AAAA');
    await fixture.whenStable();
    expect((q('#dashboard-novo-nome') as HTMLInputElement).placeholder).toBe('Nome do prestador');
    expect(q('label[for="dashboard-novo-consentimento"]')!.textContent).toContain('O prestador autorizou');
  });

  it('C5: enquanto a lista de faciais carrega aparece "Carregando faciais…"', async () => {
    const pendente = new Subject<never>();
    const { fixture, tela, q } = await abrir(() => {
      api.faciaisParaLigar.mockReturnValue(pendente as never);
    });
    tela.irParaCadastrado();
    tela.irParaNovo();
    await fixture.whenStable();
    expect(q('[data-teste="carregando-faciais"]')!.textContent).toContain('Carregando faciais…');
  });
});

