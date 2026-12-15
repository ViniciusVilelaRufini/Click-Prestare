import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { appRoutes } from '../app.routes';
import { SidebarComponent } from '../shell/sidebar.component';
import { InterfoneStore } from '../interfone/interfone.store';
import { AuthService } from '../auth/auth.service';
import { ThemeService } from '../shared/theme.service';
import { DeliveryApi } from './delivery.service';
import { ATENDIMENTOS, DeliveryApiStub, TOKEN_SINDICO, INTERFONE_INATIVO } from './delivery.testing';
import { DeliveryPageComponent } from './delivery-page.component';
import { DeliveryStore } from './delivery.store';

describe('DeliveryPageComponent', () => {
  let fixture: ComponentFixture<DeliveryPageComponent>;
  let authInfo: any;
  // varredura 30/11: o papel vem do token (typeAccess), não do turno de authInfo.
  let tokenAtual: string | null;
  let api: DeliveryApiStub;

  beforeEach(async () => {
    jest.useFakeTimers();
    authInfo = { id_condominio: 1, nome: 'Síndico', turno: 'Síndico' };
    tokenAtual = TOKEN_SINDICO;
    await TestBed.configureTestingModule({
      imports: [DeliveryPageComponent],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: AuthService, useValue: { porteiroInfo: () => authInfo, get token() { return tokenAtual; } } },
        { provide: ThemeService, useValue: { isLight: signal(false), toggleTheme: jest.fn() } },
        { provide: InterfoneStore, useValue: { ativo: signal(false) } },
        { provide: DeliveryApi, useClass: DeliveryApiStub },
        ...INTERFONE_INATIVO,
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DeliveryPageComponent);
    api = TestBed.inject(DeliveryApi) as unknown as DeliveryApiStub;
    fixture.detectChanges();
  });

  afterEach(() => jest.useRealTimers());

  const store = () => fixture.debugElement.injector.get(DeliveryStore);
  const aba = (texto: string) => (Array.from(fixture.nativeElement.querySelectorAll('[role="tab"]')) as HTMLButtonElement[])
    .find((b) => b.textContent?.includes(texto))!;

  it('inclui Delivery no menu e rota protegida no shell', () => {
    const rota = appRoutes
      .find((r) => r.children?.some((c) => c.path === 'delivery'))
      ?.children?.find((r) => r.path === 'delivery');
    const sidebar = TestBed.runInInjectionContext(() => new SidebarComponent());
    expect(rota?.loadComponent).toBeDefined();
    expect(sidebar.menu.flatMap((g) => g.items)).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Delivery', path: '/delivery' })]),
    );
  });

  it('marca a aba ativa e troca o conteúdo', () => {
    expect(aba('Fila').getAttribute('aria-selected')).toBe('true');
    expect(fixture.nativeElement.textContent).toContain('Pizzaria Central');
    aba('Entregadores').click();
    fixture.detectChanges();
    expect(aba('Fila').getAttribute('aria-selected')).toBe('false');
    expect(aba('Entregadores').getAttribute('aria-selected')).toBe('true');
    expect(fixture.nativeElement.textContent).toContain('Novo entregador');
  });

  it('esconde histórico do porteiro', () => {
    authInfo = { id_condominio: 1, nome: 'Porteiro', turno: 'Noturno' };
    tokenAtual = null;
    fixture.detectChanges();
    expect(aba('Histórico')).toBeUndefined();
  });

  it('atualiza a fila a cada 20 s só na aba Fila', () => {
    const chamadas = api.listAtivos.mock.calls.length;
    jest.advanceTimersByTime(20_000);
    expect(api.listAtivos.mock.calls.length).toBe(chamadas + 1);
    store().trocarAba('entregadores');
    jest.advanceTimersByTime(20_000);
    expect(api.listAtivos.mock.calls.length).toBe(chamadas + 1);
  });

  it('painel "Autoatendimento no portão" fica no topo da página e some para quem não é síndico', () => {
    // Remonta a página com a sessão sem typeAccess: o papel é lido na criação do painel.
    tokenAtual = null;
    api.lerConfigEntrega.mockClear();
    fixture = TestBed.createComponent(DeliveryPageComponent);
    fixture.detectChanges();
    const painel = fixture.nativeElement.querySelector('app-delivery-autoatendimento') as HTMLElement;
    expect(painel).not.toBeNull();
    // Sessão sem typeAccess de síndico no token: nada aparece.
    expect(painel.textContent?.trim()).toBe('');
    expect(api.lerConfigEntrega).not.toHaveBeenCalled();
  });

  it('mostra erro com botão de fechar', () => {
    store().erro.set('Falhou');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Falhou');
    (fixture.nativeElement.querySelector('[aria-label="Fechar aviso"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Falhou');
  });

  it('aba Hoje existe para o porteiro e abrir carrega as de hoje', () => {
    authInfo = { id_condominio: 1, nome: 'Porteiro', turno: 'Noturno' };
    tokenAtual = null;
    fixture.detectChanges();
    expect(aba('Hoje')).toBeDefined();
    aba('Hoje').click();
    fixture.detectChanges();
    expect(api.listHoje).toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Nenhuma entrega encerrada hoje.');
  });

  it('?registrar=1 abre o registro e limpa o parâmetro', async () => {
    const { ActivatedRoute, Router } = await import('@angular/router');
    const rota = TestBed.inject(ActivatedRoute);
    jest.spyOn(rota.snapshot, 'queryParamMap', 'get').mockReturnValue({ get: (k: string) => (k === 'registrar' ? '1' : null) } as any);
    const router = TestBed.inject(Router);
    const nav = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(DeliveryPageComponent);
    fixture.detectChanges();
    expect(fixture.debugElement.injector.get(DeliveryStore).registrando()).toBe(true);
    expect(nav).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { registrar: null }, replaceUrl: true }));
  });

  describe('?atendimento= (vindo do painel)', () => {
    async function abrirCom(id: string) {
      const { ActivatedRoute, Router } = await import('@angular/router');
      const rota = TestBed.inject(ActivatedRoute);
      jest.spyOn(rota.snapshot, 'queryParamMap', 'get').mockReturnValue({ get: (k: string) => (k === 'atendimento' ? id : null) } as any);
      const nav = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      fixture = TestBed.createComponent(DeliveryPageComponent);
      fixture.detectChanges();
      return nav;
    }

    it('na fila ativa: seleciona o atendimento e limpa o parâmetro', async () => {
      const nav = await abrirCom('2');
      expect(store().aba()).toBe('fila');
      expect(store().selecionado()?.id).toBe(2);
      expect(nav).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { atendimento: null }, replaceUrl: true }));
    });

    it('fora da fila: troca para a aba Hoje e abre lá', async () => {
      const encerrada = { ...ATENDIMENTOS[0], id: 40, status: 'CONCLUIDA' as const, concluido_em: '2026-09-27T13:00:00.000Z' };
      api.listHoje.mockReturnValue(of([encerrada]));
      await abrirCom('40');
      fixture.detectChanges();
      expect(store().aba()).toBe('hoje');
      expect(store().abertoHoje()?.id).toBe(40);
      expect(store().selecionado()).toBeNull();
      expect(fixture.nativeElement.textContent).toContain('Desfecho');
    });

    it('nem na fila nem em Hoje: fica na aba Hoje sem nada aberto', async () => {
      await abrirCom('999');
      expect(store().aba()).toBe('hoje');
      expect(store().abertoHoje()).toBeNull();
    });
  });
});
