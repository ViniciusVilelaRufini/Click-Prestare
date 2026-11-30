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

/** Varredura 30/11: "Vincular síndico" é do síndico (a API recusa o porteiro), então o botão some para os demais. */
describe('MoradoresPageComponent — botão Síndico como morador', () => {
  afterEach(() => TestBed.resetTestingModule());

  function build(token: string | null) {
    TestBed.configureTestingModule({
      imports: [MoradoresPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: VeiculosApi, useValue: {} },
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token } },
        { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn() } },
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
      ],
    });
    const fixture = TestBed.createComponent(MoradoresPageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const tem = (el: HTMLElement) => el.textContent?.includes('Síndico como morador') && !!el.querySelector('button[title^="Cadastrar um síndico"]');

  it('porteiro (mesmo com turno "Síndico", sem typeAccess no token) não vê o botão', () => {
    expect(tem(build(null))).toBe(false);
  });

  it('síndico vê o botão', () => {
    expect(tem(build(`x.${btoa(JSON.stringify({ typeAccess: 'Sindico' }))}.y`))).toBe(true);
  });
});
