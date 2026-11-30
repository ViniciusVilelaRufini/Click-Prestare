import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { ApartamentosPageComponent } from './apartamentos-page.component';
import { ApartamentosApi } from './apartamentos.service';
import { VagasApi } from './vagas.service';
import { MoradoresApi } from '../moradores/moradores.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

describe('ApartamentosPage — vazio com busca', () => {
  function build() {
    TestBed.configureTestingModule({
      imports: [ApartamentosPageComponent],
      providers: [
        { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
        { provide: VagasApi, useValue: {} },
        { provide: MoradoresApi, useValue: {} },
        { provide: HttpClient, useValue: { get: jest.fn(() => of([])) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }) } },
      ],
    });
    const f = TestBed.createComponent(ApartamentosPageComponent);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  afterEach(() => TestBed.resetTestingModule());

  it('sem busca: "Nenhum apartamento cadastrado"', () => {
    const { el } = build();
    expect(el.textContent).toContain('Nenhum apartamento cadastrado');
  });

  it('com busca sem resultado: cita o termo', () => {
    const { f, el } = build();
    f.componentInstance.search.set('b 104');
    f.componentInstance.carregar();
    f.detectChanges();
    expect(el.textContent).toContain('Nenhum resultado para "b 104"');
    expect(el.textContent).not.toContain('Nenhum apartamento cadastrado');
  });
});
