import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { PrestadoresPageComponent } from './prestadores-page.component';
import { PrestadoresApi } from './prestadores.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConsentimentosApi } from '../core/consentimentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/**
 * Revisão final (W2): "Prestadores com acesso" vem com o CPF mascarado e o
 * filtro local só achava pelos 4 finais. Com 3+ dígitos o termo vai ao
 * servidor (a mesma busca de Visitantes) e quem ele achar aparece.
 */
describe('PrestadoresPageComponent — busca por dígitos do documento', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("'453' acha o prestador com o CPF mascarado", () => {
    const ana = { id: 1, id_pessoa: 10, nome: 'Ana Eletricista', doc_identificacao: '***.***.*88-52', is_prestador: 1 };
    const beto = { id: 2, id_pessoa: 11, nome: 'Beto Pintor', doc_identificacao: '***.***.*11-22', is_prestador: 1 };
    const listarPessoas = jest.fn((termo?: string) => of(termo === '453' ? [ana] : [ana, beto]));
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        { provide: PrestadoresApi, useValue: { list: () => of([]) } },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro: () => of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn() } },
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'X', turno: 'Diurno', id_condominio: 1 }), token: null } },
      ],
    });
    const fixture = TestBed.createComponent(PrestadoresPageComponent);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;
    cmp.search.set('453');
    fixture.detectChanges();
    expect(cmp.prestadoresAcesso()).toEqual([]);
    jest.advanceTimersByTime(300);
    expect(listarPessoas).toHaveBeenCalledWith('453');
    expect(cmp.prestadoresAcesso().map((p) => p.nome)).toEqual(['Ana Eletricista']);
  });
});
