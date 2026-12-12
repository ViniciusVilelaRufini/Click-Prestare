import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';
import { VisitantesService } from '../visitantes/visitantes.service';

registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * Varredura do console 11/12: o porteiro procurava a pessoa no "Liberar", escolhia, e só depois
 * do envio recebia "bloqueado". A busca já vinha com `bloqueado: 1`; o selo aparece no resultado.
 */
describe('Dashboard — busca do Liberar mostra quem está bloqueado', () => {
  it('pessoa bloqueada tem o selo; a liberada não', () => {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: VisitantesService, useValue: { listarPessoas: jest.fn(() => of([])) } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardPageComponent);
    const tela = fixture.componentInstance as any;
    tela.showLiberarModal.set(true);
    tela.buscaPessoa.set('te');
    tela.pessoasEncontradas.set([
      { id: 1, id_pessoa: 10, nome: 'Bloqueada', doc_identificacao: null, bloqueado: 1 },
      { id: 2, id_pessoa: 11, nome: 'Livre', doc_identificacao: null, bloqueado: 0 },
    ]);
    fixture.detectChanges();
    const selos = fixture.nativeElement.querySelectorAll('[data-testid="liberar-busca-bloqueado"]');
    expect(selos.length).toBe(1);
    expect(selos[0].closest('[role="button"]').textContent).toContain('Bloqueada');
  });
});
