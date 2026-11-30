import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { MoradoresPageComponent } from './moradores-page.component';
import { MoradoresApi } from './moradores.service';
import { VeiculosApi } from './veiculos.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from '../shared/toast.service';

/**
 * Lista mascarada: o filtro local só vê os 4 finais do CPF. Termo com 3+
 * dígitos vai ao servidor (debounce 300 ms) e soma ao filtro local.
 */
describe('Moradores — busca por documento no servidor', () => {
  let api: any;
  let tela: MoradoresPageComponent;
  const ana: any = { id: 1, nome: 'Ana', documento: '***.***.*88-52', tipo: 'proprietario' };
  const caio: any = { id: 2, nome: 'Caio', documento: '***.***.*11-22', tipo: 'proprietario' };

  beforeEach(() => {
    jest.useFakeTimers();
    api = { list: jest.fn((termo?: string) => of(termo ? [ana] : [caio])) };
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: api },
        { provide: VeiculosApi, useValue: {} },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: null } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    tela = fixture.componentInstance;
    tela.carregar();
    fixture.detectChanges();
    api.list.mockClear();
  });
  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it("'453' chama list('453') depois de 300 ms e mostra a pessoa", () => {
    tela.search.set('453');
    TestBed.tick?.();
    jest.advanceTimersByTime(299);
    expect(api.list).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(api.list).toHaveBeenCalledWith('453');
    expect(tela.moradoresFiltrados().map((m) => m.nome)).toEqual(['Ana']);
  });

  it("'453.466' vai ao servidor como digitado", () => {
    tela.search.set('453.466');
    TestBed.tick?.();
    jest.advanceTimersByTime(300);
    expect(api.list).toHaveBeenCalledWith('453.466');
    expect(tela.moradoresFiltrados().map((m) => m.nome)).toEqual(['Ana']);
  });

  it('nome continua filtrando localmente, sem ir ao servidor', () => {
    tela.search.set('caio');
    TestBed.tick?.();
    jest.advanceTimersByTime(1000);
    expect(api.list).not.toHaveBeenCalled();
    expect(tela.moradoresFiltrados().map((m) => m.nome)).toEqual(['Caio']);
  });
});
