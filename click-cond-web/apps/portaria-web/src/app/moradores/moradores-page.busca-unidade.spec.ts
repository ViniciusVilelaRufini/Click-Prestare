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

/** "b 104", "b104" e "Bloco B 104" acham o morador do bloco B, apto 104. */
describe('Moradores — busca por bloco + apartamento', () => {
  const ana: any = { id: 1, nome: 'Ana', tipo: 'proprietario', bloco: 'Bloco B', apartamento: '104' };
  const caio: any = { id: 2, nome: 'Caio', tipo: 'proprietario', bloco: 'Bloco C', apartamento: '104' };
  let tela: MoradoresPageComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([ana, caio])) } },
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
  });
  afterEach(() => TestBed.resetTestingModule());

  it.each(['b 104', 'b104', 'Bloco B 104'])('"%s" acha só a Ana', (t) => {
    tela.search.set(t);
    expect(tela.moradoresFiltrados().map((m) => m.nome)).toEqual(['Ana']);
  });
});
