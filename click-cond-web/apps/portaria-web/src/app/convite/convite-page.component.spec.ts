import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ConvitePageComponent } from './convite-page.component';
import { API_BASE } from '../shared/api.config';
import { ThemeService } from '../shared/theme.service';
import { appRoutes } from '../app.routes';

describe('ConvitePageComponent — token público', () => {
  function build(params: Record<string, string>, query: Record<string, string>) {
    TestBed.configureTestingModule({
      imports: [ConvitePageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap(params),
              queryParamMap: convertToParamMap(query),
            },
          },
        },
        { provide: ThemeService, useValue: { isLight: signal(false) } },
      ],
    });
    return {
      component: TestBed.createComponent(ConvitePageComponent).componentInstance,
      http: TestBed.inject(HttpTestingController),
    };
  }

  beforeEach(() => sessionStorage.clear());
  afterEach(() => TestBed.resetTestingModule());

  it('aceita o token vindo da query na raiz pública', () => {
    const { component, http } = build({}, { convite: 'token-query' });

    component.ngOnInit();

    const request = http.expectOne(`${API_BASE}/convites/publico/token-query`);
    request.flush({ condominio: 'Edifício Demo', unidade: '101', is_prestador: false });
  });

  it('tira o token da barra de endereço depois de ler (o F5 segue abrindo o mesmo convite)', () => {
    const troca = jest.spyOn(history, 'replaceState');
    const { component, http } = build({ token: 'token-rota' }, {});
    component.ngOnInit();
    http.expectOne(`${API_BASE}/convites/publico/token-rota`).flush({ condominio: 'Edifício Demo', unidade: '101', is_prestador: false });
    expect(troca).toHaveBeenCalledWith(history.state, '', '/convite');
    troca.mockRestore();

    // recarga: a rota já não traz o token, a cópia da aba traz
    TestBed.resetTestingModule();
    const recarga = build({}, {});
    recarga.component.ngOnInit();
    recarga.http.expectOne(`${API_BASE}/convites/publico/token-rota`).flush({ condominio: 'Edifício Demo', unidade: '101', is_prestador: false });
  });

  it('prioriza o token da rota quando rota e query existem', () => {
    const { component, http } = build({ token: 'token-rota' }, { convite: 'token-query' });

    component.ngOnInit();

    const request = http.expectOne(`${API_BASE}/convites/publico/token-rota`);
    request.flush({ condominio: 'Edifício Demo', unidade: '101', is_prestador: false });
  });

  it('abre a página pública ao navegar para a raiz com ?convite=', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(appRoutes),
        { provide: ThemeService, useValue: { isLight: signal(false) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const http = TestBed.inject(HttpTestingController);

    const component = await harness.navigateByUrl('/?convite=token-raiz', ConvitePageComponent);

    const request = http.expectOne(`${API_BASE}/convites/publico/token-raiz`);
    request.flush({ condominio: 'Edifício Demo', unidade: '101', is_prestador: false });
    expect(component).toBeInstanceOf(ConvitePageComponent);
  });
});
