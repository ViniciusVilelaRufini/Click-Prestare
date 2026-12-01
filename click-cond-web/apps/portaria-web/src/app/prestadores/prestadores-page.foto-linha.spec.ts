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
 * O cartão do cadastro de prestadores usa o mesmo bloco de foto dos Últimos
 * eventos do Dashboard (.ps-ev-foto em degradê dentro de .ps-foto-linha),
 * não mais o avatar redondo. Sem foto, fica a inicial no bloco tingido.
 */
describe('PrestadoresPageComponent — foto do cartão no padrão dos eventos', () => {
  function render(lista: unknown[]) {
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        { provide: PrestadoresApi, useValue: { list: jest.fn(() => of(lista)), clearFoto: jest.fn() } },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas: () => of([]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro: () => of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'X', turno: 'Diurno', id_condominio: 1 }), token: null } },
      ],
    });
    const fixture = TestBed.createComponent(PrestadoresPageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('com foto: bloco .ps-ev-foto com a imagem e a inicial por baixo, sem avatar redondo', () => {
    const el = render([{ id: 1, nome: 'eletricista Zé', telefone: null, categorias: '', id_condominio: 1, foto_pessoa: 'data:image/jpeg;base64,AAAA' }]);
    const cab = el.querySelector('.ps-foto-linha') as HTMLElement;
    expect(cab).toBeTruthy();
    expect(cab.querySelector('.ps-ev-foto img')).toBeTruthy();
    expect(cab.querySelector('.ps-ev-ini')?.textContent?.trim()).toBe('E');
    expect(el.querySelector('.ps-panel .ps-avatar')).toBeNull();
  });

  it('sem foto: só a inicial no bloco', () => {
    const el = render([{ id: 2, nome: 'Jardineiro', telefone: null, categorias: '', id_condominio: 1, foto_pessoa: null }]);
    const bloco = el.querySelector('.ps-foto-linha .ps-ev-foto') as HTMLElement;
    expect(bloco.querySelector('img')).toBeNull();
    expect(bloco.querySelector('.ps-ev-ini')?.textContent?.trim()).toBe('J');
  });
});
