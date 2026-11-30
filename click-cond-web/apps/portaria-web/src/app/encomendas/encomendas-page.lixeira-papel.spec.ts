import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { AuthService } from '../auth/auth.service';
import { EncomendasPageComponent } from './encomendas-page.component';
import { Encomenda, EncomendasApi } from './encomendas.service';

/** Varredura 30/11: excluir encomenda é do síndico (a API recusa o porteiro); a lixeira some para os demais. */
describe('EncomendasPageComponent — lixeira só para o síndico', () => {
  const enc: Encomenda = {
    id: 1, descricao: 'Caixa', destinatario_apto: '101', destinatario_bloco: 'A',
    recebido_de: null, recebido_em: '2026-10-05T14:30:00', retirado_em: null, retirado_por: null,
    status: 'Aguardando',
  } as Encomenda;

  function montar(token: string | null) {
    TestBed.configureTestingModule({
      imports: [EncomendasPageComponent],
      providers: [
        provideRouter([]),
        { provide: EncomendasApi, useValue: { list: () => of([enc]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1, turno: 'Síndico' }), token } },
      ],
    });
    const fixture = TestBed.createComponent(EncomendasPageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('porteiro não vê a lixeira', () => {
    expect(montar(null).querySelector('button[aria-label="Remover encomenda"]')).toBeNull();
  });

  it('síndico vê a lixeira', () => {
    const el = montar(`x.${btoa(JSON.stringify({ typeAccess: 'Sindico' }))}.y`);
    expect(el.querySelector('button[aria-label="Remover encomenda"]')).not.toBeNull();
  });
});
